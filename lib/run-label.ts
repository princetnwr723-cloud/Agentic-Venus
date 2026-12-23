// Turns whatever the agent is really doing (internal step texts, tool names, product names) into ONE short, plain
// sentence for the chat's run bar: "Searching the web", "Writing the answer", "Working with email" ...
// Raw tool ids, urls, json and error traces are never shown: they are replaced by a readable phrase.
import { toolLabel } from "@/lib/agent/friendly";
import { cleanStepLine } from "@/lib/browser-stability-core";

export type RunKind = "command" | "write" | "read" | "search" | "think" | "team" | "work";

/** What the bar says while it is going on. */
export const NOW: Record<RunKind, string> = {
  command: "Running a command",
  write: "Writing a file",
  read: "Reading a file",
  search: "Searching the web",
  think: "Thinking",
  team: "Team is working",
  work: "Working",
};

/** What a row in the opened list says once that part is over. */
export const DONE: Record<RunKind, string> = {
  command: "Ran a command",
  write: "Wrote a file",
  read: "Read a file",
  search: "Searched the web",
  think: "Thought it through",
  team: "Team worked on it",
  work: "Worked on it",
};

/** Picks the generic kind from who owns the work and the (internal) text of its current step. */
export function kindOf(owner: string | undefined, text: string | undefined): RunKind {
  const o = owner ?? "";
  if (o === "team" || o === "collab") return "team";
  if (o === "venus" || o === "recipe" || o === "connect") return "work";
  if (o === "pc" || o === "code" || o === "repo" || o === "deploy") return "command";
  const t = (text ?? "").toLowerCase();
  if (/command|terminal|shell|npm|install|clone|deploy|build|computer|sandbox|chala|chalu|\brun\b/.test(t)) return "command";
  if (/writ|likh|edit|updat|creat|draft|push|save/.test(t)) return "write";
  if (/\bread|padh/.test(t)) return "read";
  if (/search|dhund|browse|google|\bweb\b/.test(t)) return "search";
  if (/think|plan|samajh|understand|intent|dekh/.test(t)) return "think";
  return "work";
}

const TECHNICAL = /request_id|<\/?[a-z][^>]*>|\{.*\}|https?:\/\/|\bat\s+\S+\.(ts|js):\d+|\b[45]\d\d\b\s*[:(]|stack|undefined|\[object|NaN/i;
const strip = (s: string) => s.replace(/\p{Extended_Pictographic}|[\uFE0F\u200D▶▸✓]/gu, "").replace(/\s+/g, " ").trim();

/** The kind (for the icon) of a readable tool phrase such as "Searching the web". */
function kindOfLine(line: string): RunKind {
  const t = line.toLowerCase();
  if (/search/.test(t)) return "search";
  if (/writ|making your file|preparing a post/.test(t)) return "write";
  if (/reading|checking the website/.test(t)) return "read";
  if (/command|terminal|browser|github/.test(t)) return "command";
  if (/thinking|planning|understand/.test(t)) return "think";
  return "work";
}

/**
 * ONE plain sentence for what is happening right now, plus its kind.
 * `text` is the step text the app or the server agent wrote (it may be a tool id, a long note or Hinglish).
 */
export function describeStep(owner: string | undefined, text: string | undefined): { kind: RunKind; line: string } {
  const raw = strip(text ?? "");
  const o = owner ?? "";
  if (!raw) return { kind: kindOf(o, ""), line: NOW[kindOf(o, "")] };
  // "Running web.search..." -> "Searching the web"
  const run = /^running\s+(.+?)\s*(?:…|\.\.\.)?$/i.exec(raw);
  if (run) { const line = toolLabel(run[1]); return { kind: kindOfLine(line), line }; }
  // a bare tool id from the server agent ("web.search", "gmail_send") -> readable phrase
  if (/^[a-z][\w-]*([._:/][\w-]+)+$/i.test(raw) || /^[a-z]+_[a-z_]+$/.test(raw)) { const line = toolLabel(raw); return { kind: kindOfLine(line), line }; }
  const kind = kindOf(o, raw);
  if (TECHNICAL.test(raw)) return { kind, line: NOW[kind] };
  // Internal lines ([12] element numbers, install logs) become a plain phrase.
  const cleaned = cleanStepLine(raw);
  if (!cleaned) return { kind, line: NOW[kind] };
  const line = cleaned.replace(/\s*\((?:from a keyword|keyword)[^)]*\)/i, "").slice(0, 220);
  return { kind, line: line || NOW[kind] };
}
