// Cards (map / leads / shopping / Open & pay handoff) must reach the chat even
// when the model forgets to copy the fenced block from a tool result, copies a
// broken one, or makes several handoff links (three hotels = three cards).
// Pure code (no imports besides types), tested without a network.
//
// Safety: only results of the matching tool family are used. A web page that
// happens to contain a ```vhandoff block must never turn into a card, and a
// card the MODEL wrote itself is only kept when it is identical to one a tool
// really made; otherwise the tool's own card replaces it.
import type { AgentMsg } from "./types.ts";

export type CardBlock = { kind: "vmap" | "vleads" | "vshop" | "vhandoff"; block: string };

const FENCE = /```(vmap|vleads|vshop|vhandoff)\n([\s\S]*?)\n```/g;
const isVmapsTool = (name: string) => /^vmaps[._]{1,2}[a-z_]+$/i.test(name.replace(/__/g, "."));
const isShopTool = (name: string) => /^shop[._]{1,2}show$/i.test(name.replace(/__/g, "."));
const isHandoffTool = (name: string) => /^handoff[._]{1,2}link$/i.test(name.replace(/__/g, "."));

const MAX_HANDOFF_CARDS = 6;

/** Identity of a handoff card for dedupe: its link + title. */
function handoffKey(block: string): string {
  try {
    const j = JSON.parse(block.replace(/^```vhandoff\n/, "").replace(/\n```$/, ""));
    return `${String(j?.url ?? "")}|${String(j?.title ?? "")}`.toLowerCase();
  } catch {
    return block;
  }
}

/**
 * Cards made by trusted tools in this run: the newest map/leads/shop card,
 * and EVERY distinct handoff card (up to 6) — three hotels, three cards.
 */
export function extractCards(messages: AgentMsg[]): CardBlock[] {
  const owner = new Map<string, string>();
  for (const m of messages) for (const b of m.content) if (b.type === "tool_use") owner.set(b.id, b.name);
  const last: Partial<Record<"vmap" | "vleads" | "vshop", string>> = {};
  const handoffs: string[] = [];
  const seenHandoff = new Set<string>();
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type !== "tool_result" || b.isError) continue;
      const tool = owner.get(b.toolUseId);
      if (!tool || !(isVmapsTool(tool) || isShopTool(tool) || isHandoffTool(tool))) continue;
      for (const f of b.content.matchAll(FENCE)) {
        if ((f[1] === "vshop") !== isShopTool(tool)) continue;
        if ((f[1] === "vhandoff") !== isHandoffTool(tool)) continue;
        try { JSON.parse(f[2]); } catch { continue; }
        if (f[1] === "vhandoff") {
          const key = handoffKey(f[0]);
          if (!seenHandoff.has(key)) { seenHandoff.add(key); handoffs.push(f[0]); }
        } else {
          last[f[1] as "vmap" | "vleads" | "vshop"] = f[0];
        }
      }
    }
  }
  const out: CardBlock[] = [];
  if (last.vmap) out.push({ kind: "vmap", block: last.vmap });
  if (last.vleads) out.push({ kind: "vleads", block: last.vleads });
  if (last.vshop) out.push({ kind: "vshop", block: last.vshop });
  for (const block of handoffs.slice(-MAX_HANDOFF_CARDS)) out.push({ kind: "vhandoff", block });
  return out;
}

/** Merge card blocks collected earlier in the run (before compaction could clip tool outputs). */
export function mergeCardBlocks(collected: string[] | undefined, fresh: CardBlock[]): CardBlock[] {
  const out: CardBlock[] = [];
  const seen = new Set<string>();
  const push = (kind: CardBlock["kind"], block: string) => {
    const key = kind === "vhandoff" ? `vhandoff:${handoffKey(block)}` : `${kind}:${block}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, block });
  };
  for (const block of collected ?? []) {
    const m = /^```(vmap|vleads|vshop|vhandoff)\n/.exec(block);
    if (m) push(m[1] as CardBlock["kind"], block);
  }
  for (const c of fresh) push(c.kind, c.block);
  const singles = new Map<string, CardBlock>();
  const handoffs: CardBlock[] = [];
  for (const c of out) {
    if (c.kind === "vhandoff") handoffs.push(c);
    else singles.set(c.kind, c);
  }
  return [...singles.values(), ...handoffs.slice(-MAX_HANDOFF_CARDS)];
}

const CARD_REF = /\b(tap|click|press|use|open)\b[^.\n]{0,60}\b(open\s*&\s*pay|card below|card above|the card|these cards|booking card)\b|\b(open\s*&\s*pay)\b[^.\n]{0,40}\b(card|button below)\b|\bcards? (below|above)\b/i;

/**
 * The answer must never point at a card that is not there. When no handoff
 * card payload exists, sentences that reference one are removed; if real
 * booking links are known they are appended as plain tappable links instead.
 */
export function guardMissingCardRefs(text: string, hasHandoffCard: boolean, plainLinks: string[] = []): string {
  let out = String(text ?? "");
  if (!hasHandoffCard && CARD_REF.test(out)) {
    out = out
      .split(/(?<=[.!?])\s+|\n+/)
      .filter((sentence) => !CARD_REF.test(sentence))
      .join(" ")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (!out) out = "Here is what I found.";
  }
  const links = [...new Set(plainLinks.filter((u) => /^https:\/\//i.test(u)))].slice(0, 6);
  if (!hasHandoffCard && links.length && !links.some((u) => out.includes(u))) {
    out = `${out.trim()}\n\nBooking links:\n${links.map((u) => `- ${u}`).join("\n")}`;
  }
  return out;
}

/**
 * The final answer plus every card a tool really made.
 * - A model-written card fence is removed unless identical to a tool-made
 *   card (a broken/invented fence can no longer hide the real card).
 * - Tool cards the model did not copy are appended.
 * - Card references with no card behind them are stripped.
 */
export function attachCards(text: string, messages: AgentMsg[], collected?: string[]): string {
  const cards = mergeCardBlocks(collected, extractCards(messages));
  const toolBlocks = new Set(cards.map((c) => c.block.trim()));
  let base = String(text ?? "").replace(FENCE, (whole) => (toolBlocks.has(whole.trim()) ? whole : ""));
  base = base.replace(/\n{3,}/g, "\n\n").trim();
  const missing = cards.filter((c) => !base.includes(c.block.trim()));
  const hasHandoff = cards.some((c) => c.kind === "vhandoff") || /```vhandoff\n/.test(base);
  const links: string[] = [];
  for (const c of cards) {
    if (c.kind !== "vhandoff") continue;
    try {
      const j = JSON.parse(c.block.replace(/^```vhandoff\n/, "").replace(/\n```$/, ""));
      if (typeof j?.url === "string") links.push(j.url);
    } catch { /* not a link we can trust */ }
  }
  base = guardMissingCardRefs(base, hasHandoff, hasHandoff ? [] : links);
  return [base, ...missing.map((c) => c.block)].filter(Boolean).join("\n\n");
}
