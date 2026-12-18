// Proactive start: the pure part. When a tool is connected, the teammate should not wait for orders.
// It looks at what the tool makes possible and offers the first useful jobs, in English, as Yes / No cards.
// Patterns follow how leading proactive agents work: watch connected sources, prepare the next step,
// ask before anything with outside impact, cap the noise, learn from a No (a dismissed card never returns).
import { hashId, type Proposal } from "./watchers-core.ts";

export type StarterJob = { tool: string; title: string; why: string; goal: string; score: number };

const JOBS: Record<string, StarterJob[]> = {
  gmail: [
    { tool: "gmail", title: "I found work waiting in your inbox. Shall I sort it?", why: "Gmail is connected. I can read the last 3 days, put what needs you on top, and draft replies in your voice. Nothing sends without your yes.", goal: "Read the owner's unread Gmail from the last 3 days (skip promotions and social). Sort it into: needs the owner, can wait, noise. Draft replies for the ones that need an answer using gmail.draft only. Report a short summary to the owner with the drafts listed. Do NOT send anything.", score: 95 },
    { tool: "gmail", title: "Shall I chase the replies you are still waiting for?", why: "I can find threads where you wrote last and nobody answered, then draft polite follow-ups for your approval.", goal: "Search Gmail for sent threads from the last 14 days with no reply. Draft a short polite follow-up for each real one using gmail.draft only. Report the list to the owner. Do NOT send anything.", score: 80 },
  ],
  calendar: [
    { tool: "calendar", title: "Shall I prepare briefs for your next meetings?", why: "Your calendar is connected. I can look at the next 48 hours and prepare a one-page brief for each meeting: who, why, what to decide.", goal: "Read the owner's calendar for the next 48 hours. For each real meeting, prepare a short brief: attendees, purpose from the invite and recent mail, and the decisions likely needed. Save the briefs and report them to the owner. Do not change any event.", score: 90 },
  ],
  github: [
    { tool: "github", title: "Shall I review what is waiting on you in GitHub?", why: "GitHub is connected. I can list pull requests waiting for your review and issues assigned to you, oldest first, with a suggested order.", goal: "List open pull requests where the owner's review is requested and open issues assigned to the owner. Summarise each in one line, flag anything stale over 7 days, and suggest an order to clear them. Do not comment, approve or merge anything.", score: 85 },
  ],
  slack: [
    { tool: "slack", title: "Shall I summarise what you missed in Slack?", why: "Slack is connected. I can read your busy channels and bring you only the decisions, questions and mentions that need you.", goal: "Read the owner's most active Slack channels from the last 24 hours. Summarise decisions made, open questions, and anything mentioning the owner. Draft replies where an answer is owed, but do not post anything.", score: 82 },
  ],
  notion: [
    { tool: "notion", title: "Shall I turn your recent notes into next steps?", why: "Notion is connected. I can read pages changed this week and pull out open tasks, owners and deadlines into one list.", goal: "Read Notion pages changed in the last 7 days. Extract open tasks, owners and deadlines into one clear list for the owner. Do not edit any page.", score: 70 },
  ],
  sheets: [
    { tool: "sheets", title: "Shall I check your sheets for numbers that moved?", why: "Sheets is connected. I can read your key spreadsheets and flag totals that changed, rows that look wrong, and anything overdue.", goal: "Read the owner's recently changed spreadsheets. Flag totals that moved a lot, rows that look inconsistent, and overdue items. Report findings only; do not edit any sheet.", score: 68 },
  ],
  hubspot: [
    { tool: "hubspot", title: "Shall I find the leads that went quiet?", why: "HubSpot is connected. I can list deals with no activity in 7+ days and draft a revival message for each, ready for your yes.", goal: "List HubSpot deals and contacts with no activity in the last 7 days, biggest first. Draft a short revival message for each. Report the list and drafts to the owner. Do not send or update anything.", score: 88 },
  ],
  stripe: [
    { tool: "stripe", title: "Shall I check for failed payments and unpaid invoices?", why: "Stripe is connected. I can list failed charges and open invoices, then draft polite payment reminders for your approval.", goal: "List recent failed Stripe charges and open invoices. Draft a polite payment reminder for each customer. Report amounts and drafts to the owner. Do not charge, refund or send anything.", score: 92 },
  ],
};

const ALIASES: Record<string, string> = {
  google: "gmail", googlemail: "gmail", mail: "gmail", email: "gmail",
  googlecalendar: "calendar", outlook: "gmail",
  googlesheets: "sheets", sheet: "sheets",
};

/** Normalise a connector id from any connect flow ("gmail", "google-calendar", "composio:slack"...). */
export function toolKey(raw: string): string {
  const k = String(raw ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (JOBS[k]) return k;
  if (ALIASES[k]) return ALIASES[k];
  for (const name of Object.keys(JOBS)) if (k.includes(name)) return name;
  return k;
}

/** The first jobs worth offering for a freshly connected tool. Unknown tools get one honest generic offer. */
export function starterJobs(rawTool: string): StarterJob[] {
  const key = toolKey(rawTool);
  if (JOBS[key]) return JOBS[key];
  const label = String(rawTool ?? "this tool").replace(/[-_]/g, " ").trim() || "this tool";
  return [{
    tool: key || "tool",
    title: `${label} is connected. Shall I look for useful work in it?`,
    why: "I can take a first read-only look, find anything waiting, overdue or worth preparing, and bring you a short list. Nothing changes without your yes.",
    goal: `Take a first read-only look at the owner's connected ${label}. Find anything waiting, overdue, or worth preparing. Report a short prioritised list to the owner. Do not change, send or delete anything.`,
    score: 60,
  }];
}

/** Starter jobs as proposals. Stable ids: the same offer is never made twice, even after a No. */
export function starterProposals(rawTool: string, now: number): Proposal[] {
  return starterJobs(rawTool).map((j) => ({
    id: `p${hashId(`starter:${j.tool}:${j.title}`)}`,
    source: (["gmail", "calendar", "github"].includes(j.tool) ? j.tool : "meeting") as Proposal["source"],
    ref: `starter:${j.tool}`,
    title: j.title,
    why: j.why,
    goal: j.goal,
    urgency: "soon",
    score: j.score,
    status: "pending",
    createdAt: now,
  }));
}

/** At most three cards at a time, best first, never one the owner already answered. */
export function pickCards<T extends { id: string; score: number }>(cards: T[], answered: ReadonlySet<string>, cap = 3): T[] {
  return cards.filter((c) => !answered.has(c.id)).sort((a, b) => b.score - a.score).slice(0, Math.max(0, cap));
}

export const connectedMessage = (tool: string, count: number) =>
  count > 0
    ? `✅ ${tool} is connected. I already looked at what it makes possible and prepared ${count} job${count === 1 ? "" : "s"} worth doing. Just say yes on a card and I will start. Nothing sends, posts or pays without your approval.`
    : `✅ ${tool} is connected. I will watch it and speak up when there is work worth doing. Nothing sends, posts or pays without your approval.`;
