// Team memory v2: the pure rules. No database, no network: it runs on the server, in the browser and in the tests.
//
// What the team remembers, and how it finds the right thing at the right time:
//   - facts, preferences, decisions, contacts and lessons (things that stay true)
//   - "episodes": one line per finished piece of work ("Radar: checked competitor pricing -> Northstar cut entry plan to $59"), written by code,
//     so the team can say "last time we found ..." without anybody having to remember to write a note
//   - every item has a weight, a last-seen time and a use count; recall ranks by relevance to the CURRENT task (BM25 + fuzzy match),
//     recency (episodes fade fast, preferences slowly) and weight, and fits the result into a small character budget
//   - near-duplicates merge (and gain weight) instead of piling up; when full, the weakest unpinned item falls out
//   - secrets (keys, passwords, card numbers) are never stored
import { hybrid, jaccard } from "./bm25.ts";
import { clip, looksSecret, oneLine } from "./group-core.ts";

export type MemKind = "fact" | "preference" | "decision" | "contact" | "lesson" | "episode";
export type MemSrc = "owner" | "agent" | "auto";
export type Mem = {
  id: string;
  text: string;
  kind: MemKind;
  /** "team" = every member sees it; otherwise the member id that owns it (other members only see its episodes, with lower rank) */
  who: string;
  at: number;
  seen: number;
  uses: number;
  /** 1 (nice to know) .. 5 (never forget) */
  weight: number;
  pinned?: boolean;
  src: MemSrc;
};

export const MAX_MEMS = 400;
export const MEM_CHARS = 280;
export const KINDS: MemKind[] = ["fact", "preference", "decision", "contact", "lesson", "episode"];
const DAY = 86_400_000;
const HALF_LIFE: Record<MemKind, number> = { episode: 10 * DAY, lesson: 120 * DAY, fact: 240 * DAY, contact: 300 * DAY, decision: 300 * DAY, preference: 600 * DAY };

const norm = (s: string): string => String(s ?? "").toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, "");
export const isKind = (k: unknown): k is MemKind => KINDS.includes(k as MemKind);

/** A short stable id from the text (same sentence, same id). */
export function memId(text: string): string {
  const s = norm(text);
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = ((h1 * 33) ^ c) >>> 0; h2 = ((h2 * 33) ^ c) >>> 0; }
  return h1.toString(36) + h2.toString(36);
}

/** Guess the kind from the words (used when the writer gave none). */
export function classify(text: string): MemKind {
  const t = text.toLowerCase();
  if (/\b(prefer|prefers|always|never|likes?|dislikes?|tone|style|hates?|pasand|hamesha|kabhi nahi)\b/.test(t)) return "preference";
  if (/\b(decided|decision|we will|we chose|agreed|final|launch(?:es|ed)? on|deadline|fix kiya|tay)\b/.test(t)) return "decision";
  if (/\b(email|phone|whatsapp|contact|reach|number)\b/.test(t) && /[@\d]/.test(t)) return "contact";
  if (/\b(lesson|mistake|did not work|didn't work|failed because|next time|avoid)\b/.test(t)) return "lesson";
  return "fact";
}

export function makeMem(text: string, o: { kind?: MemKind; who?: string; weight?: number; pinned?: boolean; src?: MemSrc; now?: number } = {}): Mem | null {
  const line = oneLine(text, MEM_CHARS);
  if (norm(line).length < 6 || looksSecret(line)) return null;
  const now = o.now ?? Date.now();
  return {
    id: memId(line), text: line, kind: o.kind && isKind(o.kind) ? o.kind : classify(line), who: o.who || "team", at: now, seen: now, uses: 0,
    weight: Math.min(5, Math.max(1, Math.round(o.weight ?? (o.src === "owner" ? 4 : 2)))), ...(o.pinned ? { pinned: true } : {}), src: o.src ?? "agent",
  };
}

// ---------------------------------------------------------------- what the owner says
/** "remember that I sell dental software" / "yaad rakho ki mera brand tone formal hai" -> the thing to remember. */
export function ownerRemember(text: string): string | null {
  const t = String(text ?? "").trim();
  const m = /^(?:@\w+\s+)?(?:please\s+|pls\s+)?(?:remember|yaad\s*rakh(?:o|na)?|yaad\s*rakho|note\s*(?:this|down)?|save\s*(?:this|that)?\s*in\s*memory)\s*(?:that|ki|ke|:|-)?\s*([\s\S]{6,})$/i.exec(t);
  if (!m) return null;
  const v = m[1].trim();
  return looksSecret(v) ? null : oneLine(v, MEM_CHARS);
}

/** "forget that ..." / "bhool jao ..." -> the keywords to forget. */
export function ownerForget(text: string): string | null {
  const m = /^(?:@\w+\s+)?(?:please\s+|pls\s+)?(?:forget|bhool\s*jao|bhulo|delete\s*memory|remove\s*from\s*memory)\s*(?:that|about|ki|:|-)?\s*([\s\S]{4,})$/i.exec(String(text ?? "").trim());
  return m ? oneLine(m[1], 120) : null;
}

// ---------------------------------------------------------------- what the team writes
/** `MEM: preference | owner wants short replies` (kind optional). Capital letters, own line. */
export function parseMemLine(line: string): { kind?: MemKind; text: string } | null {
  const t = line.trim().replace(/^[-*>•\s]+/, "").replace(/^\*\*MEM\*\*/, "MEM");
  const m = /^MEM\s*:\s*(?:(fact|preference|decision|contact|lesson)\s*[|:—-]\s*)?(.{6,})$/i.exec(t);
  if (!m) return null;
  const text = oneLine(m[2], MEM_CHARS);
  if (looksSecret(text)) return null;
  return { kind: m[1] ? (m[1].toLowerCase() as MemKind) : undefined, text };
}

/** One line for a finished piece of work, written by code. `outcome` is null when the run read untrusted content: then only the fact that it ran is kept. */
export function episodeLine(name: string, task: string, outcome: string | null, ok = true): string {
  const t = oneLine(task.replace(/\(Overall goal:[\s\S]*$/, ""), 110);
  if (!ok) return oneLine(`${name} tried: ${t} -> did not finish`, MEM_CHARS);
  if (outcome === null) return oneLine(`${name} did: ${t}`, MEM_CHARS);
  const first = outcome.replace(/[#*_`>|]/g, " ").replace(/\s+/g, " ").trim();
  return oneLine(`${name}: ${t} -> ${clip(first, 150)}`, MEM_CHARS);
}

// ---------------------------------------------------------------- storing
const keepScore = (m: Mem, now: number): number => {
  const age = Math.max(0, now - Math.max(m.at, m.seen));
  return (m.pinned ? 100 : 0) + m.weight * 0.6 + Math.pow(0.5, age / HALF_LIFE[m.kind]) + Math.min(m.uses, 10) * 0.08;
};

/** Adds items: a near-duplicate (same words, 70% overlap) merges into the old one and gains weight; the weakest unpinned item leaves when over the cap. */
export function addMems(list: Mem[], incoming: Mem[], now = Date.now()): Mem[] {
  const out = list.slice();
  for (const m of incoming) {
    if (!m || looksSecret(m.text)) continue;
    const i = out.findIndex((x) => x.id === m.id || (x.who === m.who && x.kind === m.kind && jaccard(x.text, m.text) >= 0.7));
    if (i >= 0) {
      const o = out[i];
      out[i] = { ...o, text: m.text.length >= o.text.length ? m.text : o.text, weight: Math.min(5, Math.max(o.weight, m.weight) + (m.src === "owner" || o.src === "owner" ? 0 : 1)), at: now, uses: o.uses, pinned: o.pinned || m.pinned || undefined, src: o.src === "owner" ? "owner" : m.src };
      if (!out[i].pinned) delete out[i].pinned;
    } else out.push(m);
  }
  while (out.length > MAX_MEMS) {
    let worst = -1, ws = Infinity;
    out.forEach((m, k) => { if (m.pinned) return; const s = keepScore(m, now); if (s < ws) { ws = s; worst = k; } });
    if (worst < 0) break;
    out.splice(worst, 1);
  }
  return out;
}

/** Removes every unpinned item that matches the words the owner asked to forget. Returns what is left and how many went. */
export function forgetMems(list: Mem[], what: string): { list: Mem[]; removed: Mem[] } {
  const q = oneLine(what, 120);
  const hits = new Set(hybrid(list, (m) => m.text, q, { minScore: 0.45, limit: 8 }).map((r) => r.doc.id));
  const removed = list.filter((m) => hits.has(m.id) && !m.pinned);
  return { list: list.filter((m) => !removed.includes(m)), removed };
}

// ---------------------------------------------------------------- recalling
export type Recall = { picked: Mem[]; block: string };

/**
 * The memory block for one member and one task. Always on: pinned items and strong preferences / decisions (at most 5).
 * Then the items most relevant to `query`, ranked by relevance, recency and weight, until the budget is used.
 */
export function recall(list: Mem[], query: string, memberId: string, o: { now?: number; budget?: number; max?: number } = {}): Recall {
  const now = o.now ?? Date.now();
  const budget = o.budget ?? 1800;
  const max = o.max ?? 14;
  const eligible = list.filter((m) => m.who === "team" || m.who === memberId || m.kind === "episode");
  const rel = new Map<string, number>();
  for (const r of hybrid(eligible, (m) => m.text, query, { minScore: 0.12, limit: 60 })) rel.set(r.doc.id, r.score);

  const final = (m: Mem): number => {
    const age = Math.max(0, now - m.at);
    const recency = Math.pow(0.5, age / HALF_LIFE[m.kind]);
    const own = m.who === "team" || m.who === memberId ? 1 : 0.7;
    return (0.55 * (rel.get(m.id) ?? 0) + 0.2 * recency + 0.15 * (m.weight / 5) + (m.pinned ? 0.3 : 0)) * own;
  };

  const core = eligible
    .filter((m) => m.pinned || ((m.kind === "preference" || m.kind === "decision") && m.weight >= 3 && (m.who === "team" || m.who === memberId)))
    .sort((a, b) => final(b) - final(a))
    .slice(0, 5);
  const taken = new Set(core.map((m) => m.id));
  const relevant = eligible
    .filter((m) => !taken.has(m.id) && (rel.get(m.id) ?? 0) > 0)
    .sort((a, b) => final(b) - final(a));

  const picked: Mem[] = [];
  let used = 0;
  for (const m of [...core, ...relevant]) {
    if (picked.length >= max) break;
    const cost = m.text.length + 6;
    if (used + cost > budget) continue;
    picked.push(m);
    used += cost;
  }
  return { picked, block: memBlock(picked, now) };
}

const ago = (at: number, now: number): string => {
  const d = Math.floor((now - at) / DAY);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d}d ago` : `${Math.floor(d / 30)}mo ago`;
};

export function memBlock(picked: Mem[], now = Date.now()): string {
  if (!picked.length) return "";
  const keep = picked.filter((m) => m.kind !== "episode");
  const eps = picked.filter((m) => m.kind === "episode");
  const parts: string[] = [];
  if (keep.length) parts.push(`WHAT THE TEAM KNOWS (long-term memory, most relevant first)\n${keep.map((m) => `- [${m.kind}${m.pinned ? ", pinned" : ""}] ${m.text}`).join("\n")}`);
  if (eps.length) parts.push(`PAST WORK THAT MAY MATTER (what the team did before)\n${eps.map((m) => `- (${ago(m.at, now)}) ${m.text}`).join("\n")}`);
  return parts.join("\n\n") + "\nUse this memory when it helps. If the owner contradicts it, the owner is right: say so and add a MEM line with the new fact.";
}

/** Marks what was shown as used, so useful memories stay strong and unused episodes fade. */
export function touch(list: Mem[], ids: string[], now = Date.now()): Mem[] {
  const s = new Set(ids);
  return list.map((m) => (s.has(m.id) ? { ...m, seen: now, uses: m.uses + 1 } : m));
}
