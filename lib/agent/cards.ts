// Map and shopping cards must reach the chat even when the model forgets to copy the ```vmap / ```vleads block from a Vmaps tool result.
// Pure code (no imports besides types), tested without a network.
//
// Safety: only results of vmaps.* tools are used. A web page that happens to contain a ```vleads block must never turn into a card
// (the card would show attacker-written phone numbers and links as if Vmaps had found them).
import type { AgentMsg } from "./types.ts";

export type CardBlock = { kind: "vmap" | "vleads" | "vshop" | "vhandoff"; block: string };

const FENCE = /```(vmap|vleads|vshop|vhandoff)\n([\s\S]*?)\n```/g;
const isVmapsTool = (name: string) => /^vmaps[._]{1,2}[a-z_]+$/i.test(name.replace(/__/g, "."));
// only shop.show draws the shopping card: its block is built on the server from checked data (a web page can never make one)
const isShopTool = (name: string) => /^shop[._]{1,2}show$/i.test(name.replace(/__/g, "."));
// only handoff.link draws the Open & pay card: its link is built and verified by code
const isHandoffTool = (name: string) => /^handoff[._]{1,2}link$/i.test(name.replace(/__/g, "."));

/** The newest map card and the newest lead card made by Vmaps tools in this run. */
export function extractCards(messages: AgentMsg[]): CardBlock[] {
  const owner = new Map<string, string>();
  for (const m of messages) for (const b of m.content) if (b.type === "tool_use") owner.set(b.id, b.name);
  const last: Partial<Record<"vmap" | "vleads" | "vshop" | "vhandoff", string>> = {};
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type !== "tool_result" || b.isError) continue;
      const tool = owner.get(b.toolUseId);
      if (!tool || !(isVmapsTool(tool) || isShopTool(tool) || isHandoffTool(tool))) continue;
      for (const f of b.content.matchAll(FENCE)) {
        if ((f[1] === "vshop") !== isShopTool(tool)) continue; // each tool family may only make its own kind of card
        if ((f[1] === "vhandoff") !== isHandoffTool(tool)) continue;
        try { JSON.parse(f[2]); } catch { continue; } // a cut or damaged block is never shown
        last[f[1] as "vmap" | "vleads" | "vshop" | "vhandoff"] = f[0];
      }
    }
  }
  const out: CardBlock[] = [];
  if (last.vmap) out.push({ kind: "vmap", block: last.vmap });
  if (last.vleads) out.push({ kind: "vleads", block: last.vleads });
  if (last.vshop) out.push({ kind: "vshop", block: last.vshop });
  if (last.vhandoff) out.push({ kind: "vhandoff", block: last.vhandoff });
  return out;
}

/** The final answer, plus the map / lead cards the model did not copy itself (a kind that is already in the answer is never doubled). */
export function attachCards(text: string, messages: AgentMsg[]): string {
  const cards = extractCards(messages).filter((c) => !new RegExp("```" + c.kind + "\\n").test(text));
  if (!cards.length) return text;
  const base = text.trim();
  return [base, ...cards.map((c) => c.block)].filter(Boolean).join("\n\n");
}
