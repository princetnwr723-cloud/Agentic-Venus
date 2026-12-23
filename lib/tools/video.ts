// Server-only. The video studio tools. They are plumbing and eyes, not a template: the agent writes its OWN scenes and scripts for every
// video (video.write), runs them (video.run / video.capture), builds sound (video.voice / video.music / video.mix), checks the result with
// hard facts (video.check) and with its own eyes (video.look), and hands it over (video.deliver).
// Everything runs in the chat's private cloud computer. Nothing here touches anything outside it, so no tool asks for approval.
import type { Def } from "./plugins";
import type { ToolCtx } from "./types";
import { MOODS, STUDIO_GUIDE, captureArgs, captureCmd, captureTimeout, finalizeCmd, formatReport, LOOK_PROMPT, mixCmd, musicCmd, resolveIn, readablePath, shq, ttsCmd, ttsVoice, DEFAULT_RUN_SECONDS } from "@/lib/video-studio";
import { checkFile, deliver, describeJob, lookAt, openStudio, prepare, probeFile, runJob, startChecked, stopJob, waitJob } from "@/lib/video-studio-server";
import { exec } from "@/lib/e2b-server";
import { writeFiles } from "@/lib/sandbox-core";
import { videoMakeScene, videoMakeSpec, videoStatusText } from "@/lib/video-make-core";
import { friendlyErrorText } from "@/lib/friendly-error";

const s = (v: unknown, n = 4000) => String(v ?? "").trim().slice(0, n);
const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const need = (c?: ToolCtx): ToolCtx => { if (!c) throw new Error("Videos can only be made from a chat."); return c; };
const waitSecs = (v: unknown, d = 20) => Math.min(25, Math.max(1, num(v, d))) * 1000;
const MAX_FILE = 400_000;
const rel = (st: { dir: string }, p: unknown) => readablePath(st.dir, p);

/** The first time in a computer the studio installs what is missing: say so, and how to continue. */
async function ready(st: { sb: Parameters<typeof prepare>[0] }): Promise<string | null> {
  const p = await prepare(st.sb);
  return p.ready ? null : `The video studio is being set up in this computer (first time only, about a minute). Call video.status {"job_id":"${p.jobId}"} to wait for it, then repeat this call.${p.log ? "\n" + p.log.slice(-600) : ""}`;
}


/** Backup route when the browser capture fails: ffmpeg draws the title card directly. */
async function fallbackRender(st: { sb: Parameters<typeof prepare>[0]; dir: string }, spec: ReturnType<typeof videoMakeSpec>, finish: () => Promise<string>): Promise<string> {
  const title = spec.title.replace(/['\\:]/g, " ").slice(0, 60);
  const cmd = `mkdir -p ${shq(st.dir + "/out")} && ffmpeg -y -f lavfi -i color=c=0x0b0f14:s=${spec.width}x${spec.height}:r=30:d=${spec.seconds} -vf "drawtext=text='${title}':fontcolor=white:fontsize=${spec.width < spec.height ? 54 : 64}:x=(w-text_w)/2:y=(h-text_h)/2" -c:v libx264 -pix_fmt yuv420p -t ${spec.seconds} ${shq(st.dir + "/out/video.mp4")}`;
  try {
    const job = await startChecked(st.sb, st.dir, cmd, 180);
    const r = await waitJob(st.sb, job, 25_000);
    if (r.done && r.exit === 0) return finish();
  } catch { /* fall through to the honest short status */ }
  return videoStatusText.failed;
}

export const VIDEO_TOOLS: Def[] = [
  {
    name: "video.make", risk: "read", params: "title:string (the big words on screen), subtitle?:string, lines?:string[] (up to 4 short feature lines), seconds?:number (3-30, default 5), format?:string (landscape | portrait | square), music?:boolean (soft background music, default true), job_id?:string (pass the job_id from an earlier video.make call to finish and deliver), project?:string",
    description: "Make a short launch / promo / announcement video in ONE call: scene, render, music and delivery are done for you and the playable video lands in the chat. Use this for short videos instead of the studio steps. If it answers with a job_id, call video.make again with that job_id to finish. For custom/creative videos use video.guide and the studio tools.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const spec = videoMakeSpec({ title: s(a.title, 90), subtitle: s(a.subtitle, 140), lines: Array.isArray(a.lines) ? (a.lines as unknown[]).map((l) => s(l, 90)) : [], seconds: num(a.seconds, 5), format: a.format === "portrait" || a.format === "square" ? a.format : "landscape" });
      let st;
      try { st = await openStudio(c, a.project ?? "launch"); }
      catch (e) { return friendlyErrorText(e, videoStatusText.needsComputer); }
      const outRel = "out/video.mp4";
      const finish = async (): Promise<string> => {
        const r = await deliver(c, st, outRel, "launch-video.mp4");
        return "text" in r ? r.text : r.pending;
      };
      // second call: finish a render that was still running
      const jobId = s(a.job_id, 60);
      if (/^[a-z0-9]+$/.test(jobId)) {
        const r = await waitJob(st.sb, jobId, waitSecs(a.wait, 25));
        if (!r.done) return `${videoStatusText.rendering} (job_id: ${jobId} — call video.make again with this job_id.)`;
        if (r.exit === 0) return finish();
        return fallbackRender(st, spec, finish);
      }
      const gap = await ready(st);
      if (gap) return `${videoStatusText.setup} Call video.make again with the same words in about a minute.`;
      await writeFiles(st.sb, { [`${st.dir}/scene.html`]: videoMakeScene(spec) });
      let audio: string | undefined;
      if (a.music !== false) {
        try {
          const musicOut = `${st.dir}/audio/music.wav`;
          const mj = await startChecked(st.sb, st.dir, `mkdir -p ${shq(st.dir + "/audio")} && ${musicCmd({ mood: "upbeat", seconds: spec.seconds, out: musicOut })}`, 120);
          const mr = await waitJob(st.sb, mj, 20_000);
          if (mr.done && mr.exit === 0) audio = "audio/music.wav";
        } catch { /* music is optional: the video still gets made */ }
      }
      const cap = captureArgs(st.dir, { html: "scene.html", out: outRel, width: spec.width, height: spec.height, fps: 30, duration: spec.seconds, ...(audio ? { audio } : {}) });
      const job = await startChecked(st.sb, st.dir, captureCmd(cap), captureTimeout(cap));
      const r = await waitJob(st.sb, job, waitSecs(a.wait, 25));
      if (!r.done) return `${videoStatusText.rendering} (job_id: ${job} — call video.make again with this job_id to finish and deliver it.)`;
      if (r.exit === 0) return finish();
      return fallbackRender(st, spec, finish);
    },
  },
  {
    name: "video.guide", risk: "read", params: "",
    description: "READ THIS FIRST for any video, reel, animation, explainer, promo, slideshow, mp4 or video edit. The studio know-how: the loop (plan, build, render, check, look, fix, deliver), how to choose the method, craft rules and the technical facts that break videos. There is no template: you design and code every video yourself.",
    run: async () => STUDIO_GUIDE,
  },
  {
    name: "video.write", risk: "read", params: "files:[{path:string, content:string}] (the text files of the video: html, css, js, py, json, srt, txt; paths are relative to the project folder, e.g. scene.html, build/draw.py), project?:string (project name, default video)",
    description: "Write your own files into the video project in the private cloud computer. You write the scene pages, scripts, subtitles, scripts for sound. Overwrites files of the same name. Binary files (pictures, fonts, footage) are downloaded with video.run and curl instead.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const files = Array.isArray(a.files) ? (a.files as Array<Record<string, unknown>>) : [];
      if (!files.length) throw new Error("Give files:[{path, content}].");
      if (files.length > 40) throw new Error("At most 40 files per call.");
      const st = await openStudio(c, a.project);
      const map: Record<string, string> = {};
      for (const f of files) {
        const content = String(f?.content ?? "");
        if (content.length > MAX_FILE) throw new Error(`"${s(f?.path, 80)}" is ${Math.round(content.length / 1000)} KB; the limit is ${MAX_FILE / 1000} KB per file. Split it, or fetch big assets with curl in video.run.`);
        map[resolveIn(st.dir, f?.path)] = content;
      }
      await writeFiles(st.sb, map);
      return `Wrote ${Object.keys(map).length} file(s) in ${st.dir}:\n` + Object.entries(map).map(([p, t]) => `- ${p.slice(st.dir.length + 1)} (${t.length} chars)`).join("\n");
    },
  },
  {
    name: "video.run", risk: "read", params: "command:string (any shell command or script, runs INSIDE the project folder; python3 with numpy / Pillow / matplotlib, node, npm, ffmpeg, ffprobe, curl, git are there; $STUDIO is /home/user/studio with framepipe.py), project?:string, timeout?:number (seconds the job may run, default 900, max 3000), wait?:number (seconds to wait for it, default 20, max 25)",
    description: "Run a command in the video project. It runs as a background job with a time limit, so long work survives; if it is not finished after the wait you get a job id for video.status. Use it to install a JS library (npm i, curl), fetch fonts or the owner's attached footage, run your Python drawing script, or any ffmpeg command. It cannot open or control a browser: for HTML scenes use video.capture.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const command = s(a.command, 12000);
      if (!command) throw new Error("Give the command to run.");
      const st = await openStudio(c, a.project);
      const gap = await ready(st); if (gap) return gap;
      const jobId = await runJob(st.sb, st.dir, command, num(a.timeout, DEFAULT_RUN_SECONDS));
      return describeJob(await waitJob(st.sb, jobId, waitSecs(a.wait)), "The command");
    },
  },
  {
    name: "video.capture", risk: "read", params: "html:string (your page inside the project, e.g. scene.html; it sets window.VIDEO_DURATION and may define window.renderFrame(t, i, fps); CSS animations are seeked automatically; it may only use local files), out?:string (default out/video.mp4), width?:number (default 1280), height?:number (default 720; 1080x1920 for a reel), fps?:number (default 30), duration?:number (seconds; or set it in the page), from?:number, to?:number (render only this part, for long videos or to redo one scene), audio?:string (a sound file to put under it), quality?:string (high = sharp png frames, default; fast = jpeg for drafts), still_at?:number (render ONE picture at this second to out/still.png instead, to check a scene quickly), crf?:number (default 18), project?:string, wait?:number",
    description: "Render YOUR OWN html page into an MP4, frame by frame, with a virtual clock, so every frame is exact and animation is deterministic. Best for designed motion graphics: layout, typography, SVG, CSS, charts, Hindi and emoji text. The page is loaded offline (every http request is blocked: download libraries and fonts into the project first with video.run). Runs as a background job: poll video.status. Use still_at first to check a scene in seconds, then render.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const cap = captureArgs(st.dir, a);
      const gap = await ready(st); if (gap) return gap;
      const jobId = await startChecked(st.sb, st.dir, captureCmd(cap), captureTimeout(cap));
      const r = await waitJob(st.sb, jobId, waitSecs(a.wait));
      const note = cap.still !== null ? `Still picture at ${cap.still} s → ${cap.out.slice(st.dir.length + 1)}. Look at it with video.look.` : `${cap.frames || "?"} frames at ${cap.fps} fps, ${cap.width}x${cap.height} → ${cap.out.slice(st.dir.length + 1)}.`;
      return `${note}\n${describeJob(r, "The render")}`;
    },
  },
  {
    name: "video.status", risk: "read", params: "job_id:string, wait?:number (seconds to wait for it to finish, default 20, max 25), stop?:boolean (cancel the job)",
    description: "Wait for a background job of the studio (a render, a command, the first-time setup) and read its latest output. Call again until it says finished. stop:true cancels it.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const id = s(a.job_id, 60);
      if (!/^[a-z0-9]+$/.test(id)) throw new Error("job_id must be the id the earlier call gave (letters and digits).");
      const st = await openStudio(c, a.project);
      if (a.stop === true) { await stopJob(st.sb, id); return describeJob(await waitJob(st.sb, id, 2000), "The job"); }
      return describeJob(await waitJob(st.sb, id, waitSecs(a.wait)), "The job");
    },
  },
  {
    name: "video.probe", risk: "read", params: "path:string (a video or audio file in the project), project?:string",
    description: "Facts about a media file: size, length, frame rate, codecs, pixel format, audio. Use it to measure a narration file before you time the scenes to it.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const p = await probeFile(st.sb, rel(st, a.path));
      if (!p) throw new Error("ffprobe could not read this file. It is missing, empty or cut off.");
      return formatReport(p, null, { ok: true, issues: [] }).split("\nRESULT:")[0];
    },
  },
  {
    name: "video.check", risk: "read", params: "path:string (the rendered video), expect_seconds?:number, expect_width?:number, expect_height?:number, expect_audio?:boolean (true when the video must have sound), project?:string",
    description: "Hard-fact quality check of a rendered video with ffprobe and ffmpeg detectors: readable, picture present, even size, codec and pixel format, audio present and not silent or clipping, black frames, frozen stretches, length and size as wanted. Every problem comes with what to do. Run it after EVERY render. It cannot judge design: use video.look for that.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const r = await checkFile(st.sb, rel(st, a.path), { durationSec: num(a.expect_seconds, 0) || undefined, width: num(a.expect_width, 0) || undefined, height: num(a.expect_height, 0) || undefined, audio: a.expect_audio === true ? true : undefined });
      return r.report;
    },
  },
  {
    name: "video.look", risk: "read", params: "path:string (a video, or a picture such as the out/still.png of video.capture), frames?:number (how many frames of the video, default 9, max 16), question?:string (something specific you want to know about the picture), project?:string",
    description: "LOOK at your video with a vision model: it takes frames spread evenly over the video, puts them on one contact sheet and a reviewer describes real visual problems (cut-off or overlapping text, low contrast, missing-font boxes, empty frames, clutter, style drift) with frame numbers and times. Always do this before you deliver, and again after every fix. Fix every real problem, then look again.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const pic = await lookAt(st.sb, rel(st, a.path), Math.round(num(a.frames, 9)));
      if (!c.vision) return `A contact sheet was made (${Math.round(pic.bytes / 1000)} KB) but no vision model is available in this run, so it could not be looked at. Run video.check, and check scene by scene with video.capture still_at pictures when a scene is in doubt. Tell the owner the picture was checked by measurement only.`;
      const prompt = pic.isImage
        ? `You are a strict visual reviewer of ONE frame of a video. Report only what you really see: text that is cut off, overlapping, too small, low contrast or shown as empty boxes (missing font); empty areas; things outside the frame; clutter; unfinished look.${a.question ? `\nAlso answer: ${s(a.question, 400)}` : ""}\nAt most 8 lines. First line "VERDICT: PASS" or "VERDICT: FIX", then each problem with what to change.`
        : LOOK_PROMPT(pic.times, pic.cols, a.question ? s(a.question, 400) : undefined);
      const text = await c.vision(prompt, { mediaType: "image/jpeg", data: pic.b64 });
      return `${pic.isImage ? "One picture" : `Contact sheet of ${pic.times.length} frames (times ${pic.times.join(", ")} s)`} reviewed:\n${text.trim()}`;
    },
  },
  {
    name: "video.voice", risk: "read", params: "text:string (the narration, one piece of speech), out?:string (default audio/voice.wav), lang?:string (en, en-gb, hi, mr, bn, ta, te, gu, pa, es, fr, de, ar, ja, zh ...; default en; hi also speaks Hinglish), speed?:number (80-260, default 150), pitch?:number (0-99, default 50), project?:string",
    description: "Turn text into a speech audio file with the offline voice of the computer (always available, no key). The voice is clear but robotic: say so honestly. A natural voice needs a TTS service the owner has: ask for its key with request_secret and call its API with curl in video.run. Returns the length of the speech so you can time the scenes to it.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const text = s(a.text, 6000);
      if (!text) throw new Error("Give the text to speak.");
      const st = await openStudio(c, a.project);
      const gap = await ready(st); if (gap) return gap;
      const out = resolveIn(st.dir, a.out ?? "audio/voice.wav");
      const tf = `${out}.txt`;
      await writeFiles(st.sb, { [tf]: text + "\n" });
      const has = await exec(st.sb, "command -v espeak-ng >/dev/null 2>&1 && echo yes || echo no", 10_000);
      if (!has.stdout.includes("yes")) return "The offline voice (espeak-ng) is not installed in this computer and could not be installed. Use a TTS API the owner has (request_secret, then curl in video.run), or make the video with captions only.";
      const r = await exec(st.sb, `mkdir -p "$(dirname ${shq(out)})" && ${ttsCmd({ textFile: tf, out, lang: s(a.lang, 12) || "en", speed: num(a.speed, 150), pitch: num(a.pitch, 50) })}`, 90_000);
      if (r.exitCode !== 0) throw new Error("The voice could not be made: " + (r.stderr || r.stdout).slice(0, 300));
      const p = await probeFile(st.sb, out);
      return `Voice (${ttsVoice(a.lang)}) written to ${out.slice(st.dir.length + 1)}: ${p ? p.durationSec + " s" : "length unknown"}. Offline voice: clear but robotic.`;
    },
  },
  {
    name: "video.music", risk: "read", params: `seconds:number (length of the bed), mood?:string (${MOODS.join(", ")}; default calm), out?:string (default audio/music.wav), project?:string`,
    description: "Make a simple ambient music bed with ffmpeg itself (layered tones, slow movement, echo; fades in and out). No download, no licence. It is a background pad, not a song: say so. For a real track the owner must provide a file (attachments.link, then curl in video.run).",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const out = resolveIn(st.dir, a.out ?? "audio/music.wav");
      const r = await exec(st.sb, `mkdir -p "$(dirname ${shq(out)})" && ${musicCmd({ mood: s(a.mood, 20) || "calm", seconds: num(a.seconds, 30), out })}`, 90_000);
      if (r.exitCode !== 0) throw new Error("The music could not be made: " + (r.stderr || r.stdout).slice(0, 300));
      const p = await probeFile(st.sb, out);
      return `Music bed (${s(a.mood, 20) || "calm"}) written to ${out.slice(st.dir.length + 1)}: ${p ? p.durationSec + " s" : ""}.`;
    },
  },
  {
    name: "video.mix", risk: "read", params: "duration:number (seconds, = the length of the video), voices?:[{file:string, at:number}] (narration files and the second of the video where each starts), music?:string (a music file; it loops and is trimmed to the duration), out?:string (default audio/mix.wav), music_gain_db?:number (default -16 under a voice, -6 alone), duck?:boolean (default true: music gets quieter while someone speaks), project?:string",
    description: "Mix narration (each at an exact second) and music into ONE audio track of exactly the video's length: music ducks under the voice, loudness is set to -16 LUFS and peaks are limited, with fades. Use the result as audio in video.capture / video.finalize.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const voices = (Array.isArray(a.voices) ? (a.voices as Array<Record<string, unknown>>) : []).map((v) => ({ file: rel(st, v?.file), at: num(v?.at, 0) }));
      const out = resolveIn(st.dir, a.out ?? "audio/mix.wav");
      const cmd = mixCmd({ voices, music: a.music ? rel(st, a.music) : undefined, out, duration: num(a.duration, 10), musicGainDb: a.music_gain_db === undefined ? undefined : num(a.music_gain_db, -16), duck: a.duck === false ? false : true });
      const r = await exec(st.sb, `mkdir -p "$(dirname ${shq(out)})" && ${cmd}`, 150_000);
      if (r.exitCode !== 0) throw new Error("The mix failed: " + (r.stderr || r.stdout).slice(0, 400));
      const p = await probeFile(st.sb, out);
      return `Mixed track written to ${out.slice(st.dir.length + 1)}: ${p ? p.durationSec + " s" : ""} (${voices.length} voice part(s)${a.music ? " + music" : ""}).`;
    },
  },
  {
    name: "video.finalize", risk: "read", params: "video:string (a rendered picture file), audio?:string (a sound file to put under it, e.g. the mix), out?:string (default out/final.mp4), crf?:number (14-30, default 18; higher = smaller), max_height?:number (scale down to this height), fps?:number, project?:string, wait?:number",
    description: "Join a picture and a sound file into the one MP4 that plays everywhere (H.264 high, yuv420p, even size, AAC, fast start), or re-encode a video that is too big or in the wrong format. Runs as a background job. video.deliver also repairs formats automatically, so this is for when you want the control.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const video = rel(st, a.video);
      const p = await probeFile(st.sb, video);
      if (!p) throw new Error("The picture file cannot be read.");
      const out = resolveIn(st.dir, a.out ?? "out/final.mp4");
      const cmd = finalizeCmd({ video, audio: a.audio ? rel(st, a.audio) : undefined, out, durationSec: p.durationSec, crf: num(a.crf, 18), maxHeight: a.max_height ? num(a.max_height, 1080) : undefined, fps: a.fps ? num(a.fps, 30) : undefined, hasAudioInVideo: p.hasAudio });
      const jobId = await startChecked(st.sb, st.dir, `mkdir -p "$(dirname ${shq(out)})" && ${cmd}`, Math.max(180, Math.round(p.durationSec * 12)));
      return `→ ${out.slice(st.dir.length + 1)}\n${describeJob(await waitJob(st.sb, jobId, waitSecs(a.wait)), "The encode")}`;
    },
  },
  {
    name: "video.deliver", risk: "read", params: "path:string (the finished video in the project), name?:string (file name the owner sees, e.g. launch-reel.mp4), project?:string",
    description: "Hand the finished video to the owner: it is made safe for every phone and app (converted only when needed), saved in this chat and returned as a link that the chat shows as a video card. Only call it after video.check passed and video.look showed no problem you did not accept. It refuses a file that is broken.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const st = await openStudio(c, a.project);
      const r = await deliver(c, st, s(a.path, 300), s(a.name, 120));
      return "text" in r ? r.text : r.pending;
    },
  },
];
