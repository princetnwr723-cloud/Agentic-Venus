// The two "work done" blocks of a reply, drawn by our own code (components/rich/VRunCard.tsx and VFeedCard.tsx):
//
//   ```vrun    the tools the agent used, each with its logo, a green tick and what it found:
//              ✓ Firecrawl → 3 pricing pages crawled
//   ```vfeed   a short list of findings, each row with a logo (or a coloured letter), a headline and a time pill:
//              3 competitors, 1 real change
//
// Pure code (only imports another pure file): used in the browser, on the server and in tests.
import { plainShopText } from "./shop.ts";
import { plainHandoffText } from "./handoff-core.ts";
import { HIDDEN_TOOL, brandByName, brandOrBuiltin, stepPhrase, type Brand, type BrandIcon } from "./brand-logos.ts";

export type RunStep = { label: string; brand: Brand | null; icon: BrandIcon | null; color: string; result: string; ok: boolean };
export type RunSpec = { steps: RunStep[] };
export type FeedItem = { name: string; text: string; tag: string; brand: Brand | null; color: string; glyph: string; hot: boolean };
export type FeedSpec = { title: string; items: FeedItem[] };

const ICONS = new Set(["globe", "file", "mail", "map", "image", "code", "calendar", "message", "video", "phone", "search", "wrench", "sparkles"]);
const str = (v: unknown, n = 120) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
const hex = (v: unknown) => { const s = str(v, 9); return /^#[0-9a-fA-F]{6}$/.test(s) ? s : ""; };
const glyphOf = (v: unknown) => Array.from(str(v, 8)).slice(0, 2).join("");

/** A stable, pleasant colour for a name that has no brand (so "Tenley" is always the same green). */
export function colorFor(name: string): string {
  const pal = ["#2F6BFF", "#16A34A", "#F59E0B", "#A855F7", "#EC4899", "#0EA5E9", "#F97316", "#14B8A6"];
  let h = 0;
  for (const ch of String(name ?? "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pal[h % pal.length];
}

/* ------------------------------------------------------------------ */
/* Reading a block                                                     */
/* ------------------------------------------------------------------ */

export function normRun(raw: any): RunSpec | null {
  const list: any[] = Array.isArray(raw?.steps) ? raw.steps : Array.isArray(raw) ? raw : [];
  const steps: RunStep[] = [];
  for (const s of list.slice(0, 10)) {
    if (!s || typeof s !== "object") continue;
    const label = str(s.tool ?? s.name ?? s.label, 40);
    if (!label) continue;
    const brand = brandByName(str(s.app, 40)) ?? brandByName(label);
    const icon = typeof s.icon === "string" && ICONS.has(s.icon) ? (s.icon as BrandIcon) : null;
    const ok = !(s.ok === false || /^(f|e|x|✗|✕)/i.test(str(s.state ?? s.status, 8)));
    steps.push({ label: brand?.label ?? label, brand, icon: brand ? null : icon, color: brand?.color ?? (hex(s.color) || colorFor(label)), result: str(s.result ?? s.text ?? s.detail, 80), ok });
  }
  return steps.length ? { steps } : null;
}

export function normFeed(raw: any): FeedSpec | null {
  const list: any[] = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : [];
  const items: FeedItem[] = [];
  for (const it of list.slice(0, 12)) {
    if (!it || typeof it !== "object") continue;
    const name = str(it.name ?? it.title, 48);
    if (!name) continue;
    const brand = brandByName(str(it.app, 40)) ?? brandByName(name);
    items.push({
      name, text: str(it.text ?? it.detail ?? it.summary, 160), tag: str(it.tag ?? it.time ?? it.when, 24),
      brand, color: brand?.color ?? (hex(it.color) || colorFor(name)), glyph: glyphOf(it.glyph ?? it.icon) || Array.from(name)[0]?.toUpperCase() || "?", hot: it.hot === true || it.highlight === true,
    });
  }
  if (!items.length) return null;
  return { title: str(raw?.title ?? raw?.headline, 80), items };
}

/* ------------------------------------------------------------------ */
/* Splitting a reply into prose and cards                              */
/* ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ */
/* Repairing what models really write                                  */
/* ------------------------------------------------------------------ */
// Smaller models get the format almost right: both blocks in ONE fence with a bare "vfeed" line between them, the JSON on the
// fence line, a missing or doubled closing fence, "vfeed" followed by JSON with no fence at all. Instead of showing raw JSON,
// every such reply is rewritten into clean blocks (one fenced block per card). A block that cannot be read is dropped.

/** The top-level JSON objects / arrays of a text, found by counting brackets (quotes respected). `complete` is false while one is still open. */
function topObjects(src: string): { objs: string[]; complete: boolean } {
  const objs: string[] = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { if (depth > 0) inStr = true; continue; }
    if (c === "{" || c === "[") { if (depth === 0) start = i; depth++; }
    else if ((c === "}" || c === "]") && depth > 0) { depth--; if (depth === 0 && start >= 0) { objs.push(src.slice(start, i + 1)); start = -1; } }
  }
  return { objs, complete: depth === 0 };
}

function lenient(code: string): any | null {
  for (const t of [code, code.replace(/,(\s*[}\]])/g, "$1")]) { try { const v = JSON.parse(t); if (v && typeof v === "object") return v; } catch { /* next */ } }
  return null;
}

/** The clean fenced blocks inside the body of one (possibly mixed-up) block. */
function bodyBlocks(lang: "vrun" | "vfeed", body: string): string[] {
  const parts: Array<{ lang: "vrun" | "vfeed"; text: string }> = [];
  let cur = { lang, text: "" };
  for (const line of body.split("\n")) {
    const m = /^\s*(?:```)?\s*(vrun|vfeed)\s*:?\s*$/i.exec(line);
    if (m) { parts.push(cur); cur = { lang: m[1].toLowerCase() as "vrun" | "vfeed", text: "" }; } else cur.text += line + "\n";
  }
  parts.push(cur);
  const out: string[] = [];
  for (const part of parts) {
    for (const obj of topObjects(part.text).objs) {
      const v = lenient(obj);
      if (!v) continue;
      const kind: "vrun" | "vfeed" = v.steps ? "vrun" : v.items ? "vfeed" : part.lang;
      if (kind === "vrun" ? !normRun(v) : !normFeed(v)) continue;
      out.push("```" + kind + "\n" + JSON.stringify(v) + "\n```");
    }
  }
  return out;
}

/** The reply with every vrun / vfeed block written the clean way. Text without such blocks comes back unchanged, ordinary code fences are never touched. */
export function repairRich(text: string): string {
  const src = String(text ?? "");
  if (!/vrun|vfeed/i.test(src)) return src;
  const lines = src.split("\n");
  const out: string[] = [];
  let code = false;
  let rich = null as { lang: "vrun" | "vfeed"; body: string[]; bare: boolean } | null; // set inside helpers, so it must not be narrowed to null here
  let after = false; // a block was just written: a stray closing fence right after it is dropped
  const flush = () => { if (!rich) return; const b = bodyBlocks(rich.lang, rich.body.join("\n")); if (b.length) out.push(b.join("\n\n")); rich = null; after = true; };
  const start = (lang: string, rest: string, bare = false) => {
    rich = { lang: lang.toLowerCase() as "vrun" | "vfeed", body: [], bare };
    const r = rest.trim();
    if (r.endsWith("```")) { const b = r.replace(/```\s*$/, ""); if (b.trim()) rich.body.push(b); flush(); } else if (r) rich.body.push(r);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    const open = /^```\s*(vrun|vfeed)\b(.*)$/i.exec(t);
    if (rich) {
      if (open) { flush(); start(open[1], open[2]); continue; }
      if (rich.bare) {
        rich.body.push(line);
        const j = rich.body.join("\n"), o = topObjects(j);
        if (o.complete && o.objs.length) flush();
        continue;
      }
      if (t.endsWith("```")) { const b = line.replace(/```\s*$/, ""); if (b.trim()) rich.body.push(b); flush(); continue; }
      rich.body.push(line);
      continue;
    }
    if (code) { out.push(line); if (/^```/.test(t)) code = false; continue; }
    if (open) { start(open[1], open[2]); continue; }
    if (t === "```" && after) continue;
    if (/^```/.test(t)) { code = true; after = false; out.push(line); continue; }
    const bare = /^(vrun|vfeed)\s*:?$/i.exec(t);
    if (bare) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next && /^[{\[]/.test(next.trim())) { start(bare[1], "", true); continue; }
    }
    if (t) after = false;
    out.push(line);
  }
  if (rich) {
    const r = rich;
    const o = topObjects(r.body.join("\n"));
    if (o.complete && o.objs.length) flush(); // finished JSON whose closing fence never came
    else out.push("```" + r.lang, ...r.body); // still being written: shown as "loading"
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

export type Seg = { kind: "text"; text: string } | { kind: "vrun"; code: string } | { kind: "vfeed"; code: string } | { kind: "loading"; what: string };

const CLOSED = /```(vrun|vfeed)[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;
const OPEN_TAIL = /```(vrun|vfeed)[ \t]*(?:\r?\n[\s\S]*)?$/;

/** The reply as an ordered list: prose stays prose, a vrun / vfeed block becomes its own piece. A block still being written shows as "loading". */
export function splitRich(text: string): Seg[] {
  const src = repairRich(text);
  const out: Seg[] = [];
  let last = 0;
  for (const m of src.matchAll(CLOSED)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: "text", text: src.slice(last, at) });
    out.push(m[1] === "vrun" ? { kind: "vrun", code: m[2] } : { kind: "vfeed", code: m[2] });
    last = at + m[0].length;
  }
  let rest = src.slice(last);
  const tail = OPEN_TAIL.exec(rest);
  if (tail) {
    const before = rest.slice(0, tail.index);
    if (before.trim()) out.push({ kind: "text", text: before });
    out.push({ kind: "loading", what: tail[1] === "vrun" ? "Checking the tools…" : "Laying out the findings…" });
    rest = "";
  }
  if (rest.trim()) out.push({ kind: "text", text: rest });
  return out.map((s): Seg => (s.kind === "text" ? { kind: "text", text: s.text.replace(/^\s+|\s+$/g, "") } : s)).filter((s) => s.kind !== "text" || s.text);
}

export const hasRich = (text: string) => /```\s*(vrun|vfeed)\b/i.test(String(text ?? "")) || /^\s*(vrun|vfeed)\s*:?\s*$/im.test(String(text ?? ""));

/* ------------------------------------------------------------------ */
/* Making a vrun block from the tools that really ran                  */
/* ------------------------------------------------------------------ */

export type Call = { name: string; input?: Record<string, unknown>; ok: boolean; text: string };

/** One chip per tool or app (calls to the same one are counted together). The agent's own bookkeeping tools never show. */
export function stepsFromCalls(calls: Call[]): Array<{ tool: string; app?: string; icon?: string; color: string; result: string; ok: boolean }> {
  const groups = new Map<string, { b: Brand; calls: Call[] }>();
  for (const c of calls) {
    if (!c.name || HIDDEN_TOOL.test(String(c.name).replace(/__/g, "."))) continue;
    const b = brandOrBuiltin(c.name, c.input);
    const key = b.label;
    const g = groups.get(key);
    if (g) g.calls.push(c); else groups.set(key, { b, calls: [c] });
  }
  const out: Array<{ tool: string; app?: string; icon?: string; color: string; result: string; ok: boolean }> = [];
  for (const { b, calls: cs } of groups.values()) {
    const ok = cs.every((c) => c.ok) ? true : cs.some((c) => c.ok);
    const last = cs[cs.length - 1];
    const result = cs.every((c) => !c.ok) ? "didn’t finish" : stepPhrase(last.name, true, last.text, cs.length);
    out.push({ tool: b.label, ...(b.slug ? { app: b.slug } : {}), ...(b.icon ? { icon: b.icon } : {}), color: b.color, result, ok });
  }
  return out.slice(0, 6);
}

export function buildRunBlock(steps: ReturnType<typeof stepsFromCalls>): string {
  if (!steps.length) return "";
  return "```vrun\n" + JSON.stringify({ steps }) + "\n```";
}

/**
 * Puts the tool chips after the first paragraph of the answer (headline first, proof under it).
 * An answer that already has its own vrun block (the agent wrote one with nicer wording) is left alone.
 */
export function insertRunBlock(text: string, block: string): string {
  const t = repairRich(text); // a block the model wrote badly is repaired (or dropped), so a broken one never blocks the real chips
  if (!block || /```vrun[ \t]*\r?\n/.test(t)) return t;
  const body = t.trim();
  if (!body) return block;
  if (body.startsWith("```")) return `${block}\n\n${body}`;
  // after the first paragraph, but never inside a code fence
  let fence = false;
  let pos = 0;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    pos += line.length + 1;
    if (!fence && line.trim() === "" && pos > 1) {
      const head = body.slice(0, pos - 1).trimEnd();
      if (head) return `${head}\n\n${block}\n\n${body.slice(pos).trimStart()}`.trimEnd();
    }
  }
  return `${body}\n\n${block}`;
}

/** The finished answer with the chips of the tools that ran. Nothing to show (no real tool ran) leaves the answer as it is. */
export function attachRunBlock(text: string, calls: Call[]): string {
  return insertRunBlock(text, buildRunBlock(stepsFromCalls(calls)));
}

/* ------------------------------------------------------------------ */
/* Plain text for places that cannot draw cards (Telegram, WhatsApp, email, push, memory) */
/* ------------------------------------------------------------------ */

/** The same reply with each card written as plain lines: "✓ Firecrawl — 3 pricing pages crawled". A block that is cut off or broken is dropped. */
export function plainRich(text: string): string {
  const lines = (code: string, kind: "vrun" | "vfeed"): string => {
    let raw: any = null;
    try { raw = JSON.parse(code); } catch { return ""; }
    if (kind === "vrun") return (normRun(raw)?.steps ?? []).map((s) => `${s.ok ? "✓" : "✗"} ${s.label}${s.result ? ` — ${s.result}` : ""}`).join("\n");
    const f = normFeed(raw);
    if (!f) return "";
    return [f.title, ...f.items.map((i) => `• ${i.name}${i.text ? ` — ${i.text}` : ""}${i.tag ? ` (${i.tag})` : ""}`)].filter(Boolean).join("\n");
  };
  return repairRich(plainHandoffText(plainShopText(text)))
    .replace(CLOSED, (_m, kind: "vrun" | "vfeed", code: string) => lines(code, kind))
    .replace(OPEN_TAIL, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ------------------------------------------------------------------ */
/* What the agent is told                                              */
/* ------------------------------------------------------------------ */

export const FEED_PROMPT =
  `\n\nWORK-DONE CARDS: when you used 2 or more tools, or you checked several things (competitors, accounts, leads, prices, inbox, sources), show the proof like a good teammate. ` +
  `Open with ONE sentence that gives the answer or the verdict (the thing that matters, not "here are the results"). Then, only for things you REALLY did, write these fenced blocks (valid JSON, one object, plain text inside):\n` +
  "```vrun\n" +
  `{"steps":[{"tool":"Firecrawl","app":"firecrawl","result":"3 pricing pages crawled"},{"tool":"Product Hunt","app":"producthunt","result":"1 launch found"},{"tool":"Semrush","app":"semrush","result":"212 keyword gaps compared"}]}\n` +
  "```\n" +
  `Each step: tool (the app or tool name), app (its lowercase name such as gmail, slack, notion, github, hubspot, stripe: leave it out when unsure), result (max 6 words, with a real number from the tool result, past tense). A built-in tool can use "icon" (globe, file, mail, map, image, code, calendar, message, search) instead of app. Add "ok":false for a step that failed. Max 6 steps.\n` +
  "```vfeed\n" +
  `{"title":"3 competitors, 1 real change","items":[{"name":"Northstar","text":"Entry plan $79 to $59, free tier added","tag":"2 hours ago","hot":true},{"name":"Cobalt","text":"Launched an integrations directory","tag":"Yesterday"},{"name":"Tenley","text":"Nothing moved, pricing untouched","tag":"Checked today"}]}\n` +
  "```\n" +
  `Use vfeed when the answer is a short list of named things with one line each (max 8 items). Item: name, text (one line, max 12 words), tag (a time or a status, max 3 words), optional "app" (a known app name for its logo), optional "color" (#RRGGBB) and "glyph" (one symbol) for a letter tile, "hot":true on the item that needs the owner's attention. Order the items by importance. ` +
  "Each block is its own fence: the opening fence line (three backticks plus vrun or vfeed) on a line of its own, the JSON on the next line, then three backticks on a line of their own. Never two objects in one block, never JSON outside a fence. " +
  `Order of a reply: one-sentence answer, the vrun block, the vfeed block, then at most 2 short lines (what you recommend, what you did). Never invent a step, a number or an item; skip a block when you have nothing real for it. Short or casual replies stay plain text.`;
