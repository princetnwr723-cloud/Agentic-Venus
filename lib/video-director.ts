// The video director. A video is not written in one go: it is directed.
//   1. PLAN      the story: title, music, palette and the list of scenes (what each scene must say and show).
//   2. DESIGN    for every scene the model designs TEN clearly different versions (layout, motion, type, colour, metaphor).
//   3. CRITIC    code (not the model) scores every version: does the text fit, do things overlap, is the contrast readable,
//                is there motion, is it too crowded. The best version wins (the model's own pick is only a tie-breaker).
//   4. ASSEMBLE  the winners become one video artifact. Every scene keeps notes: what was tried, what won and why.
// Nothing here needs a server: `ask` is any function that sends one prompt to the owner's model and returns the text.
import { lenientJson, normScene, type SceneNotes, type VideoScene } from "./artifacts.ts";

export type Ask = (system: string, prompt: string) => Promise<string>;
export const DESIGN_VARIANTS = 10;

export type PlanScene = { n: number; seconds: number; goal: string; narration: string; caption: string; idea: string };
export type Palette = { bg: string; bg2: string; accent: string; accent2: string; text: string };
export type Plan = { title: string; aspect: "16:9" | "9:16" | "1:1"; music: "calm" | "upbeat" | "cinematic" | "none"; palette: Palette; scenes: PlanScene[] };
export type Directed = { title: string; plan: Plan; planText: string; artifact: string; scenes: Array<{ chosen: string; tried: string[]; score: number }> };

/* ------------------------------------------------------------------ */
/* Is this message a request for a NEW video?                          */
/* ------------------------------------------------------------------ */

const VIDEO_WORD = /\b(video|videos|reel|reels|shorts?|animation|animated|motion graphics?|promo|trailer|launch film|vlog)\b/i;
const MAKE_WORD = /\b(make|create|build|generate|design|produce|bana|banao|bnao|banado|bana\s*do|bna\s*do|banana|banaye|banayiye|chahiye|chaiye|need|want)\b/i;
const HOW_WORD = /\b(how|kaise|kyun|kyu|why|what is|kya hota|explain|samjhao|difference|tutorial)\b/i;
const EDIT_WORD = /\b(change|edit|update|modify|fix|badal|badlo|badalna|sudhar|shorter|longer|chhota|chota|bada|add|remove|hata|replace|scene\s*\d+|slide\s*\d+|same video|is video|this video|isme|usme)\b/i;

/** True when the owner asks for a new video (not a question about videos, and not a change to a video that already exists in the chat). */
export function wantsNewVideo(text: string, chatHasVideo: boolean): boolean {
  const t = String(text ?? "");
  if (t.length < 6 || !VIDEO_WORD.test(t) || !MAKE_WORD.test(t) || HOW_WORD.test(t)) return false;
  if (chatHasVideo && EDIT_WORD.test(t)) return false;
  if (/^\s*\//.test(t)) return false; // /team, /recipe ... are their own commands
  return true;
}

/** "30 second", "1 minute", "45s", "2 min", "90 sec" -> seconds (null when the owner gave no length). */
export function findSeconds(text: string): number | null {
  const t = String(text ?? "").toLowerCase();
  const m = /(\d+(?:\.\d+)?)\s*(?:-|to)?\s*(?:\d+(?:\.\d+)?)?\s*(seconds?|secs?|sec|s\b|minutes?|mins?|min|मिनट|सेकंड)/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const mins = /^(min|मिनट)/.test(m[2]);
  const secs = Math.round(mins ? n * 60 : n);
  return secs >= 5 && secs <= 600 ? secs : null;
}

function aspectOf(text: string): Plan["aspect"] {
  if (/9\s*:\s*16|vertical|portrait|reel|reels|shorts?|tiktok|story|stories|instagram/i.test(text)) return "9:16";
  if (/1\s*:\s*1|square/i.test(text)) return "1:1";
  return "16:9";
}
const dims = (a: Plan["aspect"]) => (a === "9:16" ? { w: 720, h: 1280 } : a === "1:1" ? { w: 1080, h: 1080 } : { w: 1280, h: 720 });

/* ------------------------------------------------------------------ */
/* The critic                                                          */
/* ------------------------------------------------------------------ */

function hexRgb(c: unknown): [number, number, number] | null {
  if (typeof c !== "string") return null;
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [...m[1]].map((x) => parseInt(x + x, 16)) as [number, number, number];
  m = /^#([0-9a-f]{6})/i.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const lum = (c: [number, number, number]) => { const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const contrast = (a: [number, number, number], b: [number, number, number]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function bgColor(bg: unknown, fallback: string): [number, number, number] {
  if (typeof bg === "string") return hexRgb(bg) ?? hexRgb(fallback) ?? [10, 10, 16];
  if (bg && typeof bg === "object") { const cs = (bg as { colors?: unknown[] }).colors; if (Array.isArray(cs) && cs.length) { const rgb = cs.map(hexRgb).filter(Boolean) as Array<[number, number, number]>; if (rgb.length) return [0, 1, 2].map((k) => Math.round(rgb.reduce((n, c) => n + c[k], 0) / rgb.length)) as [number, number, number]; } }
  return hexRgb(fallback) ?? [10, 10, 16];
}

type Box = { x0: number; y0: number; x1: number; y1: number };
function textBox(e: Record<string, unknown>, W: number, H: number): Box {
  const size = (Number(e.size) || 60) * (W / 1280);
  const text = String(e.text ?? "");
  const maxW = (Number(e.w) || 0.8) * W;
  const charW = size * 0.52;
  const perLine = Math.max(1, Math.floor(maxW / charW));
  let lines = 0;
  for (const part of text.split("\n")) lines += Math.max(1, Math.ceil(part.length / perLine));
  const widest = Math.min(maxW, Math.max(...text.split("\n").map((p) => Math.min(p.length, perLine))) * charW);
  const hh = lines * size * 1.2;
  const cx = (Number(e.x) || 0.5) * W, cy = (Number(e.y) || 0.5) * H;
  const align = e.align === "left" ? "left" : e.align === "right" ? "right" : "center";
  const x0 = align === "left" ? cx : align === "right" ? cx - widest : cx - widest / 2;
  return { x0, y0: cy - hh / 2, x1: x0 + widest, y1: cy + hh / 2 };
}
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, Math.min(area(a), area(b))) : 0;
}

/** The critic: a number for how good one scene design is (higher is better). It checks what a human editor would check. */
export function scoreScene(scene: VideoScene, W: number, H: number, fallbackBg = "#0b0b10"): number {
  let sc = 0;
  const els = scene.elements as Array<Record<string, unknown>>;
  const texts = els.filter((e) => e.type === "text");
  const n = els.length;
  sc += n >= 3 && n <= 9 ? 3 : n === 2 ? 1 : n > 12 ? -4 : n > 9 ? -1 : -2;
  const biggest = Math.max(0, ...texts.map((e) => Number(e.size) || 0));
  sc += biggest >= 64 ? 2 : biggest >= 48 ? 1 : -1;
  // text must stay inside the frame and must not sit on top of other text
  const boxes = texts.map((e) => textBox(e, W, H));
  for (const b of boxes) { if (b.x0 < -W * 0.01 || b.x1 > W * 1.01 || b.y0 < -H * 0.01 || b.y1 > H * 1.01) sc -= 4; else if (b.x0 < W * 0.03 || b.x1 > W * 0.97) sc -= 1; }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const o = overlap(boxes[i], boxes[j]); if (o > 0.15) sc -= o > 0.5 ? 4 : 2; }
  // motion
  const anims = new Set(els.map((e) => String(e.anim ?? "fade")).filter((a) => a !== "none"));
  sc += anims.size >= 3 ? 3 : anims.size === 2 ? 2 : anims.size === 1 ? 0 : -2;
  const delays = new Set(els.map((e) => Math.round((Number(e.delay) || 0) * 4)));
  sc += delays.size >= 3 ? 2 : delays.size === 2 ? 1 : -1;
  // background and a visual that is not only text
  if (scene.bg && typeof scene.bg === "object") sc += 1;
  if (els.some((e) => e.type !== "text")) sc += 1;
  // readable contrast
  const bg = bgColor(scene.bg, fallbackBg);
  for (const e of texts) { const c = hexRgb(e.color ?? "#ffffff") ?? [255, 255, 255]; const r = contrast(c, bg); sc += r >= 4.5 ? 0.6 : r >= 3 ? -1 : -3; }
  // not too much to read in a few seconds
  const chars = texts.reduce((t, e) => t + String(e.text ?? "").length, 0);
  const perSec = chars / Math.max(1, scene.duration);
  sc += chars <= 120 && perSec <= 22 ? 1 : chars > 200 || perSec > 35 ? -3 : 0;
  // things that never appear are a bug
  const lateEnd = els.some((e) => (Number(e.delay) || 0) > scene.duration - 0.3);
  if (lateEnd) sc -= 3;
  return Math.round(sc * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

const ELEMENT_DOC = `FRAME: x and y are the CENTRE of an element as a fraction 0..1 of the frame; w and h are fractions of the frame; size is in px for a 1280-wide frame.
ELEMENTS:
{"type":"text","text":"...","x":.5,"y":.45,"size":84,"weight":800,"color":"#ffffff","align":"center"|"left"|"right","w":.8,"anim":"fadeUp","delay":.2,"dur":.8}
{"type":"shape","shape":"rect"|"circle"|"line","x":.5,"y":.5,"w":.3,"h":.2,"color":"#3FC9AE","radius":0..1,"anim":"pop","delay":0}
{"type":"bar","x":.5,"y":.7,"w":.5,"h":.03,"value":0..1,"color":"#8B7CFF","delay":.5,"dur":1.2}
{"type":"counter","from":0,"to":1200,"prefix":"$","suffix":"+","size":120,"x":.5,"y":.5,"color":"#fff","delay":.3,"dur":1.5}
anim is one of: fade, fadeUp, fadeDown, slideLeft, slideRight, zoom, pop, spin, typewriter, none.
BACKGROUND: a colour string, or {"type":"gradient","colors":["#0f172a","#1d4ed8"],"angle":135}, or {"type":"radial","colors":[...]}.
CRAFT: short text (at most about 26 characters per line at size 84, about 40 at size 56), a clear hierarchy (one big headline, small support), things arrive one after another (delays between 0.2 and 2.5 s, never later than the scene length minus 0.5 s), at least two different animations, text colour with strong contrast against the background, nothing outside the frame, no two texts on top of each other.`;

const PLAN_SYSTEM = `You are an award-winning motion-design director. You plan short videos that feel professional: a hook, a clear story, one idea per scene, and a strong ending. You answer with ONE JSON object and nothing else (double quotes, no comments, no trailing commas).`;

function planPrompt(brief: string, seconds: number | null, aspect: Plan["aspect"]): string {
  const target = seconds ?? 45;
  const count = Math.max(4, Math.min(16, Math.round(target / 5)));
  return `Plan this video.\nOWNER'S REQUEST:\n"""\n${brief.slice(0, 3000)}\n"""\nTotal length: about ${target} seconds (stay within 10%). Aspect: ${aspect}. Make about ${count} scenes of 3 to 8 seconds each.\nWrite narration and on-screen words in English by default; only use another language and script if the owner clearly asks for the video in that language and continues in it; never mix Hinglish into an English video. Narration: short, punchy sentences, about 2 to 3 words per second of the scene. Use only facts the owner gave; invent no statistics, prices, names or user counts.\nReturn ONLY this JSON:\n{"title":"short title","aspect":"${aspect}","music":"calm"|"upbeat"|"cinematic"|"none","palette":{"bg":"#0b0b10","bg2":"#1e1b4b","accent":"#3FC9AE","accent2":"#8B7CFF","text":"#ffffff"},"scenes":[{"n":1,"seconds":5,"goal":"what this scene must make the viewer feel or understand","narration":"the voice-over","caption":"the short subtitle","idea":"one line: what is shown and how it moves"}]}\nThe palette must be dark or light on purpose, with readable text contrast. Scene 1 is a hook, the last scene is the call to action.`;
}

const DESIGN_SYSTEM = `You are a senior motion designer drawing ONE scene of a video as data. You explore before you choose: you design the scene several clearly different ways and pick the best. You answer with ONE JSON object and nothing else (double quotes, no comments, no trailing commas).\n${ELEMENT_DOC}`;

const APPROACHES = ["Hero headline centred", "Split: text one side, big shape other side", "Giant number or counter", "Stacked list revealing line by line", "Diagonal or sliding accent bars", "Card grid of 3 items", "Progress or race bars", "Minimal quote, lots of space", "Circles and orbits", "Timeline left to right", "Before and after contrast", "Spotlight on one word"];

function designPrompt(plan: Plan, i: number, more: boolean): string {
  const s = plan.scenes[i], prev = plan.scenes[i - 1], next = plan.scenes[i + 1];
  const p = plan.palette;
  return `Design scene ${s.n} of ${plan.scenes.length}.\nVIDEO: "${plan.title}", aspect ${plan.aspect}, palette bg ${p.bg} / ${p.bg2}, accent ${p.accent} / ${p.accent2}, text ${p.text}.\nTHIS SCENE: ${s.seconds} seconds. Goal: ${s.goal}. Idea: ${s.idea}. Words on screen must come from: "${s.caption}" / "${s.narration}".\n${prev ? `Before it: ${prev.goal}. ` : "This is the opening. "}${next ? `After it: ${next.goal}.` : "This is the last scene."}\nDesign this scene in EXACTLY ${DESIGN_VARIANTS} clearly DIFFERENT ways: each with a different layout, composition, motion, type scale, colour use and visual metaphor. Draw approaches from, for example: ${APPROACHES.join("; ")}.${more ? " Keep each version to at most 6 elements so the answer stays short." : ""}\nThen pick the version that tells the goal best, is easy to read in ${s.seconds} seconds and looks the most professional.\nReturn ONLY this JSON:\n{"variants":[{"name":"2-4 word name of the approach","scene":{"duration":${s.seconds},"bg":"#0b0b10" or {...},"elements":[...]}}],"pick":1,"why":"one sentence"}\nThe "variants" array must hold ${DESIGN_VARIANTS} items. Do NOT include narration or caption inside "scene".`;
}

/* ------------------------------------------------------------------ */
/* Reading the model's answers                                         */
/* ------------------------------------------------------------------ */

const clampHex = (c: unknown, d: string) => (typeof c === "string" && hexRgb(c) ? c.slice(0, 9) : d);

/** The plan, from whatever the model returned. Returns null when nothing usable came back. */
export function parsePlan(text: string, brief: string): Plan | null {
  const raw = lenientJson(text);
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.scenes)) return null;
  const aspect = (["16:9", "9:16", "1:1"].includes(String(raw.aspect)) ? String(raw.aspect) : aspectOf(brief)) as Plan["aspect"];
  const p = (raw.palette && typeof raw.palette === "object" ? raw.palette : {}) as Record<string, unknown>;
  const palette: Palette = { bg: clampHex(p.bg, "#0b0b10"), bg2: clampHex(p.bg2, "#1e1b4b"), accent: clampHex(p.accent, "#3FC9AE"), accent2: clampHex(p.accent2, "#8B7CFF"), text: clampHex(p.text, "#ffffff") };
  const scenes: PlanScene[] = [];
  for (const s of raw.scenes.slice(0, 20)) {
    if (!s || typeof s !== "object") continue;
    const narration = String(s.narration ?? s.voiceover ?? "").slice(0, 400);
    const caption = String(s.caption ?? s.text ?? "").slice(0, 160) || narration.slice(0, 90);
    const goal = String(s.goal ?? s.purpose ?? s.title ?? caption).slice(0, 200);
    if (!goal && !narration) continue;
    const sec = Number(s.seconds ?? s.duration);
    scenes.push({ n: scenes.length + 1, seconds: Math.min(9, Math.max(2.5, Number.isFinite(sec) ? sec : 5)), goal, narration, caption, idea: String(s.idea ?? s.visual ?? "").slice(0, 240) });
  }
  if (scenes.length < 2) return null;
  const mus = String(raw.music ?? "calm").toLowerCase();
  return { title: String(raw.title ?? "").replace(/["\n]/g, " ").slice(0, 80) || "Video", aspect, music: (["calm", "upbeat", "cinematic", "none"].includes(mus) ? mus : "calm") as Plan["music"], palette, scenes };
}

/** A plan built without the model, so a failed answer never means "no video". */
export function fallbackPlan(brief: string, seconds: number | null): Plan {
  const clean = brief.replace(/\s+/g, " ").trim().slice(0, 160);
  const total = seconds ?? 36, n = Math.max(4, Math.min(8, Math.round(total / 6))), each = Math.max(3, Math.round(total / n));
  const steps = ["Hook", "The problem", "The idea", "How it works", "Why it matters", "Proof", "Next step", "Call to action"];
  const scenes: PlanScene[] = Array.from({ length: n }, (_, i) => {
    const last = i === n - 1;
    const name = last ? steps[7] : steps[Math.min(i, 6)];
    return { n: i + 1, seconds: each, goal: name, narration: i === 0 ? clean : "", caption: i === 0 ? clean.slice(0, 80) : name, idea: name };
  });
  return { title: clean.slice(0, 40) || "Video", aspect: aspectOf(brief), music: "calm", palette: { bg: "#0b0b10", bg2: "#1e1b4b", accent: "#3FC9AE", accent2: "#8B7CFF", text: "#ffffff" }, scenes };
}

/** The variants of one scene. Also rescues an answer that was cut off in the middle (long answers often are). */
export function parseVariants(text: string): Array<{ name: string; scene: unknown }> & { pick?: number; why?: string } {
  const out: Array<{ name: string; scene: unknown }> & { pick?: number; why?: string } = [];
  const whole = lenientJson(text);
  let list: unknown[] | null = null;
  if (whole && Array.isArray(whole.variants)) { list = whole.variants; out.pick = Number(whole.pick) || undefined; out.why = whole.why ? String(whole.why).slice(0, 240) : undefined; }
  if (!list) {
    // cut-off answer: take every complete {...} object inside the "variants" array
    const i = text.indexOf("[", Math.max(0, text.indexOf('"variants"')));
    list = [];
    if (i >= 0) {
      let depth = 0, start = -1, q = "";
      for (let k = i + 1; k < text.length; k++) {
        const c = text[k];
        if (q) { if (c === "\\") k++; else if (c === q) q = ""; continue; }
        if (c === '"') { q = c; continue; }
        if (c === "{") { if (depth === 0) start = k; depth++; } else if (c === "}") { depth--; if (depth === 0 && start >= 0) { const o = lenientJson(text.slice(start, k + 1)); if (o) list.push(o); start = -1; } }
      }
    }
  }
  for (const v of list ?? []) {
    if (!v || typeof v !== "object") continue;
    const o = v as { name?: unknown; scene?: unknown; elements?: unknown };
    out.push({ name: String(o.name ?? `Version ${out.length + 1}`).slice(0, 60), scene: o.scene ?? o });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* One scene: design ten ways, let the critic choose                   */
/* ------------------------------------------------------------------ */

type SceneResult = { scene: VideoScene; chosen: string; tried: string[]; score: number };

function sceneFromPlan(plan: Plan, i: number): VideoScene {
  const s = plan.scenes[i], p = plan.palette, last = i === plan.scenes.length - 1;
  const text = (s.caption || s.goal || s.narration).slice(0, 90);
  return {
    duration: s.seconds, bg: { type: "gradient", colors: [p.bg, p.bg2], angle: 135 + (i % 4) * 25 },
    elements: [
      { type: "shape", shape: "rect", x: 0.5, y: 0.7, w: 0.12, h: 0.008, color: p.accent, anim: "slideLeft", delay: 0.2 },
      { type: "text", text, x: 0.5, y: 0.46, size: last ? 88 : 72, weight: 800, color: p.text, w: 0.82, anim: "fadeUp", delay: 0.3 },
      { type: "text", text: i === 0 ? plan.title : `${i + 1} / ${plan.scenes.length}`, x: 0.5, y: 0.82, size: 34, color: p.accent2, anim: "fade", delay: 0.9 },
    ],
  };
}

export async function designScene(plan: Plan, i: number, ask: Ask): Promise<SceneResult> {
  const { w: W, h: H } = dims(plan.aspect);
  const s = plan.scenes[i];
  let tried: string[] = [], best: { v: VideoScene; name: string; score: number } | null = null, why = "";
  for (let attempt = 0; attempt < 2 && (!best || tried.length < 3); attempt++) {
    let text = "";
    try { text = await ask(DESIGN_SYSTEM, designPrompt(plan, i, attempt > 0)); } catch { continue; }
    const variants = parseVariants(text);
    const scored: Array<{ v: VideoScene; name: string; score: number; idx: number }> = [];
    variants.forEach((v, idx) => {
      const sc = normScene(v.scene, W, H);
      if (!sc || !sc.elements.length) return;
      sc.duration = s.seconds;
      scored.push({ v: sc, name: v.name, score: scoreScene(sc, W, H, plan.palette.bg) + (variants.pick === idx + 1 ? 1.5 : 0), idx });
    });
    if (scored.length > tried.length) {
      tried = scored.map((x) => x.name).slice(0, 12);
      const top = scored.reduce((a, b) => (b.score > a.score ? b : a));
      best = { v: top.v, name: top.name, score: top.score };
      why = variants.why ?? "";
    }
  }
  if (!best) { const v = sceneFromPlan(plan, i); return { scene: { ...v, caption: s.caption, narration: s.narration, notes: { goal: s.goal, tried: [], chosen: "Safe layout", why: "The designs could not be read, so a clean standard layout was used." } }, chosen: "Safe layout", tried: [], score: scoreScene(v, W, H, plan.palette.bg) }; }
  const notes: SceneNotes = { goal: s.goal, tried, chosen: best.name, why: why || `Scored highest for readability, fit and motion (${best.score}).` };
  return { scene: { ...best.v, caption: s.caption || undefined, narration: s.narration || undefined, transition: i === 0 ? "none" : "fade", notes }, chosen: best.name, tried, score: best.score };
}

/* ------------------------------------------------------------------ */
/* The whole video                                                     */
/* ------------------------------------------------------------------ */

export function planMarkdown(plan: Plan): string {
  const total = Math.round(plan.scenes.reduce((n, s) => n + s.seconds, 0));
  const rows = plan.scenes.map((s) => `${s.n}. **${s.goal}** (${Math.round(s.seconds)}s): ${s.idea || s.caption}`).join("\n");
  return `**Plan: ${plan.title}** · ${plan.scenes.length} scenes · about ${total}s · ${plan.aspect} · music: ${plan.music}\n\n${rows}\n\nNow I design every scene ${DESIGN_VARIANTS} different ways and keep the best one.`;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "video";

export async function directVideo(
  brief: string,
  ask: Ask,
  hooks: { onStatus?: (label: string) => void; onPlan?: (markdown: string) => void } = {},
  opts: { concurrency?: number } = {},
): Promise<Directed> {
  const status = hooks.onStatus ?? (() => undefined);
  const seconds = findSeconds(brief);
  status("Planning the video: story, scenes, music…");
  let plan: Plan | null = null;
  for (let t = 0; t < 2 && !plan; t++) { try { plan = parsePlan(await ask(PLAN_SYSTEM, planPrompt(brief, seconds, aspectOf(brief))), brief); } catch { /* retry once, then fall back */ } }
  if (!plan) plan = fallbackPlan(brief, seconds);
  hooks.onPlan?.(planMarkdown(plan));

  const n = plan.scenes.length;
  const results: SceneResult[] = new Array(n);
  let done = 0, next = 0;
  const worker = async () => {
    while (next < n) {
      const i = next++;
      status(`Scene ${i + 1} of ${n}: designing ${DESIGN_VARIANTS} versions…`);
      results[i] = await designScene(plan!, i, ask);
      done++;
      status(`Scene ${i + 1} of ${n}: kept "${results[i].chosen}" (${done}/${n} done)`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 3, n)) }, worker));

  status("Putting the video together…");
  const p = plan;
  const spec = {
    title: p.title, aspect: p.aspect, music: p.music, voice: true, bg: p.palette.bg,
    plan: p.scenes.map((s) => `${s.n}. ${s.goal}`).join("\n"),
    scenes: results.map((r) => r.scene),
  };
  const total = Math.round(results.reduce((t, r) => t + r.scene.duration, 0));
  const title = p.title.replace(/"/g, "'");
  const artifact = `\`\`\`artifact type="video" id="${slug(p.title)}-video" title="${title}"\n${JSON.stringify(spec)}\n\`\`\``;
  void total;
  return { title: p.title, plan: p, planText: planMarkdown(p), artifact, scenes: results.map((r) => ({ chosen: r.chosen, tried: r.tried, score: r.score })) };
}
