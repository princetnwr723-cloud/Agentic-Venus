// Pure helpers for the daily brief (no network, no database): auto setup, connected tools, suggestions,
// promises, "new since last brief", and when the scheduler should look at an owner again.
import { safeTz } from "./schedule.ts";
import { nextBriefAt, type BriefSettings } from "./brief-core.ts";
import type { Source } from "./watchers-core.ts";

const MIN = 60_000;
type Conn = Record<string, string>;

/** First visit: switch on at 08:00 in the owner's own zone. Later: only follow travel, never undo an owner's choice. */
export function autoPatch(cur: (Partial<BriefSettings> & { tzManual?: boolean }) | null, device: { tz?: unknown; locale?: unknown }): Record<string, unknown> | null {
  const raw = typeof device.tz === "string" ? device.tz : "";
  if (!raw || safeTz(raw) !== raw) return null; // unknown zone: do not guess
  if (!cur) {
    const hinglish = /^hi\b/i.test(String(device.locale ?? "")) || /-IN$/i.test(String(device.locale ?? "")) || /^Asia\/(Kolkata|Calcutta)$/.test(raw);
    return { enabled: true, hour: 8, minute: 0, tz: raw, lang: hinglish ? "hinglish" : "en" };
  }
  return !cur.tzManual && cur.tz !== raw ? { tz: raw } : null;
}

export function connectedSources(c: Conn): Source[] {
  const out: Source[] = ["routine", "meeting"];
  if (c["oauth:google"]) out.push("gmail", "calendar");
  if (c.github || c["oauth:github"]) out.push("github");
  return out;
}

export type Suggestion = { id: string; label: string; why: string };
export function suggestTools(c: Conn, hasApp: boolean): Suggestion[] {
  const out: Suggestion[] = [];
  if (!c["oauth:google"]) out.push({ id: "google", label: "Google (Gmail + Calendar)", why: "meetings, meeting prep and pending replies" });
  if (!c.github && !c["oauth:github"]) out.push({ id: "github", label: "GitHub", why: "review requests and assigned issues" });
  if (!hasApp && !c.telegram && !c.whatsapp && !c.slackbot && !c.email) out.push({ id: "telegram", label: "Telegram or WhatsApp", why: "get the brief on your phone" });
  return out;
}

const PROMISE = /\b(i['’]?ll|i will|we['’]?ll|we will|let me)\s+(send|share|update|check|confirm|get back|follow up)|\b(bhej|kar|bata)\s?(dunga|dungi|deta|deti)\b/i;
/** Sent mails (gmail.search rows) in which the owner promised something. */
export function findPromises(rows: { title: string; text?: string }[], max = 3): string[] {
  return [...new Set(rows.filter((r) => PROMISE.test(r.text ?? "")).map((r) => r.title))].slice(0, max);
}

export const freshSince = (titles: string[], before: string[] | undefined): string[] =>
  before ? titles.filter((t) => !before.includes(t)).slice(0, 3) : [];

export type Extras = { failed: string[]; promises: string[]; prep: { meeting: string; mails: string[] }[]; fresh: string[]; suggest?: Suggestion };

export function renderExtras(x: Extras): string {
  const out: string[] = [];
  const list = (head: string, l: string[]) => { if (l.length) out.push(`\n${head}:\n` + l.map((s) => `• ${s}`).join("\n")); };
  if (x.failed.length) out.push(`\n⚠️ Could not read: ${x.failed.join(", ")}. Reconnect it under Connectors; this brief may be incomplete.`);
  list("🆕 New since last brief", x.fresh);
  list("📝 Meeting prep (related mails)", x.prep.map((p) => `${p.meeting}: ${p.mails.join("; ")}`));
  list("🤝 You promised", x.promises);
  if (x.suggest) out.push(`\n🔌 Add ${x.suggest.label} to also get ${x.suggest.why}.`);
  return out.join("\n");
}

/** When should the scheduler look at this owner again? Retry soon after a failure, else at the next brief time. */
export function nextCheckAt(why: string, s: BriefSettings, now: number): number {
  return why === "sent" || why === "already sent today" || why === "weekend" || why === "too late today" || why === "not yet" || why === "off"
    ? nextBriefAt(s, now) : now + 10 * MIN;
}

/** Owners whose turn has come, longest waiting first. */
export const pickDue = <T extends { nextAt?: number }>(rows: T[], now: number, max: number): T[] =>
  rows.filter((r) => (r.nextAt ?? 0) <= now).sort((a, b) => (a.nextAt ?? 0) - (b.nextAt ?? 0)).slice(0, max);
