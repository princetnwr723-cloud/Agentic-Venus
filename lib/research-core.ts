// Proactive read-only research. PURE (tested with node --test).
// Every morning the agent looks through the owner's mail, calendar and leads and the topics they follow, and comes back with a short list of
// suggestions. The run is READ-ONLY: it is only offered tools that look, search and read, and the gate blocks every write.
// The owner then says yes to a suggestion and only THEN something is done (a normal run, with the usual approval cards).

export type Sources = { gmail: boolean; calendar: boolean; leads: boolean; web: boolean };
export type ResearchSettings = {
  enabled: boolean; chatId: string; tz: string; /** local hour 0-23 when the research starts */ hour: number;
  sources: Sources; /** things to keep an eye on on the web (a competitor, a topic, a place) */ topics: string[];
  lastDay: string; last?: { runId: string; day: string; settled: boolean; temps?: string[] } | null;
};
export const DEFAULT_RESEARCH: ResearchSettings = { enabled: false, chatId: "", tz: "UTC", hour: 7, sources: { gmail: true, calendar: true, leads: true, web: true }, topics: [], lastDay: "", last: null };

export const validTz = (tz: unknown): string => {
  const t = String(tz ?? "").trim();
  if (!t || t.length > 60) return "UTC";
  try { new Intl.DateTimeFormat("en-US", { timeZone: t }); return t; } catch { return "UTC"; }
};
const clean = (s: unknown, n: number) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);

export function cleanSettings(raw: unknown, prev: ResearchSettings = DEFAULT_RESEARCH): ResearchSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const src = (r.sources && typeof r.sources === "object" ? r.sources : {}) as Record<string, unknown>;
  const topics = (Array.isArray(r.topics) ? r.topics : prev.topics).map((t) => clean(t, 120)).filter(Boolean).slice(0, 8);
  const hour = Number.isFinite(Number(r.hour)) ? Math.min(23, Math.max(0, Math.floor(Number(r.hour)))) : prev.hour;
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : prev.enabled,
    chatId: /^[A-Za-z0-9_-]{4,160}$/.test(String(r.chatId ?? "")) ? String(r.chatId) : prev.chatId,
    tz: "tz" in r ? validTz(r.tz) : prev.tz, hour,
    sources: { gmail: src.gmail !== false && (src.gmail === true || prev.sources.gmail), calendar: src.calendar !== false && (src.calendar === true || prev.sources.calendar), leads: src.leads !== false && (src.leads === true || prev.sources.leads), web: src.web !== false && (src.web === true || prev.sources.web) },
    topics, lastDay: prev.lastDay, last: prev.last ?? null,
  };
}

/** The owner's local date (YYYY-MM-DD) and hour at this moment. */
export function localParts(now: number, tz: string): { day: string; hour: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: validTz(tz), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

/** Due once per local day, from the chosen hour on, only when switched on and a chat is chosen. A missed start (server was down) still runs later the same day. */
export function isDue(s: ResearchSettings, now: number): boolean {
  if (!s.enabled || !s.chatId) return false;
  const l = localParts(now, s.tz);
  return l.day !== s.lastDay && l.hour >= s.hour;
}

export function buildTask(s: ResearchSettings, now: number): string {
  const day = localParts(now, s.tz).day;
  const parts: string[] = [];
  if (s.sources.gmail) parts.push("MAIL: search the last 24 hours (for example 'is:unread newer_than:1d' and 'newer_than:1d -category:promotions'). Read what looks important. Find messages that wait for an answer, deadlines, invoices, anything from a customer or a lead.");
  if (s.sources.calendar) parts.push("CALENDAR: show today and tomorrow. Find meetings that need preparation, clashes, a day with no free time, and meetings with someone from the mail above.");
  if (s.sources.leads) parts.push("LEADS: look at the owner's saved leads, lead lists and replies you can find with your tools. Find leads that were contacted and have not answered, and replies that are waiting.");
  if (s.sources.web && s.topics.length) parts.push(`WEB: check what is new today on these topics, with sources: ${s.topics.map((t) => `"${t}"`).join(", ")}.`);
  return [
    `MORNING RESEARCH for ${day} (read-only).`,
    "You are preparing the owner's day. Look through the sources below with your read tools only. You cannot send, reply, draft, post, create or change anything, and nobody is available to answer questions: do not ask any.",
    ...parts,
    "",
    "Finish with ONE list of at most 7 suggestions, most important first, in exactly this format, one block per suggestion, nothing before or after:",
    "SUGGESTION: <short title>",
    "WHY: <one sentence with the concrete fact: who, what, when>",
    "DO: <one sentence the owner can answer 'yes' to, as a clear instruction for you>",
    "SOURCE: <mail subject, meeting title, lead name or link>",
    "",
    "Rules: never invent a fact, name, address or number; every suggestion must come from something you really read. If a source is not connected or empty, skip it silently. If there is nothing worth the owner's time, answer with exactly: SUGGESTION: Nothing needs you today.",
  ].join("\n");
}

export type Suggestion = { title: string; why: string; doText: string; source: string };

export function parseSuggestions(text: string): Suggestion[] {
  const out: Suggestion[] = [];
  const blocks = String(text ?? "").split(/^\s*SUGGESTION:\s*/im).slice(1);
  for (const b of blocks.slice(0, 7)) {
    const lines = b.split(/\r?\n/);
    const title = clean(lines[0], 120);
    const grab = (k: string) => clean(new RegExp(`^\\s*${k}:\\s*(.+)$`, "im").exec(b)?.[1], 300);
    if (!title) continue;
    out.push({ title, why: grab("WHY"), doText: grab("DO"), source: grab("SOURCE") });
  }
  return out;
}

export const isEmptyDay = (s: Suggestion[]) => s.length === 0 || (s.length === 1 && /^nothing needs you/i.test(s[0].title));

export function digestText(s: Suggestion[], day: string): string {
  if (isEmptyDay(s)) return `🔎 Morning research ${day}: nothing needs you today.`;
  return `🔎 Morning research ${day}: ${s.length} suggestion${s.length > 1 ? "s" : ""}\n` + s.map((x, i) => `${i + 1}. ${x.title}${x.why ? ` — ${x.why}` : ""}`).join("\n") + "\nOpen Control Center → Research to approve one.";
}
