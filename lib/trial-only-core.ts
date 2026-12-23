// Trial-only access (Prince, 23 Dec 2026). Pure logic, no app imports, so
// client, server and node tests share one source of truth.
//
// There is no free agent usage any more. Running the agent (chat tasks,
// groups, Venus Dive, cloud computer, routines, channels, voice, tools)
// needs an active paid plan, a running $1/$5 trial, or the owner account.
// Reading stays open for everyone: history, files, settings and export are
// never blocked, so an account without a plan loses nothing it already has.

export const TRIAL_ONLY_MESSAGE =
  "Start your trial to run your agent: $1 for 3 days, then $29/mo. " +
  "Your chats, files and settings stay safe — you can view and export them anytime.";

/** Short line for banners and cards. Trial copy stays exactly this simple. */
export const TRIAL_ONLY_SHORT = "$1 for 3 days, then $29/mo";

export type PlanDocLike = {
  plan?: string | null;
  status?: string | null;
  accessUntil?: number | null;
  /** Legacy removed-free-trial record: never gives access by itself. */
  trial?: boolean | null;
  /** A paid $1/$5 trial running now (status/accessUntil still decide). */
  trialing?: boolean | null;
} | null | undefined;

const PAID_PLANS = new Set(["pro", "plus", "max", "max2x", "ultra"]);

/**
 * true = this billing document gives agent access right now: a paid plan
 * (trialing or full price) whose access window is still open. Mirrors
 * effectivePlan() in lib/billing-server.ts.
 */
export function hasPaidAccess(doc: PlanDocLike, now = Date.now()): boolean {
  if (!doc || !doc.plan || !PAID_PLANS.has(String(doc.plan))) return false;
  if (doc.trial && !doc.trialing) return false; // legacy free-trial record
  return doc.status === "active" && Number(doc.accessUntil || 0) > now;
}

export type RunDecision = { allowed: boolean; reason: "owner" | "paid" | "trial" | "no-plan" };

/** The one decision every run surface uses. Owner first, then paid/trial. */
export function runDecision(input: { owner?: boolean; doc?: PlanDocLike; now?: number }): RunDecision {
  if (input.owner) return { allowed: true, reason: "owner" };
  if (hasPaidAccess(input.doc, input.now)) {
    return { allowed: true, reason: input.doc?.trialing ? "trial" : "paid" };
  }
  return { allowed: false, reason: "no-plan" };
}

export const canRunAgent = (input: { owner?: boolean; doc?: PlanDocLike; now?: number }): boolean =>
  runDecision(input).allowed;

/** Surfaces that RUN work: blocked without a plan/trial (server-side). */
export const RUN_SURFACES = [
  "chat", "agent-run", "group-run", "team-run", "venus-dive", "cloud-computer",
  "own-pc-agent", "routines-execution", "missions", "channels", "voice-call",
  "browser", "terminal", "tools", "composio-execute", "mcp-call", "plan-engine-run",
  "media-generate", "site-publish", "artifact-run", "research-run", "brief-generate",
  "watchers-scan", "proactive", "coworker-email-send", "meeting-bot",
] as const;

/** Surfaces that only READ or manage the account: always open, plan or not. */
export const READ_SURFACES = [
  "history", "files-view", "files-download", "export", "settings", "billing-state",
  "checkout", "profile", "connectors-manage", "coworker-create", "routine-manage",
  "stop-work", "sign-out",
] as const;

export const isReadSurface = (s: string): boolean => (READ_SURFACES as readonly string[]).includes(s);
export const isRunSurface = (s: string): boolean => (RUN_SURFACES as readonly string[]).includes(s);

/** true = this server message is the trial-only refusal (UI shows the calm upgrade sheet, never a red error). */
export const isTrialOnlyMessage = (message: string): boolean =>
  /start your trial to run your agent/i.test(String(message || ""));
