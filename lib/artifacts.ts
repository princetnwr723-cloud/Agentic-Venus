// Artifacts: everything the agent builds for the owner (web pages, apps, games, slide decks, videos, code projects, diagrams, documents)
// is written by the agent INSIDE ITS REPLY as one fenced block, exactly like Claude's artifacts:
//
//   ```artifact type="html" id="snake" title="Snake game"
//   <!doctype html> ... </html>
//   ```
//
// The chat finds the block, draws a card, and runs the content in a sandboxed iframe (no same-origin, strict CSP).
// Nothing is stored on the server until the owner presses Publish. This file is pure (no React, no server code).

import { bundleProject, pickEntry, projectPages, resolvePagePath, normPath, URL_BABEL_STANDALONE, type PFile } from "./artifact-bundle.ts";
import { completeViteProject } from "./artifact-template.ts";
import { planRun, type RunPlan } from "./artifact-run.ts";

export type ArtifactKind = "html" | "react" | "svg" | "mermaid" | "markdown" | "deck" | "video" | "code";
export const ARTIFACT_KINDS: ArtifactKind[] = ["html", "react", "svg", "mermaid", "markdown", "deck", "video", "code"];

export type ArtifactFile = { path: string; content: string };
export type Artifact = {
  id: string;
  kind: ArtifactKind;
  title: string;
  content: string;
  /** code projects: the files (content keeps the raw text) */
  files?: ArtifactFile[];
  /** code projects: language of a single file */
  lang?: string;
  /** names of the env keys the page reads from window.ENV (declared by the agent and found in the code); the owner types the values in Preview > Env */
  env?: string[];
};

/* ------------------------------------------------------------------ */
/* Env keys                                                            */
/* ------------------------------------------------------------------ */

export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{1,59}$/;
export type EnvValues = Record<string, string>;
/** Normalises a typed name: `openweather key` -> OPENWEATHER_KEY. Returns "" when it cannot be a valid name. */
export function cleanEnvName(n: string): string {
  const t = String(n ?? "").trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return ENV_NAME_RE.test(t) ? t : "";
}
/** The env names a page needs: the ones the agent declared in `env="A,B"` plus every window.ENV.NAME / ENV["NAME"] the code reads. */
export function envNames(content: string, declared: string[] = []): string[] {
  const out: string[] = [];
  const add = (n: string) => { const c = cleanEnvName(n); if (c && !out.includes(c)) out.push(c); };
  declared.forEach(add);
  for (const m of String(content ?? "").matchAll(/\b(?:window\.)?ENV\s*(?:\.\s*([A-Z][A-Z0-9_]{1,59})\b|\[\s*["']([A-Z][A-Z0-9_]{1,59})["']\s*\])/g)) add(m[1] ?? m[2]);
  return out.slice(0, 24);
}
export const parseEnvAttr = (v: string | undefined): string[] => String(v ?? "").split(/[\s,;]+/).filter(Boolean);

export const MAX_ARTIFACT_CHARS = 600_000;

const KIND_ALIASES: Record<string, ArtifactKind> = {
  html: "html", web: "html", website: "html", page: "html", app: "html", game: "html", "text/html": "html", "application/vnd.ant.html": "html",
  react: "react", jsx: "react", tsx: "react", component: "react", "application/vnd.ant.react": "react",
  svg: "svg", "image/svg+xml": "svg",
  mermaid: "mermaid", diagram: "mermaid", flowchart: "mermaid", "application/vnd.ant.mermaid": "mermaid",
  markdown: "markdown", md: "markdown", doc: "markdown", document: "markdown", "text/markdown": "markdown", "application/vnd.ant.markdown": "markdown",
  deck: "deck", slides: "deck", presentation: "deck", ppt: "deck", pptx: "deck",
  video: "video", reel: "video", animation: "video", movie: "video",
  code: "code", project: "code", script: "code", "application/vnd.ant.code": "code",
};

/** `type="html" id="x" title="Hello"` (double or single quotes, or bare words) -> a plain object. */
export function parseInfo(info: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(info))) out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? "").trim();
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

/** Is this fence line the start of an artifact block? Returns the number of backticks and the attributes. */
export function artifactFenceStart(line: string): { ticks: number; info: string } | null {
  const m = /^\s*(`{3,})\s*artifact\b(.*)$/i.exec(line);
  return m ? { ticks: m[1].length, info: m[2] ?? "" } : null;
}
/** Does this line close an artifact fence opened with `ticks` backticks? (a longer fence lets the content hold ``` lines) */
export const artifactFenceEnd = (line: string, ticks: number) => {
  const m = /^\s*(`{3,})\s*$/.exec(line);
  return Boolean(m && m[1].length >= ticks);
};

/** Parses `<file path="a.js">...</file>` blocks (code projects). */
export function parseFiles(content: string): ArtifactFile[] {
  const out: ArtifactFile[] = [];
  const re = /<file\s+path=(?:"([^"]+)"|'([^']+)')\s*>\n?([\s\S]*?)\n?<\/file>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    const path = cleanPath(m[1] ?? m[2]);
    if (path) out.push({ path, content: m[3] });
  }
  return out.slice(0, 60);
}
export function cleanPath(p: string): string {
  const s = String(p ?? "").replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/{2,}/g, "/").trim();
  if (!s || s.split("/").some((x) => x === ".." || x === "") || s.length > 160) return "";
  return s;
}

const LANG_EXT: Record<string, string> = { javascript: "js", js: "js", typescript: "ts", ts: "ts", python: "py", py: "py", html: "html", css: "css", json: "json", bash: "sh", sh: "sh", java: "java", go: "go", rust: "rs", c: "c", cpp: "cpp", sql: "sql", ruby: "rb", php: "php" };
export const extOf = (path: string) => (/\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? "").toLowerCase();

/** Turns a parsed fence (attributes + body) into an Artifact. Never throws. */
export function makeArtifact(attrs: Record<string, string>, body: string): Artifact {
  const rawType = (attrs.type || attrs.kind || attrs.mime || "").toLowerCase().trim();
  let kind: ArtifactKind = KIND_ALIASES[rawType] ?? guessKind(body);
  let content = body.replace(/^\n+/, "").replace(/\s+$/, "");
  // models sometimes wrap the content in a second fence: ```html ... ```
  const wrapped = /^```[\w+-]*\n([\s\S]*?)\n```$/.exec(content);
  if (wrapped) content = wrapped[1];
  if (content.length > MAX_ARTIFACT_CHARS) content = content.slice(0, MAX_ARTIFACT_CHARS);
  const title = (attrs.title || attrs.name || "").trim().slice(0, 100) || defaultTitle(kind, content);
  const id = slug(attrs.id || "") || slug(title) || "artifact";
  const a: Artifact = { id, kind, title, content };
  if (kind === "html" || kind === "react") { const env = envNames(content, parseEnvAttr(attrs.env)); if (env.length) a.env = env; }
  if (kind === "code") {
    const files = parseFiles(content);
    if (files.length) a.files = completeViteProject(files, title); // Vite + React + TS + Tailwind: the platform adds package.json, index.html, main.tsx ...
    else {
      const lang = (attrs.language || attrs.lang || "").toLowerCase();
      const ext = LANG_EXT[lang] ?? (lang || "txt");
      const name = cleanPath(attrs.file || attrs.filename || "") || `main.${ext}`;
      a.files = [{ path: name, content }];
      a.lang = lang || extOf(name);
    }
  }
  if (kind === "html" && /^\s*(import\s|export\s+default|function\s+App\b|const\s+App\b)/m.test(content.slice(0, 600)) && !/<html|<body|<!doctype/i.test(content.slice(0, 400))) kind = a.kind = "react";
  return a;
}

function guessKind(body: string): ArtifactKind {
  const t = body.trimStart().slice(0, 300).toLowerCase();
  if (t.startsWith("<svg")) return "svg";
  if (t.startsWith("<!doctype") || t.startsWith("<html")) return "html";
  if (/^(graph|flowchart|sequencediagram|classdiagram|statediagram|erdiagram|gantt|pie|mindmap|journey)\b/.test(t)) return "mermaid";
  if (t.startsWith("{") && /"scenes"/.test(body.slice(0, 2000))) return "code"; // videos are not made as artifacts any more: show the JSON as code, never a player
  if (t.startsWith("<file")) return "code";
  return "html";
}
function defaultTitle(kind: ArtifactKind, content: string): string {
  const t = /<title>([^<]{1,80})<\/title>/i.exec(content)?.[1] ?? /^#\s+(.{1,80})$/m.exec(content)?.[1] ?? "";
  return t.trim() || { html: "Web page", react: "React app", svg: "Image", mermaid: "Diagram", markdown: "Document", deck: "Presentation", video: "Video", code: "Code" }[kind];
}

export const KIND_LABEL: Record<ArtifactKind, string> = { html: "Web page", react: "React app", svg: "SVG image", mermaid: "Diagram", markdown: "Document", deck: "Presentation", video: "Video", code: "Code" };
export const KIND_EXT: Record<ArtifactKind, string> = { html: "html", react: "html", svg: "svg", mermaid: "mmd", markdown: "md", deck: "html", video: "json", code: "txt" };

/* ------------------------------------------------------------------ */
/* Video spec                                                          */
/* ------------------------------------------------------------------ */

export type VideoEl = Record<string, unknown>;
export type SceneNotes = { goal?: string; tried?: string[]; chosen?: string; why?: string };
export type VideoScene = { duration: number; bg?: unknown; elements: VideoEl[]; caption?: string; narration?: string; transition?: string; notes?: SceneNotes };
export type VideoSpec = { width: number; height: number; fps: number; bg: string; music: string; voice: boolean; title: string; scenes: VideoScene[]; plan?: string };

const num = (v: unknown, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

const asNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") { const m = /^\s*(-?\d+(?:\.\d+)?)\s*(%|s|px)?\s*$/.exec(v); if (m) return m[2] === "%" ? Number(m[1]) / 100 : Number(m[1]); }
  return null;
};
/** Reads JSON the way a forgiving person would: code fences, comments, smart quotes, single quotes and trailing commas are all fine. */
export function lenientJson(text: string): any | null {
  let t = String(text ?? "").trim().replace(/^```[\w-]*\s*/i, "").replace(/```\s*$/, "").trim();
  const i = t.indexOf("{"), j = t.lastIndexOf("}");
  if (i < 0 || j <= i) return null;
  t = t.slice(i, j + 1).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'");
  const stripComments = (x: string) => {
    let out = "", q = "";
    for (let k = 0; k < x.length; k++) {
      const c = x[k], n = x[k + 1];
      if (q) { out += c; if (c === "\\") { out += n ?? ""; k++; } else if (c === q) q = ""; continue; }
      if (c === '"' || c === "'") { q = c; out += c; continue; }
      if (c === "/" && n === "/") { while (k < x.length && x[k] !== "\n") k++; out += "\n"; continue; }
      if (c === "/" && n === "*") { k += 2; while (k < x.length && !(x[k] === "*" && x[k + 1] === "/")) k++; k++; continue; }
      out += c;
    }
    return out;
  };
  const noTrail = (x: string) => x.replace(/,\s*([}\]])/g, "$1");
  const tries = [
    (x: string) => x,
    (x: string) => noTrail(x),
    (x: string) => noTrail(stripComments(x)),
    (x: string) => noTrail(stripComments(x)).replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'([^'\\\n]*)'/g, '"$1"'),
  ];
  for (const f of tries) { try { return JSON.parse(f(t)); } catch { /* next */ } }
  return null;
}

const EL_TYPE: Record<string, string> = { text: "text", title: "text", heading: "text", headline: "text", subtitle: "text", subheading: "text", label: "text", caption: "text", paragraph: "text", body: "text", quote: "text", shape: "shape", rect: "shape", rectangle: "shape", box: "shape", square: "shape", circle: "shape", ellipse: "shape", dot: "shape", line: "shape", bar: "bar", progress: "bar", counter: "counter", number: "counter", stat: "counter", image: "image", photo: "image", img: "image", picture: "image" };
const ANIMS = ["fade", "fadeUp", "fadeDown", "slideLeft", "slideRight", "zoom", "pop", "spin", "typewriter", "none"];
const ANIM_ALIAS: Record<string, string> = { "fade-in": "fade", fadein: "fade", "fade-up": "fadeUp", slideup: "fadeUp", "slide-up": "fadeUp", slidedown: "fadeDown", "slide-down": "fadeDown", "slide-left": "slideLeft", "slide-right": "slideRight", "zoom-in": "zoom", scale: "zoom", bounce: "pop", type: "typewriter", typing: "typewriter", rotate: "spin" };

function normEl(e: any, W: number, H: number): VideoEl | null {
  if (!e || typeof e !== "object") return null;
  const rawType = String(e.type ?? e.kind ?? (e.text != null || e.content != null ? "text" : e.src != null ? "image" : e.shape != null ? "shape" : e.to != null ? "counter" : "text")).toLowerCase();
  let type = EL_TYPE[rawType] ?? "text";
  const o: VideoEl = { type };
  const frac = (v: unknown, size: number, d: number) => { const n = asNum(v); if (n === null) return d; return n > 1.5 ? Math.min(1, Math.max(0, n / size)) : Math.min(1, Math.max(0, n)); };
  o.x = frac(e.x ?? e.left, W, 0.5); o.y = frac(e.y ?? e.top, H, 0.5);
  if (e.w != null || e.width != null) o.w = frac(e.w ?? e.width, W, 0.3);
  if (e.h != null || e.height != null) o.h = frac(e.h ?? e.height, H, 0.2);
  const color = e.color ?? e.fill ?? e.fontColor ?? e.background; if (typeof color === "string") o.color = color.slice(0, 40);
  const anim = String(e.anim ?? e.animation ?? e.animate ?? "fade").toLowerCase();
  const fixed = ANIMS.find((x) => x.toLowerCase() === anim) ?? ANIM_ALIAS[anim] ?? "fade"; o.anim = fixed;
  const d = asNum(e.delay ?? e.start); if (d !== null) o.delay = Math.min(30, Math.max(0, d));
  const du = asNum(e.dur ?? e.duration); if (du !== null) o.dur = Math.min(10, Math.max(0.1, du));
  if (type === "text") {
    const t = e.text ?? e.content ?? e.value ?? e.title ?? e.label ?? "";
    o.text = Array.isArray(t) ? t.join(" ") : String(t).slice(0, 400);
    const sz = asNum(e.size ?? e.fontSize); o.size = sz !== null ? Math.min(220, Math.max(14, sz)) : ({ title: 84, heading: 84, headline: 84, subtitle: 44, subheading: 44, caption: 34, label: 34 } as Record<string, number>)[rawType] ?? 60;
    const wt = asNum(e.weight ?? e.fontWeight); if (wt !== null) o.weight = wt; else if (typeof e.fontWeight === "string" && /bold/i.test(e.fontWeight)) o.weight = 800;
    if (e.align === "left" || e.align === "right" || e.align === "center") o.align = e.align;
    if (!String(o.text).trim()) return null;
  } else if (type === "shape") {
    o.shape = rawType === "circle" || rawType === "ellipse" || rawType === "dot" ? "circle" : rawType === "line" ? "line" : ["rect", "circle", "line"].includes(String(e.shape)) ? e.shape : String(e.shape) === "ellipse" ? "circle" : "rect";
    if (o.w == null) o.w = 0.2; if (o.h == null) o.h = o.shape === "line" ? 0.01 : 0.2;
    const r = asNum(e.radius); if (r !== null) o.radius = Math.min(1, Math.max(0, r > 1 ? r / 100 : r));
  } else if (type === "bar") {
    const v = asNum(e.value ?? e.progress ?? e.percent); o.value = v === null ? 0.7 : v > 1 ? Math.min(1, v / 100) : Math.max(0, v);
    if (o.w == null) o.w = 0.5; if (o.h == null) o.h = 0.03;
  } else if (type === "counter") {
    o.from = asNum(e.from) ?? 0; o.to = asNum(e.to ?? e.value ?? e.number) ?? 100;
    if (typeof e.prefix === "string") o.prefix = e.prefix.slice(0, 8); if (typeof e.suffix === "string") o.suffix = e.suffix.slice(0, 8);
    const sz = asNum(e.size ?? e.fontSize); o.size = sz !== null ? Math.min(260, Math.max(20, sz)) : 110;
  } else if (type === "image") {
    if (typeof e.src !== "string" || !/^data:image\//.test(e.src)) return null; // only inline pictures can be recorded
    o.src = e.src; if (o.w == null) o.w = 0.4;
  }
  return o;
}

/** One scene written in any of the shapes models use -> a clean VideoScene (or null when it has nothing to show). */
export function normScene(s: any, width: number, height: number): VideoScene | null {
  if (!s || typeof s !== "object") return null;
  const els: unknown[] = Array.isArray(s.elements) ? s.elements : Array.isArray(s.items) ? s.items : Array.isArray(s.layers) ? s.layers : [];
  const made = els.map((e) => normEl(e, width, height)).filter(Boolean) as VideoEl[];
  if (!made.length) {
    // a scene written as plain fields: { title, subtitle, text }
    const head = s.title ?? s.headline ?? s.heading, sub = s.subtitle ?? s.subheading, body = s.text ?? s.body ?? s.content;
    if (head) made.push({ type: "text", text: String(head).slice(0, 200), x: 0.5, y: sub || body ? 0.4 : 0.5, size: 84, weight: 800, anim: "fadeUp", color: "#ffffff" });
    if (sub) made.push({ type: "text", text: String(sub).slice(0, 300), x: 0.5, y: 0.6, size: 44, anim: "fade", delay: 0.4, color: "#e5e7eb" });
    if (body && typeof body === "string") made.push({ type: "text", text: body.slice(0, 400), x: 0.5, y: head ? 0.62 : 0.5, size: 52, anim: "fadeUp", delay: 0.3, color: "#ffffff" });
  }
  const start = asNum(s.start), end = asNum(s.end);
  const dur = asNum(s.duration ?? s.seconds ?? s.length ?? s.time) ?? (start !== null && end !== null && end > start ? end - start : 4);
  const bgRaw = s.bg ?? s.background ?? s.backgroundColor ?? s.color;
  const bg = typeof bgRaw === "string" || (bgRaw && typeof bgRaw === "object") ? bgRaw : undefined;
  const narr = s.narration ?? s.voiceover ?? s.voice_over ?? s.voice ?? s.script;
  const cap = s.caption ?? s.subtitles ?? s.captionText;
  if (!made.length && !cap) return null;
  let notes: SceneNotes | undefined;
  if (s.notes && typeof s.notes === "object") {
    const n = s.notes;
    notes = { goal: n.goal ? String(n.goal).slice(0, 200) : undefined, tried: Array.isArray(n.tried) ? n.tried.slice(0, 12).map((x: unknown) => String(x).slice(0, 60)) : undefined, chosen: n.chosen ? String(n.chosen).slice(0, 80) : undefined, why: n.why ? String(n.why).slice(0, 240) : undefined };
  }
  return { duration: Math.min(60, Math.max(0.5, dur)), bg, elements: made.slice(0, 80), caption: cap ? String(cap).slice(0, 300) : undefined, narration: typeof narr === "string" && narr ? narr.slice(0, 600) : undefined, transition: s.transition ? String(s.transition).slice(0, 12) : undefined, notes };
}

/** Reads the JSON of a video artifact. Tolerant of the many ways a model writes it; returns null only when there is nothing playable. */
export function parseVideoSpec(content: string): VideoSpec | null {
  const raw = lenientJson(content);
  if (!raw || typeof raw !== "object") return null;
  const list = Array.isArray(raw.scenes) ? raw.scenes : Array.isArray(raw.storyboard) ? raw.storyboard : Array.isArray(raw.slides) ? raw.slides : Array.isArray(raw.frames) ? raw.frames : Array.isArray(raw) ? raw : null;
  if (!list) return null;
  const aspect = String(raw.aspect ?? raw.aspectRatio ?? raw.format ?? "");
  let width = num(raw.width, 1280, 320, 1920), height = num(raw.height, 720, 320, 1920);
  if (/9\s*:\s*16|vertical|portrait|reel|shorts?/i.test(aspect)) { width = 720; height = 1280; }
  else if (/1\s*:\s*1|square/i.test(aspect)) { width = 1080; height = 1080; }
  else if (/16\s*:\s*9/.test(aspect) && !raw.width) { width = 1280; height = 720; }
  const scenes: VideoScene[] = [];
  for (const s of list.slice(0, 60)) { const sc = normScene(s, width, height); if (sc) scenes.push(sc); }
  if (!scenes.length) return null;
  const musicRaw = String(raw.music ?? raw.soundtrack ?? raw.audio ?? "calm").toLowerCase();
  const music = musicRaw.includes("none") || musicRaw === "off" || musicRaw === "false" ? "none" : musicRaw.includes("upbeat") || musicRaw.includes("energ") || musicRaw.includes("happy") || musicRaw.includes("fun") ? "upbeat" : musicRaw.includes("cinema") || musicRaw.includes("epic") || musicRaw.includes("dramatic") ? "cinematic" : "calm";
  return { width, height, fps: num(raw.fps, 30, 12, 60), bg: String(raw.bg ?? raw.background ?? "#0b0b10").slice(0, 40), music, voice: raw.voice !== false && raw.voiceover !== false, title: String(raw.title ?? raw.name ?? "").slice(0, 100), scenes, plan: raw.plan ? String(typeof raw.plan === "string" ? raw.plan : JSON.stringify(raw.plan)).slice(0, 1500) : undefined };
}
export const videoSeconds = (v: VideoSpec) => v.scenes.reduce((n, s) => n + s.duration, 0);

/* ------------------------------------------------------------------ */
/* The sandbox page                                                    */
/* ------------------------------------------------------------------ */

const CSP =
  "default-src 'none'; " +
  "script-src 'unsafe-inline' 'unsafe-eval' blob: data: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://cdn.tailwindcss.com https://code.jquery.com https://unpkg.com https://esm.sh; " +
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; " +
  "font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net data:; " +
  "img-src data: blob: https:; media-src data: blob: https:; " +
  "connect-src https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://esm.sh https://pypi.org https://files.pythonhosted.org; worker-src blob:; " +
  "frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** Runs first in every sandbox: storage that works without same-origin, window.storage, error reporting, print + size messages. */
const SHIM = String.raw`(function(){
var P=function(m){try{parent.postMessage(Object.assign({__art:1},m),"*")}catch(e){}};
function mem(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
["localStorage","sessionStorage"].forEach(function(n){try{void window[n]}catch(e){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(_){}}});
var pend={},seq=0;
function call(op,a){return new Promise(function(res,rej){var id=++seq;pend[id]={res:res,rej:rej};P({t:"storage",id:id,op:op,args:a});setTimeout(function(){if(pend[id]){delete pend[id];rej(new Error("storage timeout"))}},8000)})}
window.addEventListener("message",function(e){var d=e.data;if(!d||!d.__art)return;
if(d.t==="storage-res"&&pend[d.id]){var p=pend[d.id];delete pend[d.id];d.err?p.rej(new Error(d.err)):p.res(d.value)}
if(d.t==="print"){try{window.print()}catch(_){}}
if(d.t==="ai-res"&&pend[d.id]){var q=pend[d.id];delete pend[d.id];d.err?q.rej(new Error(d.err)):q.res(d.value)}});
window.storage={get:function(k){return call("get",[k])},set:function(k,v){return call("set",[k,v])},delete:function(k){return call("delete",[k])},list:function(p){return call("list",[p||""])}};
window.claude={complete:function(prompt){return new Promise(function(res,rej){var id=++seq;pend[id]={res:res,rej:rej};P({t:"ai",id:id,prompt:String(prompt).slice(0,12000)});setTimeout(function(){if(pend[id]){delete pend[id];rej(new Error("AI timeout"))}},90000)})}};
window.addEventListener("error",function(e){P({t:"error",msg:String(e.message||"Error")+(e.lineno?" (line "+e.lineno+")":"")})});
window.addEventListener("unhandledrejection",function(e){P({t:"error",msg:"Unhandled promise: "+String((e.reason&&e.reason.message)||e.reason)})});
var _ce=console.error;console.error=function(){try{P({t:"log",level:"error",msg:[].slice.call(arguments).map(String).join(" ").slice(0,400)})}catch(_){}_ce.apply(console,arguments)};
var _cl=console.log;console.log=function(){try{P({t:"log",level:"log",msg:[].slice.call(arguments).map(function(x){try{return typeof x==="object"?JSON.stringify(x):String(x)}catch(_){return String(x)}}).join(" ").slice(0,400)})}catch(_){}_cl.apply(console,arguments)};
window.addEventListener("securitypolicyviolation",function(e){P({t:"error",msg:"Blocked by the sandbox: "+(e.blockedURI||"inline code")+" ("+e.violatedDirective+"). Only cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com, esm.sh, cdn.tailwindcss.com and code.jquery.com can be loaded."})});
window.addEventListener("error",function(e){var t=e.target;if(t&&t!==window&&(t.tagName==="SCRIPT"||t.tagName==="LINK")){P({t:"error",msg:"Could not load "+(t.src||t.href)})}},true);
window.addEventListener("load",function(){setTimeout(function(){try{var b=document.body;if(!b)return;var txt=(b.innerText||"").trim();if(!txt&&!b.querySelector("img,canvas,svg,video,iframe,input,button,textarea,select,audio")){P({t:"error",msg:"The page is blank: nothing is visible after loading. A script probably failed to start, or a library did not load (open Console)."})}}catch(_){}},2500)});
window.addEventListener("load",function(){P({t:"ready"})});
document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(a){var h=a.getAttribute("href")||"";if(/^https?:/i.test(h)){e.preventDefault();P({t:"open",url:h})}}},true);
})();`;

const BASE_CSS = "html,body{margin:0;min-height:100%}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,system-ui,sans-serif}";
const head = (extra = "") => `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${SHIM}</script>${extra}`;

/** Puts our meta + shim at the start of a full HTML document the model wrote. */
function inject(html: string, extraHead = ""): string {
  const h = head(extraHead);
  if (/<head[\s>]/i.test(html)) return html.replace(/<head([^>]*)>/i, (_m, a) => `<head${a}>${h}`);
  if (/<html[\s>]/i.test(html)) return html.replace(/<html([^>]*)>/i, (_m, a) => `<html${a}><head>${h}</head>`);
  return `<!doctype html><html><head>${h}<style>${BASE_CSS}</style></head><body>${html}</body></html>`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Safe to put inside <script> as a JSON string. */
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const URL_REACT = "https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.production.min.js";
const URL_REACT_DOM = "https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.production.min.js";
const URL_BABEL = "https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.4/babel.min.js";
const URL_TAILWIND = "https://cdn.tailwindcss.com/3.4.17";
const URL_RECHARTS = "https://cdn.jsdelivr.net/npm/recharts@2.12.7/umd/Recharts.js";
const URL_PROPTYPES = "https://cdn.jsdelivr.net/npm/prop-types@15.8.1/prop-types.min.js";
const URL_REACT_IS = "https://cdn.jsdelivr.net/npm/react-is@18.3.1/umd/react-is.production.min.js";
const URL_MERMAID = "https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js";
const URL_PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js";

/** React artifact: one JSX file with a default export. `import` lines for react / recharts are turned into globals. */
function reactDoc(src: string): string {
  const uses = (m: string) => new RegExp(`from\\s+['"]${m}['"]`).test(src);
  const globals: string[] = [];
  let code = src.replace(/^[ \t]*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm, (_all, what: string, mod: string) => {
    const m = /\{([^}]*)\}/.exec(what);
    const list = m ? m[1].split(",").map((x) => x.trim().replace(/\s+as\s+/, ": ")).filter(Boolean) : [];
    if (mod === "react" && list.length) globals.push(`var {${list.join(", ")}} = React;`);
    else if (mod === "recharts" && list.length) globals.push(`var {${list.join(", ")}} = window.Recharts;`);
    else if (mod !== "react") globals.push(`/* "${mod}" is not available in the sandbox */`);
    return "";
  });
  code = code.replace(/^[ \t]*import\s+['"][^'"]+['"];?[ \t]*$/gm, "");
  let mount = "";
  code = code.replace(/export\s+default\s+(?:(?:async\s+)?function\s*\*?\s*|class\s+)([A-Za-z_$][\w$]*)/, (m, name: string) => { mount = name; return m.replace(/export\s+default\s+/, ""); });
  if (!mount) code = code.replace(/export\s+default\s+([A-Za-z_$][\w$]*)\s*;?[ \t]*$/m, (_m, name: string) => { mount = name; return ""; });
  if (!mount) code = code.replace(/export\s+default\s+/, () => { mount = "__Default"; return "const __Default = "; });
  code = code.replace(/^export\s+(?=const|let|var|function|class)/gm, "");
  if (!mount) mount = /(?:function|const|class)\s+(App)\b/.exec(code)?.[1] ?? "App";
  const scripts = `<script src="${URL_REACT}"></script><script src="${URL_REACT_DOM}"></script>` +
    (uses("recharts") ? `<script src="${URL_PROPTYPES}"></script><script src="${URL_REACT_IS}"></script><script src="${URL_RECHARTS}"></script>` : "") +
    `<script src="${URL_TAILWIND}"></script><script src="${URL_BABEL}"></script>`;
  const full = `var {useState,useEffect,useRef,useMemo,useCallback,useReducer,useContext,createContext,Fragment,useLayoutEffect}=React;\n${globals.join("\n")}\n${code}\n;window.__Mount=typeof ${mount}!=="undefined"?${mount}:null;`;
  const body =
    `<div id="root"></div><script type="text/plain" id="__src">${esc(full)}</script>` +
    `<script>(function(){function fail(e){var m=String((e&&e.message)||e);document.getElementById("root").innerHTML='<pre style="color:#b91c1c;padding:16px;white-space:pre-wrap;font:13px monospace"></pre>';document.querySelector("#root pre").textContent=m;window.dispatchEvent(new ErrorEvent("error",{message:m}))}try{var s=document.getElementById("__src").textContent;var out=Babel.transform(s,{presets:["react"],filename:"app.jsx"}).code;(0,eval)(out);var C=window.__Mount;if(!C)throw new Error("Export a default React component.");ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(C))}catch(e){fail(e)}})();</script>`;
  return `<!doctype html><html><head>${head(scripts)}<style>${BASE_CSS}</style></head><body>${body}</body></html>`;
}

function svgDoc(svg: string): string {
  const safe = svg.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "");
  return `<!doctype html><html><head>${head()}<style>${BASE_CSS}body{display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff}svg{max-width:100%;max-height:100vh;height:auto}</style></head><body>${safe}</body></html>`;
}

function mermaidDoc(src: string): string {
  return `<!doctype html><html><head>${head(`<script src="${URL_MERMAID}"></script>`)}<style>${BASE_CSS}body{display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff;padding:12px;box-sizing:border-box}.mermaid{max-width:100%}</style></head><body><pre class="mermaid">${esc(src)}</pre><script>try{mermaid.initialize({startOnLoad:false,theme:"neutral",securityLevel:"strict"});mermaid.run({querySelector:".mermaid"}).catch(function(e){window.dispatchEvent(new ErrorEvent("error",{message:"Diagram error: "+(e&&e.message||e)}))})}catch(e){window.dispatchEvent(new ErrorEvent("error",{message:String(e.message||e)}))}</script></body></html>`;
}

/* ---------------- slide deck ---------------- */

const DECK_CSS = `html,body{margin:0;height:100%;background:#0a0a0d;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,system-ui,sans-serif;color:#fff}
#stage{position:fixed;left:0;right:0;top:0;bottom:44px;display:flex;align-items:center;justify-content:center}
#scaler{width:1280px;height:720px;position:absolute;left:50%;top:50%;transform-origin:center center;overflow:hidden;background:#111;box-shadow:0 20px 80px rgba(0,0,0,.5)}
.slide{position:absolute;inset:0;width:1280px;height:720px;box-sizing:border-box;padding:64px 80px;display:none;overflow:hidden}
.slide.on{display:block;animation:sIn .45s ease}
:where(.slide) h1{font-size:68px;line-height:1.08;margin:0 0 24px}:where(.slide) h2{font-size:46px;line-height:1.12;margin:0 0 20px}:where(.slide) p,:where(.slide) li{font-size:28px;line-height:1.45}:where(.slide) ul{padding-left:1.1em}
@keyframes sIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
#bar{position:fixed;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.12);z-index:5}#bar i{display:block;height:100%;background:#3FC9AE;width:0;transition:width .3s}
#nav{position:fixed;bottom:5px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;z-index:6;background:rgba(255,255,255,.08);padding:4px 10px;border-radius:999px;font-size:12px;height:30px;box-sizing:border-box;white-space:nowrap}
#nav button{all:unset;cursor:pointer;padding:4px 10px;border-radius:999px;color:#fff;font-size:15px}#nav button:hover{background:rgba(255,255,255,.18)}
@media print{html,body{height:auto;overflow:visible;background:#fff}#stage{position:static;display:block}#scaler{position:static;transform:none!important;width:1280px;height:auto;box-shadow:none;overflow:visible}.slide{display:block!important;position:relative;page-break-after:always;break-after:page;animation:none}#bar,#nav{display:none}#stage{bottom:0}@page{size:1280px 720px;margin:0}}`;
const DECK_JS = String.raw`(function(){var slides=[].slice.call(document.querySelectorAll(".slide")),n=slides.length,i=0,sc=document.getElementById("scaler"),bar=document.querySelector("#bar i"),lab=document.getElementById("lab");
function fit(){var s=Math.min(innerWidth/1280,Math.max(120,innerHeight-44)/720);sc.style.transform="translate(-50%,-50%) scale("+s+")"}
var titles=slides.map(function(s,j){var h=s.querySelector("h1,h2,h3");var t=(h?h.textContent:s.textContent)||"";return t.replace(/\s+/g," ").trim().slice(0,70)||("Slide "+(j+1))});
function go(k){i=Math.max(0,Math.min(n-1,k));slides.forEach(function(s,j){s.classList.toggle("on",j===i)});bar.style.width=((i+1)/n*100)+"%";lab.textContent=(i+1)+" / "+n;try{history.replaceState(null,"","#"+(i+1))}catch(e){}parent.postMessage({__art:1,t:"slide",i:i,n:n},"*")}
addEventListener("resize",fit);fit();
addEventListener("keydown",function(e){if(["ArrowRight","PageDown"," ","Enter"].indexOf(e.key)>=0){e.preventDefault();go(i+1)}else if(["ArrowLeft","PageUp","Backspace"].indexOf(e.key)>=0){e.preventDefault();go(i-1)}else if(e.key==="Home")go(0);else if(e.key==="End")go(n-1);else if(e.key==="f"||e.key==="F"){parent.postMessage({__art:1,t:"fullscreen"},"*")}});
var tx=0;addEventListener("touchstart",function(e){tx=e.touches[0].clientX},{passive:true});addEventListener("touchend",function(e){var d=e.changedTouches[0].clientX-tx;if(Math.abs(d)>40)go(i+(d<0?1:-1))});
document.getElementById("prev").onclick=function(){go(i-1)};document.getElementById("next").onclick=function(){go(i+1)};
addEventListener("message",function(e){var d=e.data;if(d&&d.__art&&d.t==="goto")go(d.i)});
go(0);parent.postMessage({__art:1,t:"slides",titles:titles},"*")})();`;

/** Splits deck content into slides: <section> blocks. Content with no <section> is cut at <hr> / "---" lines, or becomes one slide. */
export function deckSlides(content: string): { css: string; slides: string[] } {
  let css = "";
  const body = content.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, c: string) => { css += c + "\n"; return ""; }).replace(/<!doctype[^>]*>|<\/?(?:html|head|body)[^>]*>|<meta[^>]*>|<title>[\s\S]*?<\/title>/gi, "");
  const secs: string[] = [];
  const re = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const attrs = m[1];
    const cls = /class\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const rest = attrs.replace(/class\s*=\s*(?:"[^"]*"|'[^']*')/i, "");
    secs.push(`<div class="slide${cls ? " " + (cls[1] ?? cls[2]) : ""}"${rest}>${m[2]}</div>`);
  }
  if (secs.length) return { css, slides: secs };
  const parts = body.split(/\n\s*(?:<hr\s*\/?>|---)\s*\n/).map((p) => p.trim()).filter(Boolean);
  return { css, slides: (parts.length ? parts : [body]).map((p) => `<div class="slide">${p}</div>`) };
}
export const deckCount = (content: string) => deckSlides(content).slides.length;

function deckDoc(content: string): string {
  const { css, slides } = deckSlides(content);
  return `<!doctype html><html><head>${head()}<style>${DECK_CSS}\n${css}</style></head><body><div id="stage"><div id="scaler">${slides.join("\n")}</div></div><div id="bar"><i></i></div><div id="nav"><button id="prev" aria-label="Previous">‹</button><span id="lab"></span><button id="next" aria-label="Next">›</button></div><script>${DECK_JS}</script></body></html>`;
}

/* ---------------- video ---------------- */

const VIDEO_CSS = `html,body{margin:0;height:100%;background:#050507;color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,system-ui,sans-serif;overflow:hidden}
#wrap{position:fixed;inset:0;display:flex;flex-direction:column}
#view{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:8px 8px 2px}
canvas#cv{max-width:100%;max-height:100%;background:#000;border-radius:10px;box-shadow:0 10px 50px rgba(0,0,0,.6)}
#ctl{display:flex;align-items:center;gap:10px;padding:6px 12px 8px;font-size:12px}
#ctl button{all:unset;cursor:pointer;width:34px;height:34px;border-radius:999px;background:#ffffff1a;display:flex;align-items:center;justify-content:center;font-size:14px}#ctl button:hover{background:#ffffff33}
#seek{flex:1;accent-color:#3FC9AE;height:4px}
#exp{width:auto!important;padding:0 14px;font-size:12px;background:#3FC9AE!important;color:#06201b;font-weight:600}#exp[disabled]{opacity:.6;cursor:default}
#msg{position:absolute;left:0;right:0;top:12px;text-align:center;font-size:12px;opacity:.9;pointer-events:none;text-shadow:0 1px 6px #000}
#strip{display:flex;gap:8px;overflow-x:auto;padding:4px 12px 8px;scrollbar-width:thin}
.sc{all:unset;cursor:pointer;flex:0 0 auto;position:relative;border-radius:8px;outline:2px solid transparent;opacity:.72;transition:opacity .15s,outline-color .15s}
.sc:hover{opacity:1}.sc.on{opacity:1;outline-color:#3FC9AE}
.sc canvas{display:block;height:58px;width:auto;border-radius:7px;background:#000}
.sc b{position:absolute;left:5px;top:4px;font-size:10px;background:#000a;padding:1px 6px;border-radius:999px}
.sc i{position:absolute;right:5px;bottom:4px;font-size:10px;font-style:normal;background:#000a;padding:1px 6px;border-radius:999px}
#info{padding:2px 14px 12px;font-size:12px;line-height:1.45;max-height:112px;overflow:auto;color:#d4d4d8}
#info .h{font-weight:700;color:#fff;font-size:12.5px}#info .d{color:#a1a1aa;margin-top:2px}#info .t{color:#3FC9AE}
@media (max-height:560px){#info{display:none}.sc canvas{height:44px}}`;

/** The player. Draws every scene on one canvas, plays music with WebAudio, speaks narration (preview), and exports a real .webm file. */
const VIDEO_JS = String.raw`(function(){
var S=window.__SPEC,W=S.width,H=S.height,FPS=S.fps,cv=document.getElementById("cv"),g=cv.getContext("2d");cv.width=W;cv.height=H;
var T=0,total=0,starts=[];S.scenes.forEach(function(s){starts.push(total);total+=s.duration});
var playing=false,last=0,seek=document.getElementById("seek"),tl=document.getElementById("tl"),pb=document.getElementById("pb"),msg=document.getElementById("msg"),exporting=false,strip=document.getElementById("strip"),info=document.getElementById("info"),cur=-1,thumbEls=[],sel=-1;
var imgs={};function img(src){if(!/^data:image\//.test(src))return null;if(!imgs[src]){var i=new Image();i.src=src;imgs[src]=i}return imgs[src].complete&&imgs[src].naturalWidth?imgs[src]:null}
function ease(t){t=Math.max(0,Math.min(1,t));return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2}
function col(c,d){return typeof c==="string"&&c?c:d}
function bg(b,p){if(!b){g.fillStyle=S.bg;g.fillRect(0,0,W,H);return}
if(typeof b==="string"){g.fillStyle=b;g.fillRect(0,0,W,H);return}
if(b.type==="gradient"&&b.colors&&b.colors.length){var a=(b.angle==null?135:b.angle)*Math.PI/180,cx=W/2,cy=H/2,r=Math.sqrt(W*W+H*H)/2,dx=Math.cos(a)*r,dy=Math.sin(a)*r;var gr=g.createLinearGradient(cx-dx,cy-dy,cx+dx,cy+dy);b.colors.forEach(function(c,i){gr.addColorStop(i/Math.max(1,b.colors.length-1),String(c))});g.fillStyle=gr;g.fillRect(0,0,W,H);return}
if(b.type==="radial"&&b.colors&&b.colors.length){var rg=g.createRadialGradient(W/2,H/2,0,W/2,H/2,Math.max(W,H)*.7);b.colors.forEach(function(c,i){rg.addColorStop(i/Math.max(1,b.colors.length-1),String(c))});g.fillStyle=rg;g.fillRect(0,0,W,H);return}
g.fillStyle=col(b.color,S.bg);g.fillRect(0,0,W,H)}
function anim(e,t){var d=+e.delay||0,u=+e.dur||.7,k=ease((t-d)/u),o={a:1,x:0,y:0,s:1,r:0,vis:t>=d};var A=e.anim||"fade";
if(t<d){o.a=0;return o}
if(A==="none")return o;
o.a=k;if(A==="fadeUp"){o.y=(1-k)*40}else if(A==="fadeDown"){o.y=-(1-k)*40}else if(A==="slideLeft"){o.x=(1-k)*-120}else if(A==="slideRight"){o.x=(1-k)*120}else if(A==="zoom"){o.s=.6+.4*k}else if(A==="pop"){var p=(t-d)/u;o.s=p<1?(1-Math.pow(1-p,3))*1.12:1.12-.12*Math.min(1,(p-1)*4)}else if(A==="spin"){o.r=(1-k)*-Math.PI/2;o.s=.5+.5*k}else if(A==="typewriter"){o.a=1;o.type=k}
return o}
function wrap(txt,max,font){g.font=font;var ws=String(txt).split(/\s+/),ln=[],cur="";ws.forEach(function(w){var t=cur?cur+" "+w:w;if(g.measureText(t).width>max&&cur){ln.push(cur);cur=w}else cur=t});if(cur)ln.push(cur);return ln}
function drawEl(e,t){var o=anim(e,t);if(!o.vis||o.a<=0)return;var x=(e.x==null?.5:+e.x)*W,y=(e.y==null?.5:+e.y)*H;g.save();g.globalAlpha=Math.max(0,Math.min(1,o.a))*(e.opacity==null?1:+e.opacity);g.translate(x+o.x,y+o.y);if(o.r)g.rotate(o.r);if(o.s!==1)g.scale(o.s,o.s);
var ty=e.type;
if(ty==="text"){var size=(+e.size||64)*(W/1280),font=(e.weight||700)+" "+size+"px "+(e.font||"-apple-system,'Segoe UI',Inter,sans-serif");var mw=((+e.w||.8)*W);var txt=String(e.text||"");if(o.type!=null)txt=txt.slice(0,Math.ceil(txt.length*o.type));var ls=wrap(txt,mw,font);g.font=font;g.textAlign=e.align||"center";g.textBaseline="middle";g.fillStyle=col(e.color,"#fff");var lh=size*(+e.lineHeight||1.2),y0=-(ls.length-1)*lh/2;if(e.shadow){g.shadowColor="rgba(0,0,0,.45)";g.shadowBlur=size*.3;g.shadowOffsetY=size*.08}
ls.forEach(function(l,i){g.fillText(l,0,y0+i*lh)})}
else if(ty==="shape"){var w=(+e.w||.2)*W,h=(+e.h||.2)*H;g.fillStyle=col(e.color,"#3FC9AE");var sh=e.shape||"rect";if(sh==="circle"){g.beginPath();g.ellipse(0,0,w/2,h/2,0,0,7);g.fill()}else if(sh==="line"){g.strokeStyle=g.fillStyle;g.lineWidth=+e.stroke||4;g.beginPath();g.moveTo(-w/2,0);g.lineTo(w/2,0);g.stroke()}else{var r=Math.min(w,h)/2*Math.min(1,+e.radius||0);g.beginPath();if(g.roundRect)g.roundRect(-w/2,-h/2,w,h,r);else g.rect(-w/2,-h/2,w,h);g.fill();if(e.border){g.strokeStyle=col(e.border,"#fff");g.lineWidth=+e.stroke||3;g.stroke()}}}
else if(ty==="bar"){var bw=(+e.w||.5)*W,bh=(+e.h||.03)*H,pr=Math.max(0,Math.min(1,(+e.value||0)*ease((t-(+e.delay||0))/(+e.dur||1))));g.fillStyle="rgba(255,255,255,.15)";g.fillRect(-bw/2,-bh/2,bw,bh);g.fillStyle=col(e.color,"#3FC9AE");g.fillRect(-bw/2,-bh/2,bw*pr,bh)}
else if(ty==="counter"){var size2=(+e.size||96)*(W/1280),from=+e.from||0,to=+e.to||0,v=from+(to-from)*ease((t-(+e.delay||0))/(+e.dur||1.5));g.font=(e.weight||800)+" "+size2+"px -apple-system,Segoe UI,Inter,sans-serif";g.textAlign="center";g.textBaseline="middle";g.fillStyle=col(e.color,"#fff");g.fillText((e.prefix||"")+Math.round(v).toLocaleString()+(e.suffix||""),0,0)}
else if(ty==="image"){var im=img(String(e.src||""));if(im){var iw=(+e.w||.4)*W,ih=iw*im.naturalHeight/im.naturalWidth;g.drawImage(im,-iw/2,-ih/2,iw,ih)}}
g.restore()}
function render(t){t=Math.max(0,Math.min(total-.001,t));var k=0;for(var i=0;i<starts.length;i++)if(t>=starts[i])k=i;var sc=S.scenes[k],lt=t-starts[k];bg(sc.bg,lt);
sc.elements.forEach(function(e){drawEl(e,lt)});
var cap=sc.caption;if(cap&&S.captions!==false){var fs=Math.round(W*.026);g.font="600 "+fs+"px -apple-system,Segoe UI,sans-serif";var ls=wrap(cap,W*.8,g.font);g.textAlign="center";g.textBaseline="middle";var bh2=ls.length*fs*1.35+fs*.8,by=H-bh2/2-H*.05;g.fillStyle="rgba(0,0,0,.55)";var bw2=Math.min(W*.86,Math.max.apply(null,ls.map(function(l){return g.measureText(l).width}))+fs*1.6);g.beginPath();if(g.roundRect)g.roundRect(W/2-bw2/2,by-bh2/2,bw2,bh2,fs*.5);else g.rect(W/2-bw2/2,by-bh2/2,bw2,bh2);g.fill();g.fillStyle="#fff";ls.forEach(function(l,i){g.fillText(l,W/2,by-bh2/2+fs*.4+fs*.675+i*fs*1.35)})}
var tr=sc.transition||"fade";if(tr!=="none"&&lt<.35&&k>0){g.fillStyle="rgba(0,0,0,"+(1-ease(lt/.35))*.85+")";g.fillRect(0,0,W,H)}
seek.value=String(Math.round(t/total*1000));tl.textContent=fmt(t)+" / "+fmt(total);if(k!==cur){cur=k;mark(k)}return k}
function fmt(t){t=Math.floor(t);return Math.floor(t/60)+":"+("0"+t%60).slice(-2)}

function mkEl(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
function mark(k){thumbEls.forEach(function(b,j){b.className="sc"+(j===k?" on":"")});if(thumbEls[k]&&!exporting)try{thumbEls[k].scrollIntoView({block:"nearest",inline:"nearest"})}catch(e){}if(sel<0||playing||exporting)showInfo(k)}
function showInfo(k){var s=S.scenes[k];if(!s)return;info.textContent="";var n=s.notes||{};info.appendChild(mkEl("div","h","Scene "+(k+1)+" of "+S.scenes.length+" · "+Math.round(s.duration*10)/10+"s"+(n.goal?" · "+n.goal:"")));if(s.narration)info.appendChild(mkEl("div","d","Voice-over: "+s.narration));if(s.caption)info.appendChild(mkEl("div","d","Subtitle: "+s.caption));if(n.tried&&n.tried.length){var d=mkEl("div","d");d.appendChild(document.createTextNode("Designed "+n.tried.length+" ways: "+n.tried.join(" · ")+". Kept: "));d.appendChild(mkEl("span","t",n.chosen||""));if(n.why)d.appendChild(document.createTextNode(" ("+n.why+")"));info.appendChild(d)}else if(n.chosen){info.appendChild(mkEl("div","d","Design: "+n.chosen+(n.why?" ("+n.why+")":"")))}}
function buildStrip(){var tw=S.width>=S.height?192:108,th=S.width>=S.height?108:192;S.scenes.forEach(function(s,k){var b=mkEl("button","sc");b.type="button";b.title="Scene "+(k+1);var c=document.createElement("canvas");c.width=tw;c.height=th;b.appendChild(c);b.appendChild(mkEl("b","",String(k+1)));b.appendChild(mkEl("i","",(Math.round(s.duration*10)/10)+"s"));b.onclick=function(){if(exporting)return;pause();sel=k;T=starts[k];render(starts[k]+Math.min(S.scenes[k].duration*.75,Math.max(0,S.scenes[k].duration-.05)));showInfo(k)};strip.appendChild(b);thumbEls.push(b)})}
function thumbs(){var keep=T;S.scenes.forEach(function(s,k){var c=thumbEls[k].firstChild;render(starts[k]+Math.min(s.duration*.78,Math.max(0,s.duration-.05)));c.getContext("2d").drawImage(cv,0,0,c.width,c.height)});cur=-1;render(keep)}
var MIMES=["video/mp4;codecs=avc1.640028,mp4a.40.2","video/mp4;codecs=avc1.42E01E,mp4a.40.2","video/mp4;codecs=avc1","video/mp4","video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"];
function pickMime(){if(!window.MediaRecorder)return"";for(var i=0;i<MIMES.length;i++){try{if(MediaRecorder.isTypeSupported(MIMES[i]))return MIMES[i]}catch(e){}}return""}
var MIME=pickMime(),EXT=/mp4/.test(MIME)?"mp4":"webm";
/* music */
var AC=null,musicNodes=[],dest=null;
function buildMusic(ctx,out,t0,dur){var nodes=[];var style={calm:[[0,4,7,12],70,"sine"],upbeat:[[0,4,7,9],120,"triangle"],cinematic:[[0,3,7,10],56,"sawtooth"]}[S.music]||[[0,4,7,12],70,"sine"];var root=(S.music==="cinematic"?110:146.83),notes=style[0],bpm=style[1],step=60/bpm;
var lp=ctx.createBiquadFilter();lp.type="lowpass";lp.frequency.value=S.music==="cinematic"?700:1400;lp.connect(out);var n=Math.ceil(dur/step)+2;
for(var i=0;i<n;i++){var f=root*Math.pow(2,notes[i%notes.length]/12)*(i%8>=4?1.122:1),o=ctx.createOscillator(),ga=ctx.createGain();o.type=style[2];o.frequency.value=f;ga.gain.setValueAtTime(0,t0+i*step);ga.gain.linearRampToValueAtTime(.5,t0+i*step+.04);ga.gain.exponentialRampToValueAtTime(.001,t0+i*step+step*1.8);o.connect(ga);ga.connect(lp);o.start(t0+i*step);o.stop(t0+i*step+step*2);nodes.push(o)}
if(S.music!=="calm"){for(var j=0;j<n*2;j++){var b=ctx.createOscillator(),bg2=ctx.createGain();b.type="sine";b.frequency.setValueAtTime(120,t0+j*step/2);b.frequency.exponentialRampToValueAtTime(45,t0+j*step/2+.12);bg2.gain.setValueAtTime(j%2?.0:.55,t0+j*step/2);bg2.gain.exponentialRampToValueAtTime(.001,t0+j*step/2+.22);b.connect(bg2);bg2.connect(out);b.start(t0+j*step/2);b.stop(t0+j*step/2+.25);nodes.push(b)}}
return nodes}
function startMusic(forRecord){if(S.music==="none")return;try{AC=AC||new (window.AudioContext||window.webkitAudioContext)();if(AC.state==="suspended")AC.resume();var out=AC.createGain();out.gain.value=0;out.gain.linearRampToValueAtTime(.16,AC.currentTime+1.5);out.connect(AC.destination);if(forRecord){dest=AC.createMediaStreamDestination();out.connect(dest)}
musicNodes=buildMusic(AC,out,AC.currentTime+.05,total-T)}catch(e){}}
function stopMusic(){musicNodes.forEach(function(o){try{o.stop()}catch(e){}});musicNodes=[];try{AC&&AC.close()}catch(e){}AC=null;dest=null}
function musicBuffer(sr){var oc=new OfflineAudioContext(2,Math.ceil(total*sr),sr),out=oc.createGain();out.gain.value=.16;out.connect(oc.destination);buildMusic(oc,out,.05,total);return oc.startRendering()}
/* narration (preview only: the browser cannot record the speech voice) */
var spoken=-1;function speak(k){if(exporting||!S.voice||!window.speechSynthesis||k===spoken)return;spoken=k;try{speechSynthesis.cancel();var tx=S.scenes[k].narration;if(tx){var u=new SpeechSynthesisUtterance(tx);u.rate=1.02;speechSynthesis.speak(u)}}catch(e){}}
function loop(ts){if(!playing)return;var dt=(ts-last)/1000;last=ts;T+=dt;if(T>=total){T=total-.001;render(T);pause();T=0;render(0);return}var k=render(T);speak(k);requestAnimationFrame(loop)}
function play(){if(playing)return;if(T>=total-.01)T=0;playing=true;last=performance.now();spoken=-1;startMusic(false);pb.textContent="❚❚";requestAnimationFrame(loop)}
function pause(){playing=false;pb.textContent="▶";stopMusic();try{speechSynthesis.cancel()}catch(e){}}
pb.onclick=function(){playing?pause():play()};
seek.oninput=function(){var was=playing;if(was)pause();T=seek.value/1000*total;render(T);spoken=-1};
document.addEventListener("keydown",function(e){if(e.key===" "){e.preventDefault();pb.click()}});
/* export. Exact MP4: every frame is drawn and encoded one by one with WebCodecs (H.264 + AAC): the file is exact and does not take the video's length to make.
   Fallback: records the canvas in real time into an MP4 (WebM where the browser cannot make MP4). */
var exp=document.getElementById("exp"),EXACT=!!(window.VideoEncoder&&window.VideoFrame);
exp.textContent=EXACT?"Export MP4":"Export "+EXT.toUpperCase();if(!MIME&&!EXACT)exp.disabled=true;
function tick0(){return new Promise(function(r){setTimeout(r,0)})}
function loadMuxer(){return new Promise(function(res,rej){if(window.Mp4Muxer)return res();var s=document.createElement("script");s.src="https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/build/mp4-muxer.js";s.onload=function(){window.Mp4Muxer?res():rej(new Error("MP4 writer missing"))};s.onerror=function(){rej(new Error("could not load the MP4 writer"))};document.head.appendChild(s)})}
function fileName(e2){return (S.title||"video").replace(/[^\w-]+/g,"-").slice(0,40)+"."+e2}
async function exportExact(){if(exporting)return;exporting=true;sel=-1;pause();var label=exp.textContent;exp.disabled=true;
try{await loadMuxer();var sr=44100,wantAudio=S.music!=="none"&&window.AudioEncoder&&window.AudioData&&window.OfflineAudioContext,acfg={codec:"mp4a.40.2",sampleRate:sr,numberOfChannels:2,bitrate:128000};
if(wantAudio){try{var sp=await AudioEncoder.isConfigSupported(acfg);if(!sp.supported)wantAudio=false}catch(e){wantAudio=false}}
var target=new Mp4Muxer.ArrayBufferTarget(),muxer=new Mp4Muxer.Muxer({target:target,video:{codec:"avc",width:W,height:H},audio:wantAudio?{codec:"aac",numberOfChannels:2,sampleRate:sr}:undefined,fastStart:"in-memory"});
var fail=null,venc=new VideoEncoder({output:function(c,m){muxer.addVideoChunk(c,m)},error:function(e){fail=e}}),cfg=null,tries=["avc1.640034","avc1.64002A","avc1.4D4028","avc1.42E01F"];
for(var q=0;q<tries.length&&!cfg;q++){var c={codec:tries[q],width:W,height:H,bitrate:Math.min(14e6,Math.max(4e6,Math.round(W*H*FPS*.12))),framerate:FPS};try{var sup=await VideoEncoder.isConfigSupported(c);if(sup.supported)cfg=c}catch(e){}}
if(!cfg)throw new Error("this browser has no H.264 encoder");venc.configure(cfg);
var N=Math.ceil(total*FPS);
for(var i=0;i<N;i++){if(fail)throw fail;render(i/FPS);var fr=new VideoFrame(cv,{timestamp:Math.round(i*1e6/FPS),duration:Math.round(1e6/FPS)});venc.encode(fr,{keyFrame:i%(FPS*2)===0});fr.close();
if(venc.encodeQueueSize>8)await tick0();if(i%6===0){exp.textContent="MP4 "+Math.round(i/N*(wantAudio?85:97))+"%";await tick0()}}
await venc.flush();if(fail)throw fail;
if(wantAudio){exp.textContent="MP4 86%";var buf=await musicBuffer(sr),aenc=new AudioEncoder({output:function(c2,m2){muxer.addAudioChunk(c2,m2)},error:function(e){fail=e}});aenc.configure(acfg);
var c0=buf.getChannelData(0),c1=buf.numberOfChannels>1?buf.getChannelData(1):c0,len=buf.length,st=4096;
for(var o=0;o<len;o+=st){var n=Math.min(st,len-o),data=new Float32Array(n*2);data.set(c0.subarray(o,o+n),0);data.set(c1.subarray(o,o+n),n);var ad=new AudioData({format:"f32-planar",sampleRate:sr,numberOfFrames:n,numberOfChannels:2,timestamp:Math.round(o/sr*1e6),data:data});aenc.encode(ad);ad.close();if((o/st)%24===0)await tick0()}
await aenc.flush();if(fail)throw fail}
muxer.finalize();exporting=false;exp.disabled=false;exp.textContent=label;T=0;cur=-1;render(0);
parent.postMessage({__art:1,t:"download",name:fileName("mp4"),mime:"video/mp4",blob:new Blob([target.buffer],{type:"video/mp4"})},"*");
msg.textContent="MP4 saved"+(S.voice&&S.scenes.some(function(s){return s.narration})?" (music only. Use HD render in the sandbox to put the narration voice into the file)":"")+". If no download started, press Download in the top bar."}
catch(e){exporting=false;exp.disabled=false;exp.textContent=label;msg.textContent="Exact MP4 failed ("+(e&&e.message||e)+"). Recording in real time instead...";exportLive()}}
function exportLive(){if(exporting||!MIME||!cv.captureStream){msg.textContent="This browser cannot export video. Use Chrome, Edge or Safari.";return}
exporting=true;sel=-1;pause();T=0;cur=-1;render(0);exp.disabled=true;var label=exp.textContent;exp.textContent="Recording 0%";
startMusic(true);var tracks=cv.captureStream(FPS).getTracks();if(dest)dest.stream.getAudioTracks().forEach(function(t){tracks.push(t)});
var rec;try{rec=new MediaRecorder(new MediaStream(tracks),{mimeType:MIME,videoBitsPerSecond:W>1280?9e6:6e6})}catch(e){rec=new MediaRecorder(new MediaStream(tracks))}
var chunks=[];rec.ondataavailable=function(ev){if(ev.data&&ev.data.size)chunks.push(ev.data)};
rec.onstop=function(){stopMusic();exporting=false;exp.disabled=false;exp.textContent=EXACT?"Export MP4":"Export "+EXT.toUpperCase();var type=(MIME.split(";")[0])||"video/"+EXT;var blob=new Blob(chunks,{type:type});
parent.postMessage({__art:1,t:"download",name:fileName(EXT),mime:type,blob:blob},"*");
msg.textContent=EXT==="mp4"?"MP4 saved. If no download started, press Download in the top bar.":"Saved as WebM (this browser cannot make MP4). Open this chat in Chrome, Edge or Safari for MP4.";T=0;cur=-1;render(0)};
rec.start(250);var t0=performance.now();(function tick(){var el=(performance.now()-t0)/1000;T=Math.min(total-.001,el);render(T);exp.textContent="Recording "+Math.round(Math.min(1,el/total)*100)+"%";if(el>=total){setTimeout(function(){rec.stop()},300);return}requestAnimationFrame(tick)})()}
exp.onclick=function(){EXACT?exportExact():exportLive()};
addEventListener("message",function(e){var d=e.data;if(d&&d.__art&&d.t==="export"){exp.onclick()}});
buildStrip();render(0);thumbs();if(!MIME&&!EXACT)msg.textContent="Preview only: this browser cannot export video.";
parent.postMessage({__art:1,t:"video",seconds:total,scenes:S.scenes.length},"*");
})();`;

function videoDoc(spec: VideoSpec): string {
  return `<!doctype html><html><head>${head()}<style>${VIDEO_CSS}</style></head><body><div id="wrap"><div id="view"><canvas id="cv"></canvas></div><div id="msg"></div><div id="ctl"><button id="pb" aria-label="Play">▶</button><input id="seek" type="range" min="0" max="1000" value="0"><span id="tl">0:00</span><button id="exp">Export</button></div><div id="strip"></div><div id="info"></div></div><script>window.__SPEC=${jsonForScript(spec)};</script><script>${VIDEO_JS}</script></body></html>`;
}

/* ---------------- code projects ---------------- */

const RUN_CSS = `body{margin:0;background:#0d0d10;color:#e6e6ea;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}#out{padding:14px;white-space:pre-wrap;word-break:break-word}.err{color:#ff8a80}.dim{color:#8b8a90}`;
const CONSOLE_JS = String.raw`var o=document.getElementById("out");function w(t,c){var d=document.createElement("div");if(c)d.className=c;d.textContent=t;o.appendChild(d)}
function fmt(x){try{return typeof x==="object"?JSON.stringify(x,null,2):String(x)}catch(e){return String(x)}}
console.log=function(){w([].slice.call(arguments).map(fmt).join(" "))};console.info=console.log;console.warn=function(){w([].slice.call(arguments).map(fmt).join(" "),"dim")};console.error=function(){w([].slice.call(arguments).map(fmt).join(" "),"err")};
window.addEventListener("error",function(e){w("Error: "+e.message,"err")});window.addEventListener("unhandledrejection",function(e){w("Error: "+String(e.reason&&e.reason.message||e.reason),"err")});`;

const PY_ENTRY = ["main.py", "app.py", "run.py", "__main__.py", "index.py"];
/** Console runner: a single .js / .ts file, a project of modules without a page (shown as a console), or Python (Pyodide, all .py files are in its file system). */
function runnerDoc(files: ArtifactFile[]): string | null {
  const out = `<div id="out"></div>`;
  const py = files.filter((f) => extOf(f.path) === "py");
  if (py.length) {
    const entry = PY_ENTRY.map((n) => py.find((f) => f.path === n || f.path.endsWith("/" + n))).find(Boolean) ?? py.find((f) => /if\s+__name__\s*==/.test(f.content)) ?? py[0];
    const fsFiles = files.filter((f) => /\.(py|txt|json|csv|md|html|cfg|ini|toml|yaml|yml)$/i.test(f.path)).map((f) => [f.path, f.content]);
    return `<!doctype html><html><head>${head(`<script src="${URL_PYODIDE}"></script>`)}<style>${RUN_CSS}</style></head><body>${out}<script>${CONSOLE_JS}w("Loading Python…","dim");(async function(){try{var py=await loadPyodide();py.setStdout({batched:function(s){w(s)}});py.setStderr({batched:function(s){w(s,"err")}});
var F=${jsonForScript(fsFiles)};F.forEach(function(f){var d=f[0].split("/").slice(0,-1).join("/");if(d)py.FS.mkdirTree(d);py.FS.writeFile(f[0],f[1])});
var all=F.filter(function(f){return /\\.py$/.test(f[0])}).map(function(f){return f[1]}).join("\\n");try{await py.loadPackagesFromImports(all)}catch(e){}
o.innerHTML="";w("▶ ${esc(entry.path)}","dim");
await py.runPythonAsync("import runpy,sys\\nsys.path.insert(0,'.')\\nrunpy.run_path("+${jsonForScript(JSON.stringify(entry.path))}+",run_name='__main__')")}catch(e){var m=String(e.message||e);w(m,"err");if(/ModuleNotFoundError|No module named/.test(m))w("This needs a package the browser cannot load. Use Run in sandbox.","dim")}})();</script></body></html>`;
  }
  const code = files.filter((f) => ["js", "mjs", "ts"].includes(extOf(f.path)));
  if (!code.length) return null;
  const entry = ["main", "index", "app", "script"].map((n) => code.find((f) => new RegExp(`(^|/)${n}\\.(js|mjs|ts)$`).test(f.path))).find(Boolean) ?? code[0];
  const multi = code.length > 1 || looksModule(entry.content);
  if (multi) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${RUN_CSS}</style></head><body>${out}<script>${CONSOLE_JS}w("▶ ${esc(entry.path)}","dim");</script><script type="module" src="/${esc(entry.path)}"></script></body></html>`;
    const b = bundleProject([...files, { path: "__run.html", content: html }], { entry: "__run.html" });
    return b ? inject(b.html) : null;
  }
  const isTs = extOf(entry.path) === "ts";
  const body = entry.content.replace(/<\/script/gi, "<\\/script");
  if (isTs) return `<!doctype html><html><head>${head(`<script src="${URL_BABEL_STANDALONE}"></script>`)}<style>${RUN_CSS}</style></head><body>${out}<script>${CONSOLE_JS}w("▶ ${esc(entry.path)}","dim");</script><script type="text/plain" id="__ts">${esc(entry.content)}</script><script>try{var c=Babel.transform(document.getElementById("__ts").textContent,{presets:[["typescript",{allExtensions:true}]],filename:"main.ts"}).code;(0,eval)(c)}catch(e){w("Error: "+e.message,"err")}</script></body></html>`;
  return `<!doctype html><html><head>${head()}<style>${RUN_CSS}</style></head><body>${out}<script>${CONSOLE_JS}w("▶ ${esc(entry.path)}","dim");</script><script>try{${body}\n}catch(e){w("Error: "+e.message,"err")}</script></body></html>`;
}
const looksModule = (code: string) => /(^|\n)\s*(import\s+[\w{*"']|export\s+)/.test(code);

/** What a code project can show in its Preview tab without a server: a bundled page (several pages when it has them), a console run, or nothing. */
export function codePreview(files: ArtifactFile[], opts: { entry?: string } = {}): { doc: string; how: "page" | "run"; entry?: string; pages?: string[] } | null {
  const pf: PFile[] = files;
  const hasHtml = pf.some((f) => /\.html?$/i.test(f.path));
  const hasReactEntry = pf.some((f) => /(^|\/)(main|index)\.(jsx|tsx)$/.test(f.path) || /(^|\/)App\.(jsx|tsx)$/.test(f.path));
  if (hasHtml || hasReactEntry) {
    const b = bundleProject(pf, { entry: opts.entry });
    if (b) return { doc: inject(b.html), how: "page", entry: b.entry, pages: b.pages };
  }
  const run = runnerDoc(files);
  return run ? { doc: run, how: "run" } : null;
}

export { pickEntry, projectPages, resolvePagePath, normPath };

/* ------------------------------------------------------------------ */
/* Public: the document for an artifact                                */
/* ------------------------------------------------------------------ */

/** A single-file React artifact that imports something other than react / react-dom / recharts (react-router-dom, lucide-react, framer-motion ...) cannot use the small built-in runner: it goes through the project bundler. */
export function reactNeedsBundler(src: string): boolean {
  for (const m of src.matchAll(/(?:from\s+|import\s+|import\(\s*)["']([^"'./][^"']*)["']/g)) { const n = m[1]; if (!/^(react|react-dom|react-dom\/client|recharts)$/.test(n)) return true; }
  return false;
}

/** The full HTML page the sandbox iframe shows, or null when the artifact is shown natively (markdown) or cannot be shown yet. */
export function buildSrcDoc(a: Pick<Artifact, "kind" | "content" | "files">, opts: { entry?: string; env?: EnvValues } = {}): string | null {
  const doc = buildBaseDoc(a, opts);
  return doc && opts.env ? withEnv(doc, opts.env) : doc;
}

/**
 * Preview > Env: gives the page its keys as window.ENV (frozen) and lets it call https APIs with them (connect-src https:).
 * Only the owner's own preview gets this: published sites and downloads never carry the values.
 */
function withEnv(doc: string, env: EnvValues): string {
  const clean: EnvValues = {};
  for (const [k, v] of Object.entries(env)) { const n = cleanEnvName(k); if (n && typeof v === "string" && v !== "") clean[n] = v.slice(0, 4000); }
  if (!Object.keys(clean).length) return doc;
  const script = `<script>(function(){var E=${jsonForScript(clean)};try{Object.defineProperty(window,"ENV",{value:Object.freeze(E),configurable:true});window.env=window.ENV}catch(e){window.ENV=E;window.env=E}})();</script>`;
  const open = CSP.replace("connect-src ", "connect-src https: ");
  let out = doc.split(CSP).join(open); // the CSP <meta> of the sandbox page(s): the same text is used by every builder above
  const at = out.indexOf("<script>" + SHIM);
  out = at >= 0 ? out.slice(0, at) + script + out.slice(at) : script + out;
  return out;
}

function buildBaseDoc(a: Pick<Artifact, "kind" | "content" | "files">, opts: { entry?: string } = {}): string | null {
  switch (a.kind) {
    case "html": return inject(a.content);
    case "react": return reactNeedsBundler(a.content) ? (codePreview(completeViteProject([{ path: "src/App.jsx", content: a.content }]), opts)?.doc ?? reactDoc(a.content)) : reactDoc(a.content);
    case "svg": return svgDoc(a.content);
    case "mermaid": return mermaidDoc(a.content);
    case "deck": return deckDoc(a.content);
    case "video": { const s = parseVideoSpec(a.content); return s ? videoDoc(s) : null; }
    case "code": return codePreview(a.files ?? parseFiles(a.content), opts)?.doc ?? null;
    default: return null;
  }
}

/** A standalone file the owner can download and open anywhere. */
export function downloadable(a: Artifact): { name: string; mime: string; text: string } {
  const base = slug(a.title) || "artifact";
  if (a.kind === "html" || a.kind === "react" || a.kind === "deck" || a.kind === "video") {
    const doc = buildSrcDoc(a) ?? a.content;
    return { name: `${base}.html`, mime: "text/html", text: doc };
  }
  if (a.kind === "svg") return { name: `${base}.svg`, mime: "image/svg+xml", text: a.content };
  if (a.kind === "markdown") return { name: `${base}.md`, mime: "text/markdown", text: a.content };
  if (a.kind === "mermaid") return { name: `${base}.mmd`, mime: "text/plain", text: a.content };
  const f = a.files?.[0];
  return { name: f ? f.path.split("/").pop() || `${base}.txt` : `${base}.txt`, mime: "text/plain", text: f ? f.content : a.content };
}

/**
 * How an artifact is shown in the Preview tab:
 *  frame   - runs in the sandboxed page right in the browser (pages, apps, decks, videos, diagrams, small scripts, Python)
 *  sandbox - needs the cloud computer: Next.js / Vite-with-plugins / Node and Python servers, Go, Rust, Java, C ... (see lib/artifact-run.ts)
 *  markdown / none
 */
export type PreviewMode = "frame" | "sandbox" | "markdown" | "none";
export function previewMode(a: Pick<Artifact, "kind" | "content" | "files">): PreviewMode {
  if (a.kind === "markdown") return "markdown";
  if (a.kind === "code") {
    const files = a.files ?? parseFiles(a.content);
    const plan = planRun(files);
    if (plan.mode === "web" || plan.mode === "cli") return "sandbox";
    return codePreview(files) ? "frame" : "none";
  }
  return buildSrcDoc(a) !== null ? "frame" : "none";
}
/** The cloud-computer plan of a code project (null when it runs in the browser). `force` runs any project in the cloud computer. */
export function sandboxPlan(a: Pick<Artifact, "kind" | "content" | "files">, force = false): Extract<RunPlan, { mode: "web" | "cli" }> | null {
  if (a.kind !== "code") return null;
  const plan = planRun(a.files ?? parseFiles(a.content), { sandbox: force });
  return plan.mode === "web" || plan.mode === "cli" ? plan : null;
}

/** Does this finished artifact have something to show (a page, a sandbox run, a document)? */
export const hasPreview = (a: Artifact): boolean => previewMode(a) !== "none";

/* ------------------------------------------------------------------ */
/* Plain code blocks that are really artifacts                         */
/* ------------------------------------------------------------------ */

/**
 * Smaller models often write a page in an ordinary ```html block instead of an artifact block. The chat treats such a block as an
 * artifact anyway (a card with a live preview) when it is clearly a whole page, an SVG image or a React component.
 * Returns the artifact attributes, or null when the block is just code to read.
 */
export function plainFenceArtifact(lang: string, code: string): { type: ArtifactKind } | null {
  const l = lang.toLowerCase();
  const head = code.trimStart().slice(0, 400).toLowerCase();
  if (l === "html" || l === "htm" || l === "xhtml") {
    if (/^<!doctype html|^<html[\s>]/.test(head)) return { type: "html" };
    return code.split("\n").length >= 25 && /<(body|div|section|main|header|style|script)\b/i.test(code) ? { type: "html" } : null;
  }
  if (l === "svg" || (l === "xml" && head.startsWith("<svg"))) return head.startsWith("<svg") ? { type: "svg" } : null;
  if ((l === "json" || l === "video" || l === "") && head.startsWith("{") && /"(scenes|storyboard)"\s*:/.test(code.slice(0, 3000))) return { type: "video" };
  if (l === "mermaid" && /^(graph|flowchart|sequencediagram|classdiagram|statediagram|erdiagram|gantt|pie|mindmap|journey)\b/.test(head)) return { type: "mermaid" };
  if ((l === "markdown" || l === "md") && code.split("\n").length >= 40) return { type: "markdown" };
  if (l === "jsx" || l === "tsx" || l === "react") {
    return /export\s+default|function\s+App\b|const\s+App\b/.test(code) && /return\s*\(?\s*</.test(code) ? { type: "react" } : null;
  }
  return null;
}
/* ------------------------------------------------------------------ */
/* A project written as plain code blocks (one per file)               */
/* ------------------------------------------------------------------ */

const FILE_LIKE = /^[\w@.\-\[\]()]+(?:\/[\w@.\-\[\]()]+)*\.(?:tsx?|jsx?|mjs|cjs|json|css|scss|html?|md|py|go|rs|java|php|rb|vue|svelte|astro|toml|ya?ml|env|txt|mjs)$/i;
const pathFromText = (s: string): string => {
  const t = s.trim().replace(/^[#>*\-\s]+/, "").replace(/^(?:file|path|filename|file name|\d+[.)])\s*:?\s*/i, "").replace(/[*_`:\s]+$/g, "").replace(/^[*_`\s]+/g, "");
  const m = /^\/?\/?\s*([\w@.\-\[\]()\/]+)$/.exec(t.replace(/^(?:\/\/|\/\*|#|<!--)\s*/, "").replace(/\s*(?:\*\/|-->)$/, ""));
  const p = m ? m[1].replace(/^\.?\/+/, "") : "";
  return p && FILE_LIKE.test(p) ? p : "";
};

/**
 * Smaller models often answer "give me a preview of the Next.js app" with one plain code block per file (a file name above or on the first line of each).
 * This turns such a set (2+ files that form a runnable project) into ONE code artifact so the chat shows the live Preview. Closed blocks only.
 */
export function projectFromFences(text: string): string {
  if (!/```/.test(text) || text.length < 200) return text;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  type Blk = { from: number; to: number; path: string; code: string };
  const blks: Blk[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(`{3,})\s*([^\n`]*)$/.exec(lines[i]);
    if (!m || /^artifact\b/i.test(m[3].trim())) { if (m && /^artifact\b/i.test(m[3].trim())) { const t = m[2].length; i++; while (i < lines.length && !new RegExp("^\\s*`{" + t + ",}\\s*$").test(lines[i])) i++; } continue; }
    const ticks = m[2].length, info = m[3].trim();
    let j = i + 1;
    while (j < lines.length && !new RegExp("^\\s*`{" + ticks + ",}\\s*$").test(lines[j])) j++;
    if (j >= lines.length) break; // still being written
    let code = lines.slice(i + 1, j);
    let path = "";
    const t = /(?:title|file|filename|path)\s*=\s*["']?([^"'\s]+)/i.exec(info) || /^[\w+-]*[:\s]+([\w@.\-\[\]()\/]+\.\w+)$/.exec(info);
    if (t) path = pathFromText(t[1]);
    if (!path && code.length) { const p = pathFromText(code[0]); if (p && /^\s*(\/\/|\/\*|#|<!--)/.test(code[0])) { path = p; code = code.slice(1); } }
    if (!path) for (let b = i - 1; b >= Math.max(0, i - 2); b--) { if (!lines[b].trim()) continue; path = pathFromText(lines[b]); break; }
    if (path) blks.push({ from: i, to: j, path, code: code.join("\n").replace(/\s+$/, "") });
    i = j;
  }
  const files = new Map<string, Blk>();
  for (const b of blks) files.set(cleanPath(b.path), b);
  const paths = [...files.keys()].filter(Boolean);
  const runnable = paths.length >= 2 && (paths.some((p) => /(^|\/)package\.json$/.test(p)) || paths.some((p) => /(^|\/)(app|pages|src)\//.test(p)) || paths.some((p) => /(^|\/)index\.html$/.test(p)));
  if (!runnable) return text;
  const used = blks.filter((b) => cleanPath(b.path));
  const pkg = files.get("package.json");
  let title = "Project";
  try { const n = pkg && JSON.parse(pkg.code).name; if (typeof n === "string" && n) title = n.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60); } catch { /* not valid yet */ }
  const body = [...files.entries()].filter(([p]) => p).map(([p, b]) => `<file path="${p}">\n${b.code}\n</file>`).join("\n");
  let h = 5381; const seed = "project:" + (pkg ? "pkg" : "") + title; for (let k = 0; k < seed.length; k++) h = ((h << 5) + h + seed.charCodeAt(k)) | 0; // stable while the answer is still streaming file by file
  const fence = "````";
  const art = `${fence}artifact type="code" id="project-${(h >>> 0).toString(36)}" title="${title.replace(/"/g, "")}"\n${body}\n${fence}`;
  const drop = new Set<number>();
  used.forEach((b, n) => { for (let k = b.from; k <= b.to; k++) drop.add(k); if (n === 0) lines[b.from] = art; });
  // the file name line right above a block belonged to the block: drop it too when it is only the name
  for (const b of used) { for (let k = b.from - 1; k >= Math.max(0, b.from - 2); k--) { if (!lines[k].trim()) continue; if (pathFromText(lines[k]) && lines[k].trim().length < 120) drop.add(k); break; } }
  return lines.map((l, k) => (k === used[0].from ? art : drop.has(k) ? null : l)).filter((l) => l !== null).join("\n");
}
