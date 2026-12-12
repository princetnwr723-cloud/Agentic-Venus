// The video studio (pure part). No imports, no network: safe in the browser, on the server and in tests.
//
// The agent makes a video the way a person at a computer would: it WRITES ITS OWN CODE for every request (an HTML scene, a Python script,
// an ffmpeg command), runs it in its private cloud computer, CHECKS the result with hard facts (ffprobe / ffmpeg detectors) and with its own
// eyes (a contact sheet that a vision model looks at), fixes what is wrong and only then hands the file over.
// Nothing in here is a template of a video. It is plumbing that has to be exactly right so that the agent's creative work always ends
// as a file that plays everywhere: command builders, a checker, two tiny render helpers and the know-how text (STUDIO_GUIDE).

export const STUDIO_HOME = "/home/user/studio";        // helper scripts (capture.mjs, framepipe.py)
export const STUDIO_WORK = "/home/user/work/videos";   // one folder per video project
export const STUDIO_VERSION = 1;
export const STUDIO_MARK = "/home/user/.studio-v" + STUDIO_VERSION;

export const MAX_DURATION = 600;       // seconds of one render
export const MAX_FRAMES = 36_000;
export const MAX_RUN_SECONDS = 3000;   // longest a background job may run
export const DEFAULT_RUN_SECONDS = 900;

const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const shq = (s: unknown) => "'" + String(s ?? "").replace(/'/g, "'\\''") + "'";
const f2 = (n: number) => String(Math.round(n * 100) / 100);

/* ------------------------------------------------------------------ */
/* Paths and commands                                                  */
/* ------------------------------------------------------------------ */

export function projectSlug(name: unknown): string {
  const s = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "video";
}
export const projectDir = (name: unknown) => `${STUDIO_WORK}/${projectSlug(name)}`;

/** A path inside a project folder: relative, or absolute but inside it. Never "..", never a hidden escape. */
export function resolveIn(dir: string, p: unknown): string {
  let rel = String(p ?? "").replace(/\\/g, "/").trim();
  if (!rel) throw new Error("A file path is missing.");
  if (/[\u0000-\u001f]/.test(rel)) throw new Error("The path has control characters.");
  if (rel.startsWith(dir + "/")) rel = rel.slice(dir.length + 1);
  else if (rel === dir) rel = ".";
  if (rel.startsWith("/") || /^~/.test(rel)) throw new Error(`Paths must be inside the project folder (${dir}). Use a relative path such as "scene.html" or "out/final.mp4".`);
  const parts = rel.split("/").filter((x) => x && x !== ".");
  if (parts.some((x) => x === "..")) throw new Error("Paths may not contain '..'.");
  if (!parts.length) return dir;
  return `${dir}/${parts.join("/")}`;
}

/** Extra paths the studio may READ from (its own helpers and other projects of this owner): resolved, never written. */
export function readablePath(dir: string, p: unknown): string {
  const raw = String(p ?? "").trim();
  if (raw.startsWith(STUDIO_HOME + "/") || raw.startsWith(STUDIO_WORK + "/")) {
    if (raw.includes("..")) throw new Error("Paths may not contain '..'.");
    return raw;
  }
  return resolveIn(dir, raw);
}

const DANGER: Array<[RegExp, string]> = [
  [/(^|[;&|\s])(sudo\s+)?rm\s+(-[a-z]*\s+)*(\/|~|\$HOME|\/home(\/user)?\/?)(\s|$|\*)/i, "deleting the whole computer or home folder"],
  [/\bmkfs\b|\bdd\s+[^|;]*of=\/dev\/(sd|nvme|vd)/i, "formatting a disk"],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, "a fork bomb"],
  [/\b(shutdown|reboot|poweroff|halt)\b/i, "switching the computer off"],
  [/x11grab|-i\s+:\d|\bscrot\b|\bimport\s+-window\s+root\b/i, "recording or reading the screen of the owner's browser"],
];
/** The terminal of the studio is for making videos. These things are never needed for that. (The browser rules of the terminal apply on top: see lib/pc-guard.ts.) */
export function commandViolation(command: string): string | null {
  const c = String(command ?? "");
  for (const [re, what] of DANGER) if (re.test(c)) return `Blocked: this command would be ${what}. A video never needs that.`;
  return null;
}

/* ------------------------------------------------------------------ */
/* Probe, analysis, judgement                                          */
/* ------------------------------------------------------------------ */

export type Probe = {
  hasVideo: boolean; hasAudio: boolean; durationSec: number; width: number; height: number; fps: number;
  vcodec: string; acodec: string; pixFmt: string; sampleRate: number; sizeBytes: number; bitrateKbps: number; container: string;
};

export const probeCmd = (file: string) => `ffprobe -v error -print_format json -show_format -show_streams ${shq(file)}`;

export function parseProbe(text: string): Probe | null {
  let j: any;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const streams: any[] = Array.isArray(j.streams) ? j.streams : [];
  const v = streams.find((s) => s?.codec_type === "video" && s?.disposition?.attached_pic !== 1);
  const a = streams.find((s) => s?.codec_type === "audio");
  const fmt = j.format ?? {};
  const rate = (s: unknown) => { const m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(String(s ?? "")); if (!m) return 0; const d = Number(m[2]); return d ? Number(m[1]) / d : 0; };
  const duration = num(fmt.duration, 0) || num(v?.duration, 0) || num(a?.duration, 0);
  return {
    hasVideo: !!v, hasAudio: !!a, durationSec: Math.round(duration * 1000) / 1000,
    width: num(v?.width, 0), height: num(v?.height, 0), fps: Math.round((rate(v?.avg_frame_rate) || rate(v?.r_frame_rate)) * 100) / 100,
    vcodec: String(v?.codec_name ?? ""), acodec: String(a?.codec_name ?? ""), pixFmt: String(v?.pix_fmt ?? ""), sampleRate: num(a?.sample_rate, 0),
    sizeBytes: num(fmt.size, 0), bitrateKbps: Math.round(num(fmt.bit_rate, 0) / 1000), container: String(fmt.format_name ?? ""),
  };
}

export type Span = { start: number; end: number; dur: number };
export type Analysis = { black: Span[]; freeze: Span[]; silence: Span[]; meanVolume: number | null; maxVolume: number | null };

/** Frame and sound detectors in ONE pass over the file (everything is printed on stderr). */
export function analyzeCmd(file: string, hasAudio: boolean) {
  const af = hasAudio ? ` -af "silencedetect=n=-45dB:d=0.8,volumedetect"` : "";
  return `ffmpeg -hide_banner -nostats -i ${shq(file)} -vf "blackdetect=d=0.4:pic_th=0.97,freezedetect=n=0.003:d=1.5"${af} -f null - 2>&1`;
}

export function parseAnalysis(text: string, totalSec: number): Analysis {
  const t = String(text ?? "");
  const black: Span[] = [];
  for (const m of t.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)\s+black_duration:\s*([\d.]+)/g)) black.push({ start: +m[1], end: +m[2], dur: +m[3] });
  const fs = [...t.matchAll(/freeze_start:\s*([\d.]+)/g)].map((m) => +m[1]);
  const fd = [...t.matchAll(/freeze_duration:\s*([\d.]+)/g)].map((m) => +m[1]);
  const freeze: Span[] = fs.map((s, i) => { const d = fd[i] ?? Math.max(0, totalSec - s); return { start: s, end: s + d, dur: d }; });
  const ss = [...t.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Math.max(0, +m[1]));
  const se = [...t.matchAll(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g)].map((m) => ({ end: +m[1], dur: +m[2] }));
  const silence: Span[] = ss.map((s, i) => { const e = se[i]; return e ? { start: s, end: e.end, dur: e.dur } : { start: s, end: totalSec, dur: Math.max(0, totalSec - s) }; });
  const mean = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(t);
  const max = /max_volume:\s*(-?[\d.]+)\s*dB/.exec(t);
  return { black, freeze, silence, meanVolume: mean ? +mean[1] : null, maxVolume: max ? +max[1] : null };
}

export type Expect = { durationSec?: number; width?: number; height?: number; fps?: number; audio?: boolean };
export type Issue = { level: "error" | "warn"; code: string; text: string; fix: string };

const sum = (xs: Span[]) => xs.reduce((n, s) => n + s.dur, 0);
const at = (s: Span) => `${f2(s.start)}s–${f2(s.end)}s`;

/** Hard facts only (no taste). Every issue says what is wrong AND what to do about it. */
export function judge(p: Probe | null, a: Analysis | null, e: Expect = {}): { ok: boolean; issues: Issue[] } {
  const issues: Issue[] = [];
  const add = (level: Issue["level"], code: string, text: string, fix: string) => issues.push({ level, code, text, fix });
  if (!p) { add("error", "unreadable", "The file cannot be read (ffprobe failed).", "Check the render log: the file is missing, empty or cut off. Render it again."); return { ok: false, issues }; }
  if (!p.hasVideo) add("error", "no-video", "There is no video picture in the file.", "The render wrote only audio or nothing. Fix the render step and run it again.");
  if (p.durationSec < 0.5) add("error", "too-short", `The file is only ${f2(p.durationSec)} s long.`, "The render stopped early. Read the log of the job.");
  if (p.hasVideo) {
    if (p.width % 2 || p.height % 2) add("error", "odd-size", `The size ${p.width}x${p.height} has an odd side.`, "H.264 needs even sides: use scale=trunc(iw/2)*2:trunc(ih/2)*2 or choose an even size.");
    if (p.pixFmt && p.pixFmt !== "yuv420p") add("warn", "pix-fmt", `Pixel format is ${p.pixFmt}; QuickTime, phones and most social apps need yuv420p.`, "Add -pix_fmt yuv420p (video.deliver converts it for you).");
    if (p.vcodec && p.vcodec !== "h264") add("warn", "codec", `Video codec is ${p.vcodec}, not h264.`, "Encode with libx264 (video.deliver converts it for you).");
    if (p.fps && p.fps < 12) add("warn", "low-fps", `Only ${f2(p.fps)} frames per second: motion will look choppy.`, "Render at 24, 25 or 30 fps.");
  }
  if (e.audio === true && !p.hasAudio) add("error", "no-audio", "The video should have sound but has no audio track.", "Mix the narration / music (video.voice, video.music, video.mix) and add it with video.finalize.");
  if (p.hasAudio) {
    if (a && a.meanVolume !== null && a.meanVolume < -50) add("warn", "quiet", `The sound is almost silent (mean ${f2(a.meanVolume)} dB).`, "Raise the gain or normalise (video.mix does loudness normalisation).");
    if (a && a.maxVolume !== null && a.maxVolume >= -0.1) add("warn", "clipping", "The sound peaks at 0 dB: it may distort.", "Lower the gain or use video.mix (it limits peaks).");
    if (a && p.durationSec > 3 && sum(a.silence) / p.durationSec > 0.5 && e.audio === true) add("warn", "mostly-silent", `More than half of the video is silent (${a.silence.slice(0, 3).map(at).join(", ")}).`, "Check the timing of the narration (adelay) and that the music is long enough.");
  }
  if (a && p.durationSec > 0) {
    if (a.black.length && a.black[0].start < 0.05 && a.black[0].dur > 0.5) add("warn", "starts-black", `The video starts with ${f2(a.black[0].dur)} s of black.`, "Make the first frame show the opening picture at once (no black lead-in) unless a fade-in is wanted.");
    for (const b of a.black) if (b.dur > 1.2 && !(b.start < 0.05)) add("warn", "black-gap", `Black screen at ${at(b)} (${f2(b.dur)} s).`, "A scene did not draw. Look at the frame at that time (video.look) and fix the scene.");
    if (sum(a.black) / p.durationSec > 0.8) add("error", "all-black", "Almost the whole video is black.", "The scene drew nothing: check the page / script for errors and the log of the render.");
    if (sum(a.freeze) / p.durationSec > 0.6 && p.durationSec > 4) add("warn", "static", `Nothing moves for ${f2(sum(a.freeze))} s of ${f2(p.durationSec)} s (${a.freeze.slice(0, 3).map(at).join(", ")}).`, "Fine for a slide on purpose; if not, the animation did not run (time was not advanced). Check window.renderFrame / animation seeking.");
  }
  if (e.durationSec && p.durationSec) {
    const d = Math.abs(p.durationSec - e.durationSec);
    if (d > Math.max(1.5, e.durationSec * 0.15)) add("warn", "length", `Length is ${f2(p.durationSec)} s but about ${f2(e.durationSec)} s was wanted.`, "Change the scene timings or the duration of the render.");
  }
  if ((e.width && p.width && e.width !== p.width) || (e.height && p.height && e.height !== p.height)) add("warn", "size", `Size is ${p.width}x${p.height} but ${e.width ?? "?"}x${e.height ?? "?"} was wanted.`, "Render again at the wanted size.");
  if (p.sizeBytes > 400 * 1024 * 1024) add("error", "huge", `The file is ${Math.round(p.sizeBytes / 1048576)} MB: too big to hand over.`, "Use a higher -crf (22–26) or a lower size / fps.");
  else if (p.sizeBytes > 100 * 1024 * 1024) add("warn", "big", `The file is ${Math.round(p.sizeBytes / 1048576)} MB.`, "A higher -crf (20–24) keeps it light for sharing.");
  return { ok: !issues.some((i) => i.level === "error"), issues };
}

export function formatReport(p: Probe | null, a: Analysis | null, verdict: { ok: boolean; issues: Issue[] }): string {
  const L: string[] = [];
  if (p) {
    L.push(`Facts: ${p.hasVideo ? `${p.width}x${p.height} @ ${f2(p.fps)} fps, ${p.vcodec || "?"}/${p.pixFmt || "?"}` : "no picture"} · ${p.hasAudio ? `audio ${p.acodec} ${p.sampleRate} Hz` : "no audio"} · ${f2(p.durationSec)} s · ${(p.sizeBytes / 1048576).toFixed(1)} MB · ${p.bitrateKbps} kb/s`);
  }
  if (a) {
    const bits: string[] = [];
    if (a.black.length) bits.push(`black: ${a.black.slice(0, 4).map(at).join(", ")}`);
    if (a.freeze.length) bits.push(`still: ${a.freeze.slice(0, 4).map(at).join(", ")}`);
    if (a.silence.length) bits.push(`silent: ${a.silence.slice(0, 4).map(at).join(", ")}`);
    if (a.meanVolume !== null) bits.push(`loudness mean ${a.meanVolume} dB, peak ${a.maxVolume} dB`);
    L.push(bits.length ? `Detectors: ${bits.join(" · ")}` : "Detectors: no black frames, no frozen stretches, no long silence.");
  }
  if (!verdict.issues.length) L.push("RESULT: PASS. No technical problem found. Still look at the picture (video.look) before you hand it over.");
  else {
    L.push(verdict.ok ? "RESULT: PASS WITH WARNINGS" : "RESULT: FIX NEEDED");
    for (const i of verdict.issues) L.push(`- [${i.level}] ${i.text} → ${i.fix}`);
  }
  return L.join("\n");
}

/* ------------------------------------------------------------------ */
/* Contact sheet: how the agent SEES its video                         */
/* ------------------------------------------------------------------ */

export function sheetPlan(durationSec: number, wanted: number): { count: number; cols: number; rows: number; times: number[] } {
  const d = Math.max(0.1, durationSec);
  const count = clamp(Math.round(wanted) || 9, 1, 16);
  const cols = count <= 2 ? count : count <= 6 ? 3 : 4;
  const rows = Math.ceil(count / cols);
  const times = Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) * d / count) * 100) / 100);
  return { count, cols, rows, times };
}

/** One JPEG with all the sampled frames in a grid, row by row: one frame from every equal slice of the video. */
export function sheetCmd(file: string, out: string, durationSec: number, o: { count?: number; tileWidth?: number; quality?: number } = {}) {
  const plan = sheetPlan(durationSec, o.count ?? 9);
  const tw = clamp(Math.round(num(o.tileWidth, 480) / 2) * 2, 160, 960);
  // one output frame per slice (fps = count / duration); the middle of each slice is where the time labels point
  const vf = `fps=${plan.count}/${f2(Math.max(0.1, durationSec))}:start_time=${f2(Math.max(0.1, durationSec) / plan.count / 2)},scale=${tw}:-2:flags=lanczos,tile=${plan.cols}x${plan.rows}:padding=6:margin=6:color=0x202020`;
  return { plan, cmd: `ffmpeg -y -loglevel error -i ${shq(file)} -vf "${vf}" -frames:v 1 -q:v ${clamp(Math.round(num(o.quality, 4)), 2, 12)} ${shq(out)}` };
}

export const stillCmd = (file: string, out: string, maxWidth = 1600) =>
  `ffmpeg -y -loglevel error -i ${shq(file)} -vf "scale='min(${maxWidth},iw)':-2:flags=lanczos" -frames:v 1 -q:v 4 ${shq(out)}`;

export const LOOK_PROMPT = (times: number[], cols: number, question?: string) =>
  `You are a strict video quality reviewer. The picture is a contact sheet: ${times.length} frames of ONE video, sampled evenly, in reading order (left to right, then top to bottom, ${cols} per row) at about these seconds: ${times.join(", ")}.\n` +
  `Judge it as a viewer on a phone would. Report only what you can really see. Check: text that is cut off, overlapping, too small to read, low contrast, or showing empty boxes (missing font / "tofu"); frames that are empty or black; things outside the frame; layouts that look unfinished, cluttered or unbalanced; placeholder or lorem text; style that changes from frame to frame; wrong or garbled language.\n` +
  (question ? `The owner of the video also wants to know: ${question}\n` : "") +
  `Answer in at most 12 lines: first line "VERDICT: PASS" or "VERDICT: FIX", then each problem as "frame N (≈t s): what is wrong → what to change". If it is good, say in one line what works well.`;

/* ------------------------------------------------------------------ */
/* Voice, music, mix, finalize, concat                                 */
/* ------------------------------------------------------------------ */

const VOICES: Record<string, string> = {
  en: "en-us", "en-us": "en-us", "en-gb": "en-gb", "en-in": "en-gb", hi: "hi", hinglish: "hi", "hi-en": "hi", mr: "mr", bn: "bn", ta: "ta", te: "te", gu: "gu", pa: "pa", kn: "kn", ml: "ml", ur: "ur", ne: "ne",
  es: "es", fr: "fr", de: "de", pt: "pt", it: "it", ru: "ru", ar: "ar", ja: "ja", zh: "cmn", ko: "ko", tr: "tr", id: "id", nl: "nl", pl: "pl", sv: "sv", vi: "vi", th: "th",
};
export const ttsVoice = (lang: unknown) => VOICES[String(lang ?? "en").toLowerCase().trim()] ?? VOICES[String(lang ?? "").toLowerCase().split(/[-_]/)[0]] ?? "en-us";

/** Offline speech (espeak-ng): always available, clear but robotic. Output: 44.1 kHz stereo, the format video.mix expects. */
export function ttsCmd(o: { textFile: string; out: string; lang?: string; speed?: number; pitch?: number }) {
  const speed = clamp(Math.round(num(o.speed, 150)), 80, 260);
  const pitch = clamp(Math.round(num(o.pitch, 50)), 0, 99);
  return `espeak-ng -v ${shq(ttsVoice(o.lang))} -s ${speed} -p ${pitch} -f ${shq(o.textFile)} --stdout | ffmpeg -y -loglevel error -i - -ar 44100 -ac 2 ${shq(o.out)}`;
}

export type Mood = "calm" | "upbeat" | "cinematic" | "tense" | "warm";
const CHORDS: Record<Mood, { f: number[]; lp: number; trem: number; pulse: number }> = {
  calm:      { f: [220, 261.63, 329.63, 392], lp: 1600, trem: 0.22, pulse: 0 },        // A minor 7
  warm:      { f: [196, 246.94, 293.66, 392], lp: 1500, trem: 0.18, pulse: 0 },        // G major
  upbeat:    { f: [261.63, 329.63, 392, 523.25], lp: 3200, trem: 0.5, pulse: 2 },      // C major, pulsing
  cinematic: { f: [73.42, 110, 146.83, 174.61], lp: 1100, trem: 0.12, pulse: 0 },      // D minor drone
  tense:     { f: [110, 130.81, 155.56, 185], lp: 1300, trem: 0.9, pulse: 0 },         // diminished
};
export const MOODS = Object.keys(CHORDS) as Mood[];

/** An ambient music bed made by ffmpeg itself (layered tones, slow movement, echo). No download, no licence: honest, simple, always there. */
export function musicCmd(o: { mood?: string; seconds: number; out: string }) {
  const m = CHORDS[(String(o.mood ?? "calm").toLowerCase() as Mood)] ?? CHORDS.calm;
  const s = clamp(num(o.seconds, 30), 1, MAX_DURATION);
  const ins = m.f.map((f) => `-f lavfi -i "sine=f=${f}:sample_rate=44100:d=${f2(s)}"`).join(" ");
  const pulse = m.pulse ? `apulsator=hz=${m.pulse}:amount=0.35,` : "";
  const fadeOut = Math.max(0, s - 3);
  const fc = `${m.f.map((_, i) => `[${i}:a]`).join("")}amix=inputs=${m.f.length}:normalize=0,lowpass=f=${m.lp},tremolo=f=${m.trem}:d=0.45,${pulse}aecho=0.8:0.6:70|130:0.3|0.2,volume=0.55,afade=t=in:d=2,afade=t=out:st=${f2(fadeOut)}:d=${f2(Math.min(3, s))},aformat=channel_layouts=stereo`;
  return `ffmpeg -y -loglevel error ${ins} -filter_complex "${fc}" -ar 44100 -ac 2 ${shq(o.out)}`;
}

export type Voice = { file: string; at: number };
/**
 * Voice segments (each starting at a second of the video) + an optional music file, mixed into one track of exactly `duration` seconds.
 * With duck:true the music gets quieter whenever someone speaks. Loudness is normalised (-16 LUFS) and peaks are limited.
 */
export function mixCmd(o: { voices: Voice[]; music?: string; out: string; duration: number; musicGainDb?: number; duck?: boolean; loudness?: boolean }) {
  const dur = clamp(num(o.duration, 10), 0.5, MAX_DURATION);
  const voices = (o.voices ?? []).filter((v) => v && v.file);
  if (!voices.length && !o.music) throw new Error("Nothing to mix: give at least one voice file or a music file.");
  const ins: string[] = voices.map((v) => `-i ${shq(v.file)}`);
  if (o.music) ins.push(`-stream_loop -1 -i ${shq(o.music)}`);
  const F: string[] = [];
  voices.forEach((v, i) => { const ms = Math.max(0, Math.round(num(v.at, 0) * 1000)); F.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${i}]`); });
  if (voices.length > 1) F.push(`${voices.map((_, i) => `[v${i}]`).join("")}amix=inputs=${voices.length}:normalize=0:duration=longest[vm]`);
  else if (voices.length === 1) F.push(`[v0]anull[vm]`);
  if (o.music) {
    const mi = voices.length;
    const g = clamp(num(o.musicGainDb, voices.length ? -16 : -6), -40, 6);
    F.push(`[${mi}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${f2(dur)},volume=${g}dB,afade=t=in:d=${f2(Math.min(1.5, dur / 4))},afade=t=out:st=${f2(Math.max(0, dur - 2))}:d=${f2(Math.min(2, dur / 2))}[mu]`);
  }
  if (voices.length && o.music && o.duck !== false) F.push(`[vm]asplit=2[vs][vo]`, `[mu][vs]sidechaincompress=threshold=0.04:ratio=10:attack=15:release=350[du]`, `[vo][du]amix=inputs=2:normalize=0:duration=longest[mx]`);
  else if (voices.length && o.music) F.push(`[vm][mu]amix=inputs=2:normalize=0:duration=longest[mx]`);
  else if (voices.length) F.push(`[vm]anull[mx]`);
  else F.push(`[mu]anull[mx]`);
  F.push(`[mx]${o.loudness === false ? "" : "loudnorm=I=-16:TP=-1.5:LRA=11,"}alimiter=limit=0.95,atrim=0:${f2(dur)},apad=whole_dur=${f2(dur)}[aout]`);
  return `ffmpeg -y -loglevel error ${ins.join(" ")} -filter_complex "${F.join(";")}" -map "[aout]" -ar 44100 -ac 2 -t ${f2(dur)} ${shq(o.out)}`;
}

/** Picture (+ optional sound) into the one file that plays everywhere: H.264 high, yuv420p, even sides, AAC, moov atom first. */
export function finalizeCmd(o: { video: string; audio?: string; out: string; durationSec?: number; crf?: number; maxHeight?: number; fps?: number; silentIfNone?: boolean; hasAudioInVideo?: boolean }) {
  const crf = clamp(Math.round(num(o.crf, 18)), 14, 30);
  const scale = o.maxHeight ? `scale=-2:'min(${Math.round(num(o.maxHeight, 1080))},ih)'` : `scale=trunc(iw/2)*2:trunc(ih/2)*2`;
  const vf = `${scale},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`;
  const useExtra = !!o.audio;
  const ins = [`-i ${shq(o.video)}`];
  if (useExtra) ins.push(`-i ${shq(o.audio)}`);
  else if (!o.hasAudioInVideo && o.silentIfNone !== false) ins.push(`-f lavfi -i anullsrc=r=44100:cl=stereo`);
  const maps = [`-map 0:v:0`];
  if (useExtra) maps.push(`-map 1:a:0`);
  else if (o.hasAudioInVideo) maps.push(`-map 0:a:0`);
  else if (o.silentIfNone !== false) maps.push(`-map 1:a:0`);
  const hasAud = maps.length > 1;
  const t = o.durationSec ? ` -t ${f2(o.durationSec)}` : hasAud && !o.hasAudioInVideo && !useExtra ? " -shortest" : "";
  const fps = o.fps ? ` -r ${Math.round(num(o.fps, 30))}` : "";
  const aud = hasAud ? ` -af apad -c:a aac -b:a 160k -ar 44100 -ac 2` : "";
  return `ffmpeg -y -loglevel error ${ins.join(" ")} ${maps.join(" ")} -vf "${vf}" -c:v libx264 -preset medium -crf ${crf} -profile:v high -pix_fmt yuv420p${fps}${aud} -movflags +faststart${t} ${shq(o.out)}`;
}

/** What has to change before a file is handed over: nothing (just move the index to the front), or a re-encode. */
export function compatPlan(p: Probe): { reencode: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (p.vcodec && p.vcodec !== "h264") reasons.push(`video codec ${p.vcodec}`);
  if (p.pixFmt && p.pixFmt !== "yuv420p") reasons.push(`pixel format ${p.pixFmt}`);
  if (p.width % 2 || p.height % 2) reasons.push("odd size");
  if (p.hasAudio && p.acodec && p.acodec !== "aac") reasons.push(`audio codec ${p.acodec}`);
  return { reencode: reasons.length > 0, reasons };
}
export const faststartCmd = (inp: string, out: string) => `ffmpeg -y -loglevel error -i ${shq(inp)} -c copy -movflags +faststart ${shq(out)}`;

export const concatListText = (files: string[]) => files.map((f) => `file '${String(f).replace(/'/g, "'\\''")}'`).join("\n") + "\n";

/* ------------------------------------------------------------------ */
/* capture.mjs: arguments and command                                  */
/* ------------------------------------------------------------------ */

export type CaptureArgs = { html: string; out: string; width: number; height: number; fps: number; duration: number; from: number; to: number; frames: number; still: number | null; audio?: string; quality: "fast" | "high"; crf: number };

/** Validates what the agent asked for. The numbers that could hurt (frames, size) are clamped, not trusted. */
export function captureArgs(dir: string, a: Record<string, unknown>): CaptureArgs {
  const html = resolveIn(dir, a.html ?? a.page ?? a.file);
  if (!/\.html?$/i.test(html)) throw new Error("html must be a .html file inside the project.");
  const still = a.still_at === undefined || a.still_at === null || a.still_at === "" ? null : Math.max(0, num(a.still_at, 0));
  const width = clamp(Math.round(num(a.width, 1280) / 2) * 2, 240, 3840);
  const height = clamp(Math.round(num(a.height, 720) / 2) * 2, 240, 3840);
  const fps = clamp(Math.round(num(a.fps, 30)), 1, 60);
  const duration = clamp(num(a.duration, 0), 0, MAX_DURATION);
  const from = clamp(num(a.from, 0), 0, MAX_DURATION);
  const to = clamp(num(a.to, 0), 0, MAX_DURATION);
  const span = (to > from ? to : duration) - from;
  const frames = still !== null ? 1 : duration || to ? Math.max(1, Math.round(span * fps)) : 0;
  if (frames > MAX_FRAMES) throw new Error(`That is ${frames} frames; the limit of one render is ${MAX_FRAMES}. Render it in parts with from / to (then join them) or lower the fps.`);
  const defOut = still !== null ? "out/still.png" : "out/video.mp4";
  const out = resolveIn(dir, a.out ?? defOut);
  if (still !== null && !/\.(png|jpe?g)$/i.test(out)) throw new Error("A still picture needs an out name ending in .png or .jpg.");
  if (still === null && !/\.mp4$/i.test(out)) throw new Error("out must end in .mp4.");
  return { html, out, width, height, fps, duration, from, to, frames, still, audio: a.audio ? readablePath(dir, a.audio) : undefined, quality: a.quality === "fast" ? "fast" : "high", crf: clamp(Math.round(num(a.crf, 18)), 14, 30) };
}

export function captureCmd(c: CaptureArgs): string {
  const p = [`node ${STUDIO_HOME}/capture.mjs`, `--html ${shq(c.html)}`, `--out ${shq(c.out)}`, `--width ${c.width}`, `--height ${c.height}`, `--fps ${c.fps}`, `--format ${c.quality === "fast" ? "jpeg" : "png"}`, `--crf ${c.crf}`];
  if (c.still !== null) p.push(`--still ${c.still}`);
  else { if (c.duration) p.push(`--duration ${c.duration}`); if (c.from) p.push(`--from ${c.from}`); if (c.to) p.push(`--to ${c.to}`); if (c.audio) p.push(`--audio ${shq(c.audio)}`); }
  return `mkdir -p ${shq(c.out.replace(/\/[^/]*$/, ""))} && ${p.join(" ")}`;
}
/** Seconds a render may take: generous, but never endless. */
export const captureTimeout = (c: CaptureArgs) => clamp(Math.round(c.frames * (c.quality === "fast" ? 0.25 : 0.5) * (c.width * c.height > 1_500_000 ? 1.8 : 1)) + 120, 120, MAX_RUN_SECONDS);

/* ------------------------------------------------------------------ */
/* Setup of the cloud computer                                         */
/* ------------------------------------------------------------------ */

/** Idempotent. Everything is already in the sandbox image; this only fills a gap on an older computer. Writes the marker last. */
export const STUDIO_SETUP = `#!/bin/bash
set +e
mkdir -p ${STUDIO_HOME} ${STUDIO_WORK} /tmp/jobs
echo "[studio] checking tools"
need=""
command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 || need="$need ffmpeg"
command -v espeak-ng >/dev/null 2>&1 || need="$need espeak-ng"
fc-list 2>/dev/null | grep -qi "devanagari\\|lohit-deva" || need="$need fonts-lohit-deva fonts-noto-core"
fc-list 2>/dev/null | grep -qi "dejavu\\|liberation\\|noto" || need="$need fonts-dejavu-core fonts-liberation"
if [ -n "$need" ]; then
  echo "[studio] installing:$need"
  (sudo -n apt-get update -qq || apt-get update -qq) >/dev/null 2>&1
  (sudo -n apt-get install -y -qq --no-install-recommends $need || apt-get install -y -qq --no-install-recommends $need) >/dev/null 2>&1
  fc-cache -f >/dev/null 2>&1
fi
python3 -c "import PIL, numpy" 2>/dev/null || pip3 install --user -q pillow numpy 2>/dev/null || pip3 install --user --break-system-packages -q pillow numpy 2>/dev/null
if [ ! -d /home/user/runner/node_modules/playwright-core ] && [ ! -d ${STUDIO_HOME}/node_modules/playwright-core ]; then
  echo "[studio] installing the page renderer"
  (cd ${STUDIO_HOME} && echo '{}' > package.json && npm i playwright-core@1.49.1 --no-audit --no-fund --silent) >/dev/null 2>&1
fi
ok=1
command -v ffmpeg >/dev/null 2>&1 || { echo "[studio] ffmpeg is missing"; ok=0; }
command -v node >/dev/null 2>&1 || { echo "[studio] node is missing"; ok=0; }
[ -x /usr/bin/google-chrome-stable ] || [ -x /usr/bin/google-chrome ] || [ -x /usr/bin/chromium ] || [ -x /usr/bin/chromium-browser ] || echo "[studio] note: no Chrome found, HTML scenes cannot be rendered (python and ffmpeg still work)"
[ $ok = 1 ] && echo ${STUDIO_VERSION} > ${STUDIO_MARK} && echo "[studio] ready"
exit 0
`;

/** Renders a LOCAL page to mp4 with a virtual clock, frame by frame. The page is the agent's own work; this file only drives it. */
export const CAPTURE_MJS = String.raw`// AgenticVenus studio: local HTML page -> MP4, frame by frame, deterministic.
// The page defines window.VIDEO_DURATION (seconds) and (optionally) window.renderFrame(t, i, fps) that draws the page at time t.
// CSS / Web Animations are seeked automatically to t, so a page with plain CSS animations works without any script.
// The page may only use local files: every http(s) request is blocked on purpose (download libraries and fonts into the project first).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const argv = process.argv.slice(2);
const A = {};
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) { const nx = argv[i + 1]; A[argv[i].slice(2)] = nx !== undefined && !nx.startsWith("--") ? nx : "1"; }
const die = (m, c = 1) => { console.error("ERROR: " + m); process.exit(c); };

const html = A.html && path.resolve(A.html);
if (!html || !existsSync(html)) die("html file not found: " + A.html);
const out = path.resolve(A.out || "out/video.mp4");
mkdirSync(path.dirname(out), { recursive: true });
const W = Math.max(2, Math.round(+A.width || 1280) & ~1), H = Math.max(2, Math.round(+A.height || 720) & ~1);
const FPS = Math.min(60, Math.max(1, Math.round(+A.fps || 30)));
const FMT = A.format === "jpeg" ? "jpeg" : "png";
const CRF = String(Math.min(30, Math.max(14, Math.round(+A.crf || 18))));
const still = A.still !== undefined ? Math.max(0, +A.still || 0) : null;

function loadPlaywright() {
  for (const base of ["/home/user/runner/", "/home/user/studio/", process.cwd() + "/"]) {
    try { return createRequire(base + "x.js")("playwright-core"); } catch (e) { /* try the next folder */ }
  }
  return null;
}
const pw = loadPlaywright();
if (!pw) die("the page renderer (playwright-core) is not installed. Run video.status after a moment, or call video.run with: cd /home/user/studio && npm i playwright-core@1.49.1");
const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && existsSync(p));
if (!CHROME) die("no Chrome is installed in this computer, so HTML scenes cannot be rendered. Use python (framepipe.py) or ffmpeg instead.");

const blocked = [], problems = [];
const browser = await pw.chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-color-profile=srgb", "--font-render-hinting=none", "--disable-lcd-text", "--mute-audio", "--allow-file-access-from-files"] });
let ff = null;
try {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, reducedMotion: "no-preference" });
  await ctx.route(/^https?:/i, (r) => { blocked.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => problems.push("page error: " + String(e && e.message || e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text().slice(0, 300)); });
  await page.goto(pathToFileURL(html).href, { waitUntil: "load", timeout: 60000 });
  await page.evaluate(async () => { try { await document.fonts.ready; } catch (e) {} await Promise.all([...document.images].map((i) => (i.decode ? i.decode().catch(() => {}) : null))); });

  let dur = +A.duration || 0;
  if (!dur) dur = +(await page.evaluate(() => +window.VIDEO_DURATION || 0)) || 0;
  const t0 = still !== null ? still : Math.max(0, +A.from || 0);
  let t1 = still !== null ? still : (+A.to > t0 ? +A.to : dur);
  if (still === null && !(t1 > t0)) die("no duration: pass --duration or set window.VIDEO_DURATION in the page.");
  const N = still !== null ? 1 : Math.max(1, Math.round((t1 - t0) * FPS));

  const draw = (t, i) => page.evaluate(async ([t, i, fps]) => {
    if (typeof window.renderFrame === "function") await window.renderFrame(t, i, fps);
    for (const a of document.getAnimations ? document.getAnimations() : []) { try { a.pause(); a.currentTime = t * 1000; } catch (e) {} }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, [t, i, FPS]);
  const shot = () => page.screenshot(FMT === "png" ? { type: "png" } : { type: "jpeg", quality: 95 });

  if (still !== null) {
    await draw(t0, 0);
    const buf = await shot();
    const fs = await import("node:fs");
    fs.writeFileSync(out, buf);
    console.log("DONE still " + out + " at " + t0 + "s");
  } else {
    const audio = A.audio ? path.resolve(A.audio) : null;
    if (audio && !existsSync(audio)) die("audio file not found: " + A.audio);
    const args = ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", FMT === "png" ? "png" : "mjpeg", "-i", "-"];
    if (audio) args.push("-ss", String(t0), "-i", audio);
    args.push("-map", "0:v:0"); if (audio) args.push("-map", "1:a:0");
    args.push("-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", CRF, "-profile:v", "high", "-r", String(FPS));
    if (audio) args.push("-af", "apad", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2", "-t", String(N / FPS));
    args.push("-movflags", "+faststart", out);
    ff = spawn("ffmpeg", args, { stdio: ["pipe", "inherit", "inherit"] });
    let ffErr = null; ff.on("error", (e) => { ffErr = e; });
    const done = new Promise((res) => ff.on("close", (c) => res(c)));
    ff.stdin.on("error", () => {});
    const started = Date.now();
    for (let i = 0; i < N; i++) {
      if (ffErr) die("ffmpeg could not start: " + ffErr.message);
      await draw(t0 + i / FPS, i);
      const buf = await shot();
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
      if (i % 15 === 0 || i === N - 1) console.log("PROGRESS " + (i + 1) + "/" + N + " frames, " + Math.round((Date.now() - started) / 1000) + "s");
    }
    ff.stdin.end();
    const code = await done;
    if (code !== 0) die("ffmpeg stopped with code " + code, 2);
    console.log("DONE " + out + " " + N + " frames, " + (N / FPS).toFixed(2) + "s of video");
  }
  if (blocked.length) console.log("NOTE: " + blocked.length + " network request(s) were blocked (the page may only use local files), e.g. " + blocked.slice(0, 3).join(" , "));
  if (problems.length) console.log("PAGE PROBLEMS (" + problems.length + "):\n" + [...new Set(problems)].slice(0, 6).join("\n"));
} catch (e) {
  console.error("ERROR: " + (e && e.message || e));
  if (ff) try { ff.kill("SIGKILL"); } catch (x) {}
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
`;

/** Python helper: stream frames (PIL images, numpy arrays or raw RGB bytes) into ffmpeg. The agent writes the drawing; this only encodes. */
export const FRAMEPIPE_PY = String.raw`"""AgenticVenus studio helper: write frames, get an MP4 that plays everywhere.

    import sys; sys.path.insert(0, "/home/user/studio")
    from framepipe import FramePipe
    with FramePipe("out/video.mp4", 1280, 720, fps=30, audio="voice.wav") as vp:
        for i in range(int(8 * 30)):
            vp.write(my_draw_function(i / 30))      # PIL.Image, numpy HxWx3 uint8, or bytes
"""
import subprocess


class FramePipe:
    def __init__(self, out, width, height, fps=30, audio=None, crf=18, duration=None, preset="medium"):
        if width % 2 or height % 2:
            raise ValueError("width and height must be even (H.264)")
        self.w, self.h, self.fps, self.n = int(width), int(height), int(fps), 0
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (self.w, self.h), "-r", str(self.fps), "-i", "-"]
        if audio:
            cmd += ["-i", audio]
        cmd += ["-map", "0:v:0"] + (["-map", "1:a:0"] if audio else [])
        cmd += ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-profile:v", "high", "-pix_fmt", "yuv420p"]
        if audio:
            cmd += ["-af", "apad", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2"]
            if duration:
                cmd += ["-t", str(duration)]
        cmd += ["-movflags", "+faststart", out]
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE)

    def write(self, frame):
        if hasattr(frame, "convert"):          # PIL image
            if frame.size != (self.w, self.h):
                frame = frame.resize((self.w, self.h))
            frame = frame.convert("RGB").tobytes()
        elif hasattr(frame, "tobytes"):        # numpy array
            if tuple(frame.shape[:2]) != (self.h, self.w):
                raise ValueError("frame is %s, expected %dx%d" % (frame.shape, self.h, self.w))
            frame = frame.astype("uint8").tobytes()
        self.p.stdin.write(frame)
        self.n += 1

    def close(self):
        if self.p.stdin and not self.p.stdin.closed:
            self.p.stdin.close()
        code = self.p.wait()
        if code != 0:
            raise RuntimeError("ffmpeg stopped with code %d" % code)
        return self.n

    def __enter__(self):
        return self

    def __exit__(self, et, ev, tb):
        if et:
            try:
                self.p.kill()
            except Exception:
                pass
            return False
        self.close()
        return False
`;

/* ------------------------------------------------------------------ */
/* Is this message about making a video file?                          */
/* ------------------------------------------------------------------ */

const VID = /\b(video|videos|reel|reels|shorts?|mp4|animation film|animated video|motion graphics?|promo|trailer|vlog|explainer|slideshow|film)\b/i;
const MAKE = /\b(make|create|build|generate|produce|render|edit|bana|banao|bnao|banado|bana\s*do|bna\s*do|banana|banaye|chahiye|chaiye|need|want|trim|cut|merge|join|add (music|voice|captions?|subtitles?))\b/i;
export function wantsVideoWork(text: string): boolean {
  const t = String(text ?? "");
  return t.length >= 5 && VID.test(t) && MAKE.test(t) && !/^\s*\//.test(t);
}

/* ------------------------------------------------------------------ */
/* The know-how the agent reads before it makes a video                */
/* ------------------------------------------------------------------ */

export const STUDIO_GUIDE = `VIDEO STUDIO: how you make a video (read this once per video; it is know-how, NOT a template)

YOU ARE THE DIRECTOR AND THE PROGRAMMER. There is no ready-made video format and no fixed prompt. For every request you decide the idea, the structure, the look and the method, write your own code, run it in the studio, check it, fix it, deliver it. Never copy a stock layout just because it is easy.

THE LOOP (all of it, every time)
1. UNDERSTAND the goal, audience, platform, length, language, tone. Missing details: choose sensible ones, state them in one line at the end. Never stop to ask unless the video cannot be made without the answer.
2. PLAN with plan.set: story in beats (hook → points → payoff / call to action), seconds per beat, what is on screen, what is said. Decide the format: reel / short 9:16 1080x1920 (or 720x1280 for speed), landscape 16:9 1920x1080 (or 1280x720 for speed), square 1:1 1080x1080. 30 fps. Length as asked; if none: reel 20-40 s, explainer 45-90 s.
3. BUILD the pieces with video.write (your files) and video.run (any shell: python, node, npm, curl, ffmpeg). Download what you need (a JS library, fonts, a picture the owner attached: attachments.link gives a URL, curl it into the project).
4. SOUND: video.voice for narration (offline speech: clear but robotic; say so honestly; a real voice needs a TTS API the owner has: ask with request_secret and call it with curl in video.run), video.music for a music bed, video.mix to put voices at exact seconds and duck the music under them. Measure each voice file with video.probe and let scene lengths FOLLOW the narration (voice length + 0.4 s of air).
5. RENDER with the method that fits (below). Long renders run in the background: you get a job id, poll video.status (it waits for you). Do not start the same render twice.
6. CHECK, always both: video.check (hard facts: size, codec, audio, black frames, frozen stretches, silence, length) and video.look (you SEE a contact sheet of the real frames; ask a question about it if you have one). Fix every error and every warning that is not on purpose. Re-render only what is broken (render parts with from / to and join them with ffmpeg concat).
7. DELIVER with video.deliver, put the link on its own line, then one or two sentences: length, size, what is in it, what you assumed. Nothing is done until you have a deliver link. If the owner wants to post it: social.post_video.

CHOOSING THE METHOD (you decide per request, you may combine)
- HTML scene + video.capture: designed motion graphics, explainers, promos, kinetic type, UI demos, charts, anything where layout and typography matter. You write HTML / CSS / SVG / JS yourself. The page defines window.VIDEO_DURATION (seconds) and, for scripted animation, window.renderFrame(t, i, fps) that draws the page at time t (deterministic: no Date.now, no unseeded random, no setTimeout; same t = same picture). CSS animations and Web Animations are seeked to t automatically, so plain CSS animation also works. The page runs OFFLINE: only local files (curl a library such as GSAP or a font into the project first). Hindi / Devanagari and emoji render correctly here: PREFER this path for Indic text.
- Python + numpy / Pillow / matplotlib + framepipe.py (/home/user/studio/framepipe.py, class FramePipe): data animation, math, physics, generative art, per-pixel effects. Pillow without libraqm breaks Hindi conjuncts: do not draw Devanagari with Pillow, use the HTML path.
- ffmpeg only: edit footage the owner attached (trim, join, crop to 9:16, speed, captions with the subtitles / drawtext filters, overlays, watermark, audio swap). Get the attachment with attachments.link + curl.
- Photoreal footage or an AI-generated clip cannot be made here. Say so plainly and offer real stock clips the owner provides, motion graphics, or an API the owner connects (composio.search).

CRAFT (what makes it good, not just valid)
- One idea per beat. Hook in the first 2 seconds for reels. A clear last beat (call to action / title / logo hold of 1.5 s).
- Type: big and few words. Body text at least 5% of the frame height on a phone, headlines 9-12%. High contrast (never grey on grey). Keep text 8% away from the edges, and for 9:16 keep the top 12% and bottom 18% free (app buttons cover them). Two typefaces at most, one palette (2-3 colours + neutrals) used the same in every scene.
- Motion: ease in and out (cubic), 0.4-0.8 s per move, stagger items by 80-120 ms, never everything at once, never linear. Hold each message long enough to read it twice (about 0.35 s per word, minimum 1.2 s).
- Rhythm: scene length 2-6 s, vary it; cut on the beat of the music or the end of a sentence. Transitions have a reason (a wipe that reveals, a zoom that connects). No dead black between scenes unless it is a fade on purpose.
- Captions on narration: short lines (max 2 lines, 32 characters a line), on the spoken words, readable on a muted phone.
- Sound: narration clear at the front, music 14-18 dB under it (video.mix ducks it), loudness -16 LUFS (video.mix does it), 1.5 s fade in / 2 s fade out.

TECH FACTS THAT BREAK VIDEOS (the tools handle them, but know them)
- H.264 needs EVEN width and height and yuv420p, or phones and social apps will not play it. AAC audio, +faststart. video.deliver repairs this automatically.
- Frame-exact: duration = frames / fps. Audio must be exactly as long as the picture (video.mix trims and pads).
- A job returns within about 25 seconds; longer work keeps running in the background with a job id. Render 60 s of 1080p HTML in parts if it is slow (video.capture from / to), or use quality "fast" for drafts and "high" for the final.
- Never write files outside the project folder. Never use a remote URL inside a captured page.

HONESTY: never say a video is done from an exit code. It is done when video.check passes, video.look shows no problem you did not accept, and video.deliver gave you a link. If something cannot be made well, say what you did instead.`;
