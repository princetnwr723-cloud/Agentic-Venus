// The video studio: command builders, the quality checker, the helper scripts and the wiring. Where ffmpeg exists the commands are run for real.
import test from "node:test";
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as V from "../../lib/video-studio.ts";

const have = (bin) => spawnSync("bash", ["-lc", `command -v ${bin}`]).status === 0;
const HAS_FFMPEG = have("ffmpeg") && have("ffprobe");
const sh = (c) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
const DIR = V.projectDir("My Reel!");

test("project folders: slug, and paths can never leave the project", () => {
  assert.equal(V.projectSlug("My Reel!"), "my-reel");
  assert.equal(V.projectSlug(""), "video");
  assert.equal(DIR, `${V.STUDIO_WORK}/my-reel`);
  assert.equal(V.resolveIn(DIR, "scene.html"), `${DIR}/scene.html`);
  assert.equal(V.resolveIn(DIR, `${DIR}/out/a.mp4`), `${DIR}/out/a.mp4`);
  assert.equal(V.resolveIn(DIR, "./a//b.txt"), `${DIR}/a/b.txt`);
  for (const bad of ["../x", "a/../../x", "/etc/passwd", "~/x", "", "a\u0000b"]) assert.throws(() => V.resolveIn(DIR, bad), undefined, bad);
  assert.equal(V.readablePath(DIR, `${V.STUDIO_HOME}/framepipe.py`), `${V.STUDIO_HOME}/framepipe.py`);
  assert.throws(() => V.readablePath(DIR, `${V.STUDIO_HOME}/../etc/passwd`));
  assert.throws(() => V.readablePath(DIR, "/etc/passwd"));
});

test("commands that never belong in a video are refused, normal media commands pass", () => {
  for (const bad of ["rm -rf /", "rm -rf ~", "sudo rm -rf /home/user", "mkfs.ext4 /dev/sda1", "shutdown now", "ffmpeg -f x11grab -i :0 out.mp4", ":(){ :|:& };:"]) assert.ok(V.commandViolation(bad), bad);
  for (const ok of ["python3 draw.py", "ffmpeg -i a.mp4 -c copy b.mp4", "rm -rf out/frames", "npm i gsap && cp node_modules/gsap/dist/gsap.min.js .", "curl -L -o font.ttf https://example.com/f.ttf"]) assert.equal(V.commandViolation(ok), null, ok);
});

const PROBE = (o = {}) => ({ hasVideo: true, hasAudio: true, durationSec: 10, width: 1280, height: 720, fps: 30, vcodec: "h264", acodec: "aac", pixFmt: "yuv420p", sampleRate: 44100, sizeBytes: 5e6, bitrateKbps: 4000, container: "mov,mp4", ...o });
const AN = (o = {}) => ({ black: [], freeze: [], silence: [], meanVolume: -20, maxVolume: -3, ...o });
const codes = (r) => r.issues.map((i) => i.code);

test("parseProbe reads ffprobe json (and survives garbage)", () => {
  const j = JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264", width: 1080, height: 1920, pix_fmt: "yuv420p", avg_frame_rate: "30000/1001", duration: "5.0" }, { codec_type: "audio", codec_name: "aac", sample_rate: "44100" }], format: { duration: "5.005", size: "1000000", bit_rate: "1600000", format_name: "mov,mp4" } });
  const p = V.parseProbe(j);
  assert.equal(p.width, 1080); assert.equal(p.height, 1920); assert.equal(p.fps, 29.97); assert.equal(p.hasAudio, true); assert.equal(p.durationSec, 5.005); assert.equal(p.bitrateKbps, 1600);
  assert.equal(V.parseProbe("not json"), null);
  assert.equal(V.parseProbe("{}").hasVideo, false);
  // a cover picture inside an audio file is not a video
  assert.equal(V.parseProbe(JSON.stringify({ streams: [{ codec_type: "video", disposition: { attached_pic: 1 } }, { codec_type: "audio" }], format: { duration: "3" } })).hasVideo, false);
});

test("parseAnalysis reads the detector lines of ffmpeg", () => {
  const txt = [
    "[blackdetect @ 0x1] black_start:2 black_end:3.04 black_duration:1.04",
    "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 4.5", "[freezedetect @ 0x2] lavfi.freezedetect.freeze_duration: 2", "[freezedetect @ 0x2] lavfi.freezedetect.freeze_end: 6.5",
    "[silencedetect @ 0x3] silence_start: 3", "[silencedetect @ 0x3] silence_end: 5 | silence_duration: 2", "[silencedetect @ 0x3] silence_start: 8",
    "[Parsed_volumedetect_1 @ 0x4] mean_volume: -22.1 dB", "[Parsed_volumedetect_1 @ 0x4] max_volume: -3.0 dB",
  ].join("\n");
  const a = V.parseAnalysis(txt, 10);
  assert.deepEqual(a.black, [{ start: 2, end: 3.04, dur: 1.04 }]);
  assert.deepEqual(a.freeze, [{ start: 4.5, end: 6.5, dur: 2 }]);
  assert.deepEqual(a.silence, [{ start: 3, end: 5, dur: 2 }, { start: 8, end: 10, dur: 2 }]);
  assert.equal(a.meanVolume, -22.1); assert.equal(a.maxVolume, -3);
  assert.deepEqual(V.parseAnalysis("", 10), { black: [], freeze: [], silence: [], meanVolume: null, maxVolume: null });
});

test("judge: every hard problem is found, each with a fix; a clean video passes", () => {
  assert.deepEqual(V.judge(PROBE(), AN(), { audio: true, durationSec: 10 }), { ok: true, issues: [] });
  assert.deepEqual(codes(V.judge(null, null)), ["unreadable"]);
  assert.ok(codes(V.judge(PROBE({ hasVideo: false }), AN())).includes("no-video"));
  assert.ok(codes(V.judge(PROBE({ durationSec: 0.2 }), AN())).includes("too-short"));
  assert.ok(codes(V.judge(PROBE({ width: 641 }), AN())).includes("odd-size"));
  assert.ok(codes(V.judge(PROBE({ pixFmt: "yuv444p" }), AN())).includes("pix-fmt"));
  assert.ok(codes(V.judge(PROBE({ vcodec: "vp9" }), AN())).includes("codec"));
  assert.ok(codes(V.judge(PROBE({ fps: 8 }), AN())).includes("low-fps"));
  const noAudio = V.judge(PROBE({ hasAudio: false }), AN(), { audio: true });
  assert.equal(noAudio.ok, false); assert.ok(codes(noAudio).includes("no-audio"));
  assert.equal(V.judge(PROBE({ hasAudio: false }), AN(), {}).ok, true, "no audio is fine when nobody asked for it");
  assert.ok(codes(V.judge(PROBE(), AN({ meanVolume: -60 }))).includes("quiet"));
  assert.ok(codes(V.judge(PROBE(), AN({ maxVolume: 0 }))).includes("clipping"));
  assert.ok(codes(V.judge(PROBE(), AN({ silence: [{ start: 1, end: 9, dur: 8 }] }), { audio: true })).includes("mostly-silent"));
  assert.ok(codes(V.judge(PROBE(), AN({ black: [{ start: 0, end: 1, dur: 1 }] }))).includes("starts-black"));
  assert.ok(codes(V.judge(PROBE(), AN({ black: [{ start: 4, end: 6, dur: 2 }] }))).includes("black-gap"));
  const allBlack = V.judge(PROBE(), AN({ black: [{ start: 0.5, end: 10, dur: 9.5 }] }));
  assert.equal(allBlack.ok, false); assert.ok(codes(allBlack).includes("all-black"));
  assert.ok(codes(V.judge(PROBE(), AN({ freeze: [{ start: 1, end: 9, dur: 8 }] }))).includes("static"));
  assert.ok(codes(V.judge(PROBE({ durationSec: 20 }), AN(), { durationSec: 10 })).includes("length"));
  assert.ok(codes(V.judge(PROBE(), AN(), { width: 1080, height: 1920 })).includes("size"));
  assert.equal(V.judge(PROBE({ sizeBytes: 500e6 }), AN()).ok, false);
  for (const i of V.judge(PROBE({ width: 641, hasAudio: false }), AN(), { audio: true }).issues) assert.ok(i.fix.length > 10, i.code);
});

test("formatReport is readable and honest", () => {
  const ok = V.formatReport(PROBE(), AN(), V.judge(PROBE(), AN()));
  assert.match(ok, /1280x720 @ 30 fps/); assert.match(ok, /RESULT: PASS/); assert.match(ok, /video\.look/);
  const bad = V.formatReport(PROBE({ width: 641 }), AN({ black: [{ start: 4, end: 6, dur: 2 }] }), V.judge(PROBE({ width: 641 }), AN({ black: [{ start: 4, end: 6, dur: 2 }] })));
  assert.match(bad, /FIX NEEDED/); assert.match(bad, /black: 4s–6s/);
});

test("contact sheet: frames sampled from the middle of equal slices, sane grid", () => {
  const p = V.sheetPlan(9, 9);
  assert.deepEqual([p.count, p.cols, p.rows], [9, 4, 3]);
  assert.deepEqual(p.times.slice(0, 3), [0.5, 1.5, 2.5]);
  assert.equal(V.sheetPlan(5, 1).cols, 1); assert.equal(V.sheetPlan(5, 100).count, 16); assert.equal(V.sheetPlan(0, 4).times.length, 4);
  const { cmd } = V.sheetCmd("/a b/v.mp4", "/tmp/s.jpg", 9, { count: 9 });
  assert.match(cmd, /tile=4x3/); assert.match(cmd, /'\/a b\/v\.mp4'/);
  assert.match(V.LOOK_PROMPT([1, 2], 2, "is the logo visible?"), /is the logo visible\?/);
});

test("voice: language mapping and a command that pipes into ffmpeg", () => {
  assert.equal(V.ttsVoice("hi"), "hi"); assert.equal(V.ttsVoice("Hinglish"), "hi"); assert.equal(V.ttsVoice("en-GB"), "en-gb"); assert.equal(V.ttsVoice("pt-BR"), "pt"); assert.equal(V.ttsVoice("xx"), "en-us"); assert.equal(V.ttsVoice(undefined), "en-us");
  const c = V.ttsCmd({ textFile: "/p/it's.txt", out: "/p/v.wav", lang: "hi", speed: 999, pitch: -5 });
  assert.match(c, /^espeak-ng -v 'hi' -s 260 -p 0 -f '\/p\/it'\\''s\.txt' --stdout \| ffmpeg/);
});

test("mix: exact positions, ducking, trimming; refuses an empty mix", () => {
  assert.throws(() => V.mixCmd({ voices: [], out: "/o.wav", duration: 5 }), /Nothing to mix/);
  const c = V.mixCmd({ voices: [{ file: "/v1.wav", at: 0.5 }, { file: "/v2.wav", at: 4 }], music: "/m.wav", out: "/o.wav", duration: 8 });
  assert.match(c, /adelay=500\|500/); assert.match(c, /adelay=4000\|4000/); assert.match(c, /sidechaincompress/); assert.match(c, /loudnorm/); assert.match(c, /-stream_loop -1 -i '\/m\.wav'/); assert.match(c, /-t 8 '\/o\.wav'/);
  assert.doesNotMatch(V.mixCmd({ voices: [{ file: "/v1.wav", at: 0 }], music: "/m.wav", out: "/o.wav", duration: 8, duck: false }), /sidechain/);
  assert.doesNotMatch(V.mixCmd({ voices: [{ file: "/v1.wav", at: 0 }], out: "/o.wav", duration: 3, loudness: false }), /loudnorm/);
});

test("music: every mood builds, length is clamped", () => {
  for (const m of V.MOODS) assert.match(V.musicCmd({ mood: m, seconds: 12, out: "/m.wav" }), /sine=f=.*amix=inputs=4/s, m);
  assert.match(V.musicCmd({ mood: "nonsense", seconds: 1e9, out: "/m.wav" }), new RegExp(`d=${V.MAX_DURATION}`));
});

test("finalize: the format that plays everywhere, with extra audio, with silence added, or keeping the own sound", () => {
  const a = V.finalizeCmd({ video: "/v.mp4", audio: "/a.wav", out: "/o.mp4", durationSec: 6 });
  for (const re of [/-pix_fmt yuv420p/, /libx264/, /-movflags \+faststart/, /-c:a aac/, /-map 1:a:0/, /trunc\(iw\/2\)\*2/, /-t 6/]) assert.match(a, re);
  assert.match(V.finalizeCmd({ video: "/v.mp4", out: "/o.mp4", hasAudioInVideo: false }), /anullsrc/);
  assert.doesNotMatch(V.finalizeCmd({ video: "/v.mp4", out: "/o.mp4", hasAudioInVideo: false, silentIfNone: false }), /anullsrc|-c:a/);
  assert.match(V.finalizeCmd({ video: "/v.mp4", out: "/o.mp4", hasAudioInVideo: true }), /-map 0:a:0/);
  assert.match(V.finalizeCmd({ video: "/v.mp4", out: "/o.mp4", maxHeight: 720, crf: 99 }), /min\(720,ih\).*-crf 30/s);
  assert.deepEqual(V.compatPlan(PROBE()), { reencode: false, reasons: [] });
  assert.equal(V.compatPlan(PROBE({ pixFmt: "yuv444p", vcodec: "vp9", width: 641 })).reasons.length, 3);
  assert.equal(V.compatPlan(PROBE({ acodec: "opus" })).reencode, true);
  assert.equal(V.concatListText(["/a.mp4", "/it's.mp4"]), "file '/a.mp4'\nfile '/it'\\''s.mp4'\n");
});

test("capture: arguments are validated and clamped, the command is built from them", () => {
  const c = V.captureArgs(DIR, { html: "scene.html", duration: 8, width: 1081, height: 1919, fps: 90 });
  assert.equal(c.width % 2, 0); assert.equal(c.height % 2, 0); assert.equal(c.fps, 60); assert.equal(c.frames, 480); assert.equal(c.out, `${DIR}/out/video.mp4`);
  const cmd = V.captureCmd(c);
  assert.match(cmd, new RegExp(`node ${V.STUDIO_HOME}/capture\\.mjs --html '${DIR}/scene\\.html'`)); assert.match(cmd, /--format png/); assert.match(cmd, /--duration 8/);
  assert.equal(V.captureArgs(DIR, { html: "s.html", duration: 4, quality: "fast", audio: "audio/mix.wav" }).quality, "fast");
  assert.match(V.captureCmd(V.captureArgs(DIR, { html: "s.html", duration: 4, quality: "fast", audio: "audio/mix.wav" })), /--format jpeg.*--audio '.*audio\/mix\.wav'/);
  const part = V.captureArgs(DIR, { html: "s.html", from: 10, to: 20, fps: 30, out: "out/part2.mp4" });
  assert.equal(part.frames, 300);
  const still = V.captureArgs(DIR, { html: "s.html", still_at: 2.5 });
  assert.equal(still.frames, 1); assert.match(still.out, /still\.png$/); assert.match(V.captureCmd(still), /--still 2\.5/);
  assert.throws(() => V.captureArgs(DIR, { html: "s.txt", duration: 3 }), /\.html/);
  assert.throws(() => V.captureArgs(DIR, { html: "../s.html", duration: 3 }));
  assert.throws(() => V.captureArgs(DIR, { html: "s.html", duration: 3, out: "o.avi" }), /\.mp4/);
  assert.throws(() => V.captureArgs(DIR, { html: "s.html", still_at: 1, out: "o.mp4" }), /\.png/);
  // the longest possible render is exactly the frame limit (600 s x 60 fps); asking for more is clamped, never trusted
  assert.equal(V.captureArgs(DIR, { html: "s.html", duration: 99999, fps: 999 }).frames, V.MAX_FRAMES);
  assert.ok(V.captureTimeout(c) >= 120 && V.captureTimeout(c) <= V.MAX_RUN_SECONDS);
  assert.equal(V.captureTimeout({ ...c, frames: 1e9 }), V.MAX_RUN_SECONDS);
});

test("the helper scripts are valid code (no browser needed to know that)", () => {
  const d = mkdtempSync(path.join(tmpdir(), "vs-"));
  writeFileSync(path.join(d, "capture.mjs"), V.CAPTURE_MJS); writeFileSync(path.join(d, "framepipe.py"), V.FRAMEPIPE_PY); writeFileSync(path.join(d, "setup.sh"), V.STUDIO_SETUP);
  assert.equal(spawnSync("node", ["--check", path.join(d, "capture.mjs")]).status, 0, "capture.mjs");
  assert.equal(spawnSync("bash", ["-n", path.join(d, "setup.sh")]).status, 0, "setup.sh");
  if (have("python3")) assert.equal(spawnSync("python3", ["-m", "py_compile", path.join(d, "framepipe.py")]).status, 0, "framepipe.py");
  assert.match(V.CAPTURE_MJS, /http\(s\)|https\?:/); assert.match(V.CAPTURE_MJS, /abort\(\)/, "pages stay offline");
  assert.match(V.CAPTURE_MJS, /getAnimations/); assert.match(V.CAPTURE_MJS, /renderFrame/); assert.match(V.CAPTURE_MJS, /"--no-sandbox"/);
  assert.doesNotMatch(V.CAPTURE_MJS, /9222|remote-debugging|DISPLAY/, "never the owner's browser");
  assert.match(V.STUDIO_SETUP, new RegExp(V.STUDIO_MARK.replace(/[.]/g, "\\.")));
});

test("wantsVideoWork understands English and Hinglish, and ignores slash commands", () => {
  for (const yes of ["make a video about my shop", "ek reel bana do", "mp4 video banao", "trim this video", "bhai video bnao", "create a promo for my cafe", "Claude jaisa mp4 video generate karo"]) assert.equal(V.wantsVideoWork(yes), true, yes);
  for (const no of ["what is a video codec?", "hello", "/video", "bana do ek website", "ok"]) assert.equal(V.wantsVideoWork(no), false, no);
});

test("the guide teaches the whole loop and says there is no template", () => {
  for (const w of ["video.write", "video.run", "video.capture", "video.voice", "video.music", "video.mix", "video.check", "video.look", "video.deliver", "window.renderFrame", "plan.set", "NOT a template", "Devanagari", "yuv420p"]) assert.ok(V.STUDIO_GUIDE.includes(w), w);
  assert.ok(V.STUDIO_GUIDE.length < 9000, "short enough to read in one go");
});

test("wiring: the tools are registered and the prompts send videos to them", () => {
  const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
  assert.match(read("lib/tools/registry.ts"), /VIDEO_TOOLS/);
  const tools = read("lib/tools/video.ts");
  const names = [...tools.matchAll(/name: "(video\.[a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ["video.make", "video.guide", "video.write", "video.run", "video.capture", "video.status", "video.probe", "video.check", "video.look", "video.voice", "video.music", "video.mix", "video.finalize", "video.deliver"]);
  assert.equal(new Set(names).size, names.length);
  assert.doesNotMatch(read("lib/artifact-prompt.ts"), /NO VIDEOS/);
  assert.match(read("lib/artifact-prompt.ts"), /video\.guide/);
  assert.match(read("lib/agent/worker.ts"), /video\.guide FIRST/);
  assert.doesNotMatch(read("lib/agent/worker.ts"), /game, deck or video is NEVER/);
  assert.match(read("lib/tools/prompt.ts"), /video\.\* tools/);
  assert.match(read("lib/tools/types.ts"), /vision\?:/);
  assert.match(read("lib/agent/worker.ts"), /vision/);
  // the browser stays the owner's: the studio terminal goes through the same guard, and the page renderer is a vetted helper, not a command
  assert.match(read("lib/video-studio-server.ts"), /browserControlViolation/);
});

/* ---------------- real ffmpeg: the commands do what they say ---------------- */
const real = { skip: HAS_FFMPEG ? false : "ffmpeg is not installed here" };

test("real ffmpeg: build sound, mix it exactly, finalize, check, look", real, () => {
  const d = mkdtempSync(path.join(tmpdir(), "vs-real-"));
  const f = (n) => path.join(d, n);
  // a picture in the WRONG format (yuv444p) with 1 s of black in the middle and no audio
  sh(`ffmpeg -y -loglevel error -f lavfi -i "testsrc2=s=640x360:r=25:d=6" -vf "drawbox=enable='between(t,2,3.2)':x=0:y=0:w=iw:h=ih:color=black:t=fill" -c:v libx264 -pix_fmt yuv444p -an ${f("pic.mp4")}`);
  const pic = V.parseProbe(sh(V.probeCmd(f("pic.mp4"))));
  assert.equal(pic.pixFmt, "yuv444p"); assert.equal(pic.hasAudio, false);
  assert.ok(V.compatPlan(pic).reencode);

  // music + two "voices" at exact seconds, mixed to exactly 6 s
  sh(V.musicCmd({ mood: "warm", seconds: 6, out: f("music.wav") }));
  sh(`ffmpeg -y -loglevel error -f lavfi -i "sine=f=300:d=1.5" ${f("v1.wav")} && ffmpeg -y -loglevel error -f lavfi -i "sine=f=500:d=1" ${f("v2.wav")}`);
  sh(V.mixCmd({ voices: [{ file: f("v1.wav"), at: 0.5 }, { file: f("v2.wav"), at: 4 }], music: f("music.wav"), out: f("mix.wav"), duration: 6 }));
  const mix = V.parseProbe(sh(V.probeCmd(f("mix.wav"))));
  assert.ok(Math.abs(mix.durationSec - 6) < 0.05, `mix is ${mix.durationSec}s`);
  assert.equal(mix.sampleRate, 44100);

  // finalize: one file, right format, right length, sound present
  sh(V.finalizeCmd({ video: f("pic.mp4"), audio: f("mix.wav"), out: f("final.mp4"), durationSec: pic.durationSec }));
  const fin = V.parseProbe(sh(V.probeCmd(f("final.mp4"))));
  assert.deepEqual([fin.vcodec, fin.pixFmt, fin.acodec, fin.hasAudio], ["h264", "yuv420p", "aac", true]);
  assert.ok(Math.abs(fin.durationSec - 6) < 0.15, `final is ${fin.durationSec}s`);
  assert.equal(V.compatPlan(fin).reencode, false);
  sh(V.faststartCmd(f("final.mp4"), f("fast.mp4")));

  // the checker sees the black stretch we drew
  const an = V.parseAnalysis(sh(V.analyzeCmd(f("final.mp4"), true)), fin.durationSec);
  assert.ok(an.black.some((b) => b.start >= 1.8 && b.start <= 2.2 && b.dur > 0.9), JSON.stringify(an.black));
  const verdict = V.judge(fin, an, { audio: true, durationSec: 6 });
  assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));

  // a silent picture gets a silent track when it must have audio
  sh(V.finalizeCmd({ video: f("pic.mp4"), out: f("silent.mp4"), hasAudioInVideo: false }));
  assert.equal(V.parseProbe(sh(V.probeCmd(f("silent.mp4")))).hasAudio, true);

  // contact sheet: a real JPEG of the right size, small enough to send to a model
  const s = V.sheetCmd(f("final.mp4"), f("sheet.jpg"), fin.durationSec, { count: 9 });
  sh(s.cmd);
  const dim = sh(`ffprobe -v error -show_entries stream=width,height,codec_name -of csv=p=0 ${f("sheet.jpg")}`).trim().split(",");
  assert.equal(dim[0], "mjpeg"); assert.ok(Number(dim[1]) > 1500 && Number(dim[2]) > 600);
  assert.ok(readFileSync(f("sheet.jpg")).length < 700_000);
  sh(V.stillCmd(f("final.mp4"), f("still.jpg")));

  // join parts (what the agent does after rendering a long video in pieces)
  writeFileSync(f("list.txt"), V.concatListText([f("final.mp4"), f("fast.mp4")]));
  sh(`ffmpeg -y -loglevel error -f concat -safe 0 -i ${f("list.txt")} -c copy ${f("both.mp4")}`);
  assert.ok(Math.abs(V.parseProbe(sh(V.probeCmd(f("both.mp4")))).durationSec - 12) < 0.3);
});

test("real ffmpeg: the checker catches a broken file and a mute video", real, () => {
  const d = mkdtempSync(path.join(tmpdir(), "vs-bad-"));
  const f = (n) => path.join(d, n);
  writeFileSync(f("empty.mp4"), "");
  assert.equal(V.judge(V.parseProbe((() => { try { return sh(V.probeCmd(f("empty.mp4"))); } catch { return ""; } })()), null).ok, false);
  sh(`ffmpeg -y -loglevel error -f lavfi -i "testsrc2=s=320x240:r=25:d=3" -c:v libx264 -pix_fmt yuv420p ${f("mute.mp4")}`);
  const p = V.parseProbe(sh(V.probeCmd(f("mute.mp4"))));
  assert.deepEqual(V.judge(p, null, { audio: true }).issues.map((i) => i.code), ["no-audio"]);
});

test("real python: FramePipe writes a playable even-sized video and refuses odd sizes", { skip: HAS_FFMPEG && have("python3") && spawnSync("python3", ["-c", "import PIL, numpy"]).status === 0 ? false : "needs ffmpeg + python3 + Pillow + numpy" }, () => {
  const d = mkdtempSync(path.join(tmpdir(), "vs-py-"));
  writeFileSync(path.join(d, "framepipe.py"), V.FRAMEPIPE_PY);
  writeFileSync(path.join(d, "t.py"), `import sys\nsys.path.insert(0, ${JSON.stringify(d)})\nfrom framepipe import FramePipe\nfrom PIL import Image, ImageDraw\nimport numpy as np\nwith FramePipe(${JSON.stringify(path.join(d, "o.mp4"))}, 320, 240, fps=24) as vp:\n    for i in range(24):\n        im = Image.new("RGB", (320, 240), (10, 10, 40)); ImageDraw.Draw(im).rectangle([i*8, 60, i*8+40, 120], fill=(250, 200, 0)); vp.write(im)\n    for i in range(12):\n        vp.write(np.full((240, 320, 3), i * 20, dtype=np.uint8))\ntry:\n    FramePipe(${JSON.stringify(path.join(d, "x.mp4"))}, 321, 240)\n    print("NO-ERROR")\nexcept ValueError:\n    print("refused")\n`);
  const out = sh(`python3 ${path.join(d, "t.py")}`);
  assert.match(out, /refused/);
  const p = V.parseProbe(sh(V.probeCmd(path.join(d, "o.mp4"))));
  assert.deepEqual([p.width, p.height, p.pixFmt, p.vcodec], [320, 240, "yuv420p", "h264"]);
  assert.ok(Math.abs(p.durationSec - 1.5) < 0.1);
});
