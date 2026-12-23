// Fast normal agent: the same principles that made Venus Dive / the cloud computer fast,
// applied to the chat coworker loop. PURE (tested with node --test), no network, no state.
//
// 1. Light payload: a small lookup does not carry the whole tool catalog and every prompt
//    section. Only relevant tools are offered; tools.search / composio.search stay as the
//    escape hatch to everything else (the 2,500 Composio tools are reached through them,
//    never dumped into the prompt).
// 2. Batching: independent READ tools run together (see isParallelSafe); writes never do,
//    so send/delete/pay approval order is untouched.
// 3. Latest instruction wins: worker.ts aborts the in-flight model call when the owner
//    redirects or stops, instead of waiting for a stale answer (loop.ts handles "steered").

export type TaskKind = "lookup" | "simple" | "standard" | "heavy";

const LOOKUP = /\b(price|rate|subscriber|followers?|views?|score|weather|mausam|kitna|kitne|kab|when|who|kaun|kya hai|what is|capital|population|age|height|rating|status|check karo|batao|tell me|search|dhund|find out|latest|news|scorecard|result)\b/i;
const HEAVY = /\b(video|website|app banao|build|code|repo|research|report|analyse|analyze|compare|comparison|plan banao|strategy|deck|presentation|spreadsheet|invoice.*(sab|all)|sab.*(check|bhej)|every|all of|poora|complete audit|migrate|refactor)\b/i;
const WRITE_HINT = /\b(send|bhej|post|publish|delete|hatao|pay|payment|book|order|create|banao|likho|write|reply|forward|schedule|remind|upload|push|merge)\b/i;

/** How big is this job? Small jobs get a small payload and a short answer cap. */
export function classifyTask(task: string): TaskKind {
  const t = String(task ?? "").trim();
  if (!t) return "simple";
  if (HEAVY.test(t) || t.length > 900) return "heavy";
  if (t.length <= 220 && LOOKUP.test(t) && !WRITE_HINT.test(t)) return "lookup";
  if (t.length <= 320) return "simple";
  return "standard";
}

export type FastBudget = { maxTools: number; maxTokens: number; toolOutputChars: number; historyMsgs: number; historyChars: number };
export const FAST_BUDGET: Record<TaskKind, FastBudget> = {
  lookup: { maxTools: 30, maxTokens: 2048, toolOutputChars: 6000, historyMsgs: 4, historyChars: 600 },
  simple: { maxTools: 56, maxTokens: 4096, toolOutputChars: 8000, historyMsgs: 8, historyChars: 900 },
  standard: { maxTools: 110, maxTokens: 8192, toolOutputChars: 12000, historyMsgs: 14, historyChars: 1500 },
  heavy: { maxTools: 400, maxTokens: 8192, toolOutputChars: 12000, historyMsgs: 14, historyChars: 1500 },
};

/** Always offered: the fast fact routes, the evidence check, and the escape hatches to every other tool. */
const CORE = /^(web\.search|web\.read|weather\.|wiki\.|currency\.|verify\.|tools\.search|composio\.search|composio\.run|composio\.apps|composio\.connect|recall\.|plan\.(set|done|status)|browser\.run|handoff\.link)$/;

// Task words (English + Hinglish) -> tool-name fragments that job needs.
const GROUPS: Array<[RegExp, RegExp]> = [
  [/\b(email|mail|inbox|gmail|message bhej|reply|forward)\b/i, /^(mail|gmail|identity|email|composio_gmail|composio_outlook)/],
  [/\b(calendar|meeting|schedule|event|reminder|yaad dila|appointment)\b/i, /^(calendar|meeting|routine|composio_googlecalendar|composio_calendly)/],
  [/\b(file|folder|document|pdf|sheet|excel|csv|download|upload)\b/i, /^(file|attachments|office|composio_googledrive|composio_googlesheets|composio_notion)/],
  [/\b(github|repo|code|pull request|\bpr\b|issue|commit|push)\b/i, /^(github|repo|composio_github)/],
  [/\b(shop|buy|kharid|order|price compare|product|amazon|flipkart)\b/i, /^(shop|handoff)\./],
  [/\b(flight|flights|hotel|hotels|train|trains|ticket|tickets|book|booking|fare)\b/i, /^(handoff|browser|web)\./],
  [/\b(video|reel|youtube|clip|film)\b/i, /^video\./],
  [/\b(post|tweet|instagram|facebook|social|comment|dm)\b/i, /^social\./],
  [/\b(browser|website|site|login|form|kholo|open karo)\b/i, /^(browser|pc)\./],
  [/\b(routine|roz|daily|har din|every day|autopilot)\b/i, /^(routine|mission)/],
  [/\b(memory|yaad|remember|note)\b/i, /^(recall|learning|memory)/],
  [/\b(call|phone|voice|bolke|sunao)\b/i, /^voice/],
  [/\b(map|route|distance|near|paas|location|jagah)\b/i, /^vmaps\./],
  [/\b(slack|notion|hubspot|stripe|sheets|drive|whatsapp|telegram|discord)\b/i, /^composio_/],
];

const wordsOf = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

/**
 * The tools this job actually needs, best first, capped by kind. Scoring: core tools always,
 * then group matches for the task's words, then plain word overlap with name+description.
 * Heavy jobs keep everything. The model can still reach any other tool via tools.search /
 * composio.search, so trimming the list never removes a capability, only prompt weight.
 */
export function selectTools<T extends { name: string; description?: string }>(tools: T[], task: string, kind: TaskKind, connectedApps: string[] = []): T[] {
  const cap = FAST_BUDGET[kind].maxTools;
  if (tools.length <= cap) return tools;
  const taskWords = wordsOf(task);
  const groupRes = GROUPS.filter(([re]) => re.test(task)).map(([, toolRe]) => toolRe);
  const scored = tools.map((t, i) => {
    let score = 0;
    if (CORE.test(t.name)) score += 100;
    if (groupRes.some((re) => re.test(t.name))) score += 60;
    const hay = wordsOf(`${t.name.replace(/[._]/g, " ")} ${t.description ?? ""}`);
    for (const w of taskWords) if (hay.has(w)) score += 4;
    // a CONNECTED app's tools are offered before generic ones (connected first); an app that
    // is not connected stays deprioritised so the light payload is not spent on it
    if (t.name.startsWith("composio_")) {
      const src = t.name.slice(0, t.name.indexOf("."));
      const app = src.slice("composio_".length);
      if (connectedApps.some((a) => a.replace(/[^a-z0-9]/g, "") === app)) score += 25;
      else if (score < 60) score -= 8;
    }
    return { t, i, score };
  });
  const keep = new Set(scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, cap).map((x) => x.t.name));
  return tools.filter((t) => keep.has(t.name)); // original order: stable prompt, better cache hits
}

/** Which big prompt sections this job needs. A price lookup does not carry the shopping/artifact manuals. */
export function promptSections(task: string, kind: TaskKind): { artifact: boolean; feed: boolean; shop: boolean } {
  const t = String(task ?? "");
  return {
    artifact: kind === "heavy" || /\b(website|web ?app|landing|dashboard|game|deck|presentation|slides|calculator|tracker|tool banao|page banao|artifact)\b/i.test(t),
    feed: kind === "standard" || kind === "heavy" || /\b(compare|research|report|inbox|leads|competitor|prices|check karo sab|sab check)\b/i.test(t),
    shop: /\b(shop|buy|kharid|order|product|headphones|phone under|under ₹|under rs|budget me|best .* under)\b/i.test(t),
  };
}

// Read tools that must still run one at a time: they drive a shared screen/session, or wait on a human.
const STATEFUL = /(browser|computer|terminal|takeover|login|session|tab|dive|pc\.|screen|click|type)/i;

/**
 * Independent reads run together in one step (email + calendar + search at once, like the
 * cloud computer batching clicks). Anything that writes, drives a screen, or is not
 * clearly read-only keeps strict order, so approvals and safety are unchanged.
 */
export function isParallelSafe(name: string, risk: string | undefined): boolean {
  return risk === "read" && !STATEFUL.test(name);
}

/** Payload size in chars (system + tool defs), for the before/after benchmark. */
export function payloadChars(system: string, tools: Array<{ name: string; description?: string; schema?: unknown }>): number {
  return system.length + tools.reduce((n, t) => n + t.name.length + (t.description?.length ?? 0) + JSON.stringify(t.schema ?? {}).length, 0);
}
