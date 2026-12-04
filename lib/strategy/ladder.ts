// STEP 2+3 for EVERY kind of task: which routes can do this job with the tools the agent REALLY has right now, how fast and how
// accurate is each, and in which order should they be tried. Same flow for leads, research, mail / WhatsApp / SMS, reminders and
// routines, documents and decks, quick lookups, meetings and calls. The owner's connected services are looked at first, the live
// computer last (slow) unless the job truly needs a real screen. Pure code, no model.
// Observed speed and success per route (see stats.ts) change the numbers, so the agent learns what is fast AND accurate on this install.
import { localSearchIntent } from "../vmaps/leads.ts";
import type { Profile } from "./profile.ts";

export type KindId = "collect" | "research" | "message" | "schedule" | "document" | "lookup" | "meeting" | "call" | "service";
export type RungStat = { ok: number; fail: number; ms?: number; runs?: number };
export type RungStats = Record<string, RungStat>;
export type LadderAvail = { tools: string[]; hasComputer: boolean };
export type Rung = { id: string; label: string; tools: string[]; speed: number; accuracy: number; fit: number; score: number; good: boolean; why: string; how: string };
export type Ladder = { kind: KindId; title: string; rungs: Rung[]; primary: Rung; skipped: Array<{ id: string; why: string }>; loginJob: boolean };

type Ctx = { p: Profile; t: string; loginJob: boolean; site: boolean; local: boolean; recurring: boolean; event: boolean; reminder: boolean; tools: string[] };
type Def = { id: string; label: string; kinds: KindId[]; match: RegExp; speed: number; accuracy: number; fit: (c: Ctx) => number; why: string; how: string };

const LOGIN = /\b(login|log in|sign ?in|signed in|logged in|password|captcha|fill (?:the |a )?form|submit (?:the )?form|download|install|terminal|desktop|screenshot|my account)\b/i;
const NAMED_SITE = /\b(linkedin|instagram|facebook|twitter|tiktok|youtube|reddit|google maps|justdial|indiamart|sulekha|amazon|flipkart|zomato|swiggy|yelp|tripadvisor|crunchbase|apollo|glassdoor|naukri|upwork)\b/i;
const RECURRING = /\b(every|daily|weekly|monthly|hourly|roz|rozana|har\s?(?:din|subah|shaam|raat|hafte|mahine|\w+var)|each (?:day|week|month|morning)|cron|repeat\w*)\b/i;
const EVENT = /\b(meeting|appointment|invite|calendar|event|book|slot|free time|reschedule|move|cancel|milna|mulakat)\b/i;
const REMINDER = /\b(remind\w*|yaad|alarm|notify me|alert me)\b/i;
const rx = (s: string) => new RegExp(s, "i");
const say = (c: Ctx, re: RegExp) => re.test(c.t);

const DEFS: Def[] = [
  // ---- collect (leads, lists, scraping) ----
  { id: "apify", label: "Apify (your connected scrapers)", kinds: ["collect", "research"], match: /^(mcp|api|oauth)_apify/i, speed: 0.9, accuracy: 0.85,
    fit: (c) => (c.loginJob ? 0 : c.site ? 1 : c.p.needs.list ? 0.9 : 0.5), why: "ready-made scrapers: fast, structured rows",
    how: "find the right Actor with the Apify search tool (maps / contact-info / site scraper), run it, read its dataset rows" },
  { id: "vmaps", label: "vmaps (local places and leads, free)", kinds: ["collect"], match: /^vmaps\.(find|leads|nearby)/, speed: 0.55, accuracy: 0.8,
    fit: (c) => (c.local && !c.site && !c.loginJob ? 1 : 0), why: "local businesses with phone / website / address from the map",
    how: "vmaps.leads (or vmaps.find) with the business type and the place; then scout.read each website to add the e-mail" },
  { id: "scout", label: "Scout (hidden fast browser, no computer)", kinds: ["collect", "research"], match: /^scout\./, speed: 0.8, accuracy: 0.7,
    fit: (c) => (c.loginJob ? 0 : c.site ? 0.5 : 0.8), why: "reads up to 8 public pages at once; finds e-mails and phones on them",
    how: "web.search to find the pages, then scout.read up to 8 pages per call (contact / about pages hold the e-mail and phone)" },
  { id: "search-api", label: "Connected search / crawl service", kinds: ["collect", "research"], match: /^(mcp|api)_(firecrawl|exa|tavily|jina|brave|serper|serpapi|perplexity)/i, speed: 0.85, accuracy: 0.75,
    fit: (c) => (c.loginJob ? 0 : 0.9), why: "the owner's own search / crawl service", how: "use its search and scrape tools first, they return clean text" },
  { id: "web", label: "web.search + web.read", kinds: ["collect", "research", "lookup"], match: /^web\.(search|read)/, speed: 0.7, accuracy: 0.5,
    fit: (c) => (c.loginJob ? 0 : 0.6), why: "finds pages quickly; only as accurate as what it opens", how: "web.search, then web.read the best pages and quote only what you read" },
  // ---- the owner's own connected service named in the command (any kind) ----
  { id: "connected", label: "Connected service named in your command", kinds: ["collect", "research", "message", "schedule", "document", "lookup", "meeting", "call", "service"], match: /^(mcp|api|oauth)_(?!apify|firecrawl|exa|tavily|jina|brave|serper|serpapi|perplexity)/i, speed: 0.85, accuracy: 0.9,
    fit: (c) => c.tools.some((n) => { const id = /^(?:mcp|api|oauth)_([a-z0-9]+)/i.exec(n)?.[1]?.toLowerCase(); return Boolean(id && id.length > 2 && c.t.toLowerCase().replace(/[^a-z0-9 ]/g, "").includes(id)); }) ? 1 : 0,
    why: "you connected it for exactly this", how: "use ITS tools (the mcp_*, api_*, oauth_* groups) before anything else" },
  // ---- message ----
  { id: "gmail", label: "Gmail (your account)", kinds: ["message"], match: /^gmail\./, speed: 0.9, accuracy: 0.9,
    fit: (c) => (say(c, /\bgmail\b/i) ? 1 : say(c, /\b(e-?mails?|mails?|inbox)\b/i) ? 0.95 : 0), why: "sends / reads from your own Gmail", how: "gmail.search / gmail.read / gmail.draft / gmail.reply / gmail.send (gmail.send_many for many people)" },
  { id: "mail", label: "mail.* (the agent's own mail sender)", kinds: ["message"], match: /^(mail|email)\./, speed: 0.9, accuracy: 0.85,
    fit: (c) => (say(c, /\b(e-?mails?|mails?)\b/i) ? 0.8 : 0), why: "sends through the mail account set up for the agent", how: "mail.send / mail.send_many (email.send for one)" },
  { id: "whatsapp", label: "WhatsApp", kinds: ["message"], match: /^whatsapp\./, speed: 0.9, accuracy: 0.85, fit: (c) => (say(c, /\bwhats ?app\b/i) ? 1 : 0), why: "WhatsApp is connected", how: "whatsapp.send / whatsapp.send_many" },
  { id: "sms", label: "SMS", kinds: ["message"], match: /^sms\./, speed: 0.9, accuracy: 0.85, fit: (c) => (say(c, /\b(sms|text message|text him|text her)\b/i) ? 1 : 0), why: "SMS is connected", how: "sms.send / sms.send_many" },
  { id: "telegram", label: "Telegram", kinds: ["message"], match: /^telegram\./, speed: 0.9, accuracy: 0.85, fit: (c) => (say(c, /\btelegram\b/i) ? 1 : 0), why: "Telegram is connected", how: "telegram.send" },
  { id: "slack", label: "Slack", kinds: ["message"], match: /^slackbot\./, speed: 0.9, accuracy: 0.85, fit: (c) => (say(c, /\bslack\b/i) ? 1 : 0), why: "Slack is connected", how: "slackbot.send" },
  { id: "identity", label: "The agent's own inbox", kinds: ["message"], match: /^identity\./, speed: 0.6, accuracy: 0.7, fit: (c) => (say(c, /\b(sign ?up|verification|otp|confirm(?:ation)? (?:mail|email|link)|wait for (?:the )?(?:mail|email))\b/i) ? 0.9 : 0), why: "needed to receive sign-up / verification mail", how: "identity.inbox, identity.wait_for_mail, identity.read_mail" },
  // ---- schedule ----
  { id: "routine", label: "routine.* (repeat automatically)", kinds: ["schedule"], match: /^routine\./, speed: 0.9, accuracy: 0.9, fit: (c) => (c.recurring ? 1 : c.reminder ? 0.5 : 0.2), why: "runs by itself on a schedule, even when the tab is closed", how: "routine.create with a clear schedule and the exact task text; routine.list to confirm it exists" },
  { id: "calendar", label: "calendar.* (events and invites)", kinds: ["schedule", "meeting"], match: /^calendar\./, speed: 0.95, accuracy: 0.9, fit: (c) => (c.event ? 1 : c.reminder && !c.recurring ? 0.6 : 0.3), why: "creates, moves and checks real calendar events", how: "calendar.free to find a slot, calendar.create / calendar.move / calendar.invite, calendar.show to confirm" },
  { id: "brief", label: "brief.* (daily brief and wake-ups)", kinds: ["schedule"], match: /^brief\./, speed: 0.8, accuracy: 0.8, fit: (c) => (say(c, /\b(brief|wake|morning summary|good morning)\b/i) ? 0.9 : 0), why: "the owner's brief and wake-ups", how: "brief.setup / brief.wake / brief.status" },
  // ---- document ----
  { id: "deck", label: "deck.* (presentations)", kinds: ["document"], match: /^deck\./, speed: 0.7, accuracy: 0.75, fit: (c) => (c.p.needs.deck ? 1 : 0), why: "designs the presentation and saves it in Decks", how: "deck.create (then deck.update for changes), never code or a website" },
  { id: "file", label: "file.* (pdf, docx, xlsx, csv, zip)", kinds: ["document"], match: /^file\./, speed: 0.85, accuracy: 0.9, fit: (c) => (c.p.fileKinds.length || say(c, /\b(report|document|invoice|proposal|spreadsheet|sheet|pdf|word|excel|csv)\b/i) ? 0.95 : 0.3), why: "builds a real file and checks it", how: "file.pdf / file.docx / file.xlsx / file.csv / file.zip; then files.read to confirm it opens and holds the content" },
  { id: "notion", label: "Notion", kinds: ["document"], match: /^notion\./, speed: 0.8, accuracy: 0.85, fit: (c) => (say(c, /\bnotion\b/i) ? 1 : 0), why: "Notion is connected", how: "notion.search then notion.create_page" },
  { id: "site", label: "site.* (publish a page)", kinds: ["document"], match: /^site\./, speed: 0.75, accuracy: 0.8, fit: (c) => (say(c, /\b(publish|host|put online|go live)\b/i) ? 0.9 : 0), why: "publishes a page and returns its link", how: "site.publish, then site.list to confirm the link" },
  // ---- lookup (one quick fact) ----
  { id: "weather", label: "weather.now", kinds: ["lookup"], match: /^weather\./, speed: 0.95, accuracy: 0.9, fit: (c) => (say(c, /\b(weather|mausam|temperature|forecast|rain|barish|humidity)\b/i) ? 1 : 0), why: "exact current weather", how: "weather.now with the place" },
  { id: "currency", label: "currency.convert", kinds: ["lookup"], match: /^currency\./, speed: 0.95, accuracy: 0.9, fit: (c) => (say(c, /\b(currency|exchange rate|convert|usd|inr|eur|gbp|dollar|rupee|rupees)\b/i) ? 1 : 0), why: "exact conversion, never guessed", how: "currency.convert with amount, from and to" },
  { id: "wiki", label: "wiki.summary", kinds: ["lookup"], match: /^wiki\./, speed: 0.9, accuracy: 0.8, fit: (c) => (say(c, /\b(wiki\w*|who is|who was|what is|kaun hai|kya hai)\b/i) ? 0.85 : 0), why: "a sourced summary", how: "wiki.summary for the topic" },
  { id: "rss", label: "rss.read", kinds: ["lookup"], match: /^rss\./, speed: 0.9, accuracy: 0.7, fit: (c) => (say(c, /\b(rss|feed|headlines)\b/i) ? 0.85 : 0), why: "reads a feed directly", how: "rss.read with the feed address" },
  // ---- meeting and call ----
  { id: "meeting", label: "meeting.* (notetaker)", kinds: ["meeting"], match: /^meeting\./, speed: 0.85, accuracy: 0.85, fit: (c) => (say(c, /\b(meeting|transcript|minutes|notes|zoom|google meet|teams)\b/i) ? 1 : 0), why: "joins, records and summarises meetings", how: "meeting.upcoming / meeting.join / meeting.notes / meeting.transcript" },
  { id: "voice", label: "voice.* (phone calls)", kinds: ["call"], match: /^voice\./, speed: 0.8, accuracy: 0.8, fit: () => 1, why: "real phone calls", how: "voice.status first, then voice.call / voice.call_me" },
  // ---- the live computer: last, unless a real screen is the only way ----
  { id: "pc", label: "Live computer (slow, real screen)", kinds: ["collect", "research", "message", "schedule", "document", "lookup", "meeting", "call", "service"], match: /^pc\./, speed: 0.2, accuracy: 0.65,
    fit: (c) => (c.loginJob ? 1 : 0.35), why: "works for anything, but slow", how: "use the computer only for the part that needs a real screen (sign-in, form, download)" },
];

const TITLE: Record<KindId, string> = { collect: "collecting leads / a list", research: "research and fresh facts", message: "sending / reading messages", schedule: "reminders, routines and calendar", document: "making a document, file or deck", lookup: "a quick fact", meeting: "meetings", call: "a phone call", service: "work in your connected service" };
const CLOSE: Record<KindId, string> = {
  collect: "Collect the requested number of rows, drop duplicates, then run verify.leads. Report only rows that passed; if fewer pass, say how many and why.",
  research: "Open the pages you quote. Give each fresh fact its source link; run verify.facts for the important ones.",
  message: "Say \"sent\" only after the tool result confirms it (id / link). For many people use the send_many tool once, not a loop.",
  schedule: "Say \"scheduled\" only after the list / show tool confirms the entry exists, with the exact time and time zone.",
  document: "Check the file exists and opens with the requested content (name, size, rows or pages) before you say it is ready.",
  lookup: "Quote the value the tool returned. Never answer a number from memory.",
  meeting: "Report only what the notes / transcript tools returned.",
  call: "Check the voice settings first; say the call happened only after the tool confirms it.",
  service: "Read before you write. Say a change is done only after the service's own tool result confirms it; quote ids and numbers exactly as returned.",
};

/** Which kinds of work does this command contain? (a command can contain several) */
export function kindsOf(p: Profile): KindId[] {
  const t = p.text;
  const out: KindId[] = [];
  const collect = p.needs.list || p.quota >= 3 || (/\b(scrape|scraping|crawl|crawler|extract|database)\b/i.test(t) && !p.needs.compute);
  if (collect) out.push("collect");
  if (!collect && !p.needs.code && !p.needs.video && !p.needs.deck && !p.needs.compute && (p.needs.live || /\b(research|compare|comparison|competitors?|analy[sz]e|find out|look ?up|investigate|pata (?:kar|lagao)|study|reviews?|trends?|market)\b/i.test(t))) out.push("research");
  if (p.needs.message && /\b(send|bhej\w*|reply|forward|draft|write)\b/i.test(t)) out.push("message");
  if (RECURRING.test(t) || REMINDER.test(t) || /\b(schedule|calendar|appointment|invite|free time|reschedule)\b/i.test(t)) out.push("schedule");
  if (p.needs.deck || p.needs.file || /\b(make|create|banao|bana do|generate|export|prepare)\b[\s\S]{0,30}\b(report|document|doc|invoice|proposal|spreadsheet|sheet|pdf|word|excel|csv)\b/i.test(t)) out.push("document");
  if (/\b(weather|mausam|exchange rate|currency|rss|headlines|wikipedia|who is|who was)\b/i.test(t) && !collect) out.push("lookup");
  if (/\b(meeting notes|meeting transcript|minutes of|join (?:the )?meeting|zoom|google meet|notetaker)\b/i.test(t)) out.push("meeting");
  if (/\b(phone call|voice call|call (?:me|him|her|them|this number)|ring (?:him|her|them))\b/i.test(t)) out.push("call");
  if (p.needs.connected && !out.length) out.push("service"); // the owner named one of THEIR connected services
  return out.slice(0, 3);
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
// 1.0 = no data yet (the prior is trusted as it is); falls towards 0.3 for a route that keeps failing, rises to 1.15 for a proven one
const smooth = (s?: RungStat) => { const ok = s?.ok ?? 0, f = s?.fail ?? 0; return clamp(((ok + 3) / (ok + f + 4)) / 0.75, 0.3, 1.15); };
const r2 = (n: number) => Math.round(n * 100) / 100;

export function planLadder(kind: KindId, p: Profile, a: LadderAvail, stats: RungStats = {}): Ladder | null {
  const t = p.text;
  const site = NAMED_SITE.test(t);
  const c: Ctx = { p, t, loginJob: LOGIN.test(t), site, local: !site && localSearchIntent(t.split("\n")[0] ?? t), recurring: RECURRING.test(t), event: EVENT.test(t), reminder: REMINDER.test(t), tools: a.tools };
  const wa = (p.accuracy === "critical" ? 0.7 : p.accuracy === "high" ? 0.6 : 0.5) + (p.writes ? 0.1 : 0); // doing something outside: right matters more than fast
  const skipped: Ladder["skipped"] = [];
  const rungs: Rung[] = [];
  for (const d of DEFS) {
    if (!d.kinds.includes(kind)) continue;
    const have = d.id === "pc" ? [] : a.tools.filter((n) => d.match.test(n));
    if (d.id === "pc" ? !a.hasComputer : !have.length) { if (d.id === "apify" || d.id === "pc") skipped.push({ id: d.id, why: d.id === "pc" ? "no computer connected" : "not connected (connecting it gives the fastest scraping)" }); continue; }
    const fit = d.fit(c);
    if (fit <= 0) { if (d.id === "vmaps") skipped.push({ id: d.id, why: "not a local-places job" }); continue; }
    const st = stats[d.id];
    const obs = st && (st.runs ?? 0) >= 3 && st.ms ? clamp(1 - st.ms / 120000, 0.05, 1) : null;
    const speed = obs === null ? d.speed : 0.5 * d.speed + 0.5 * obs;
    const rel = smooth(st);
    const accuracy = Math.min(1, d.accuracy * (0.5 + 0.5 * Math.min(rel, 1.05)));
    const score = fit * (wa * accuracy + (1 - wa) * speed) * (0.6 + 0.4 * rel);
    rungs.push({ id: d.id, label: d.label, tools: have, speed: r2(speed), accuracy: r2(accuracy), fit, score: Math.round(score * 1000) / 1000, good: speed >= 0.5 && accuracy >= 0.65, why: d.why, how: d.how });
  }
  if (!rungs.length) return null;
  rungs.sort((x, y) => y.score - x.score);
  // "fast AND accurate" goes first; the live computer only goes first when a real screen is required
  const ordered = [...rungs.filter((r) => r.good && r.id !== "pc"), ...rungs.filter((r) => !r.good && r.id !== "pc"), ...rungs.filter((r) => r.id === "pc")];
  if (c.loginJob) ordered.sort((x, y) => (y.id === "pc" ? 1 : 0) - (x.id === "pc" ? 1 : 0));
  return { kind, title: TITLE[kind], rungs: ordered, primary: ordered[0], skipped, loginJob: c.loginJob };
}

export function planLadders(p: Profile, a: LadderAvail, stats: RungStats = {}): Ladder[] {
  return kindsOf(p).map((k) => planLadder(k, p, a, stats)).filter((l): l is Ladder => Boolean(l));
}

/** Which route does this tool belong to (null = none)? Used to learn speed and success per route. */
export function rungOfTool(name: string): string | null {
  for (const d of DEFS) if (d.id !== "pc" && d.match.test(name)) return d.id;
  return /^pc\./.test(name) ? "pc" : null;
}

/** True when a route lighter than the live computer is enough for every part of the command. */
export function lighterThanPc(ls: Ladder[]): boolean {
  return ls.length > 0 && ls.every((l) => !l.loginJob && l.primary.id !== "pc");
}

/** The part of the agent prompt that fixes the order of routes for this command. */
export function ladderPrompt(ls: Ladder[], p: Profile): string {
  if (!ls.length) return "";
  return ls.map((l) => {
    const rows = l.rungs.map((r, i) => `${i + 1}. ${r.label} — speed ${r.speed}, accuracy ${r.accuracy}${i === 0 ? " ← START HERE" : ""}. How: ${r.how}.${r.tools.length ? ` Tools: ${r.tools.slice(0, 5).join(", ")}.` : ""}`);
    const skip = l.skipped.filter((s) => !l.rungs.some((r) => r.id === s.id)).map((s) => `${s.id} (${s.why})`);
    const hasPc = l.rungs.some((r) => r.id === "pc");
    return `\n\nROUTES FOR ${l.title.toUpperCase()} (code compared every route you really have; follow this order):\n${rows.join("\n")}\n` +
      (skip.length ? `- Not usable now: ${skip.join("; ")}.\n` : "") +
      `- Start with route 1.${l.rungs.length > 1 ? " If it errors or gives too little, go to the next." : ""}${hasPc && !l.loginJob ? " Do NOT open the live computer while a faster route works." : ""}\n` +
      `- ${CLOSE[l.kind].replace("the requested number", p.quota ? String(p.quota) : "the requested number")}`;
  }).join("");
}
