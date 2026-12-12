// The tool chips of a finished run ("✓ Firecrawl → 3 pricing pages crawled") must reach the chat even when the model
// does not write a ```vrun block itself. They are built from the tool calls that REALLY ran in this run (never from model text),
// so a chip can only exist for a tool that was called. If the model wrote its own ```vrun block, that one is kept.
// Pure code: tested without a network.
import type { AgentMsg } from "./types.ts";
import { attachRunBlock, type Call } from "../rich-feed.ts";

// calls that never ran (wrong name, too many in one step, bad JSON) are noise, not work
const NOT_WORK = /^(Unknown tool|Not run:|The arguments of|Your answer was cut off)/;

/** Every tool call of the run with its result, in the order it was made. */
export function callsOf(messages: AgentMsg[]): Call[] {
  const results = new Map<string, { text: string; err: boolean }>();
  for (const m of messages) for (const b of m.content) if (b.type === "tool_result") results.set(b.toolUseId, { text: b.content, err: Boolean(b.isError) });
  const out: Call[] = [];
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type !== "tool_use") continue;
      const r = results.get(b.id);
      if (!r || NOT_WORK.test(r.text)) continue;
      out.push({ name: b.name, input: b.input, ok: !r.err, text: r.text });
    }
  }
  return out;
}

/** The final answer with the tool chips under its first paragraph. A run that used no real tool leaves the answer untouched. */
export function attachRun(text: string, messages: AgentMsg[]): string {
  if (!String(text ?? "").trim()) return text;
  return attachRunBlock(text, callsOf(messages));
}
