// Plan limits — the single source of truth (Prince, 22 Dec 2026 evening).
// Pure, no imports: client, server, desktop-adjacent code and node tests all
// share this table. Enforcement lives server-side (lib/billing-server.ts and
// the routes); the UI only displays what the server reports.
//
// Coworkers are UNLIMITED on every plan including Free (Prince correction
// 22 Dec 18:55 IST: "kitne bhi co worker bna sakte hai iske koi limit nahi
// hai"). There is deliberately NO total-coworker cap anywhere in this file,
// in pricing, or in usage. Parallel-running and group-member caps stay.

export type LimitPlanId = "free" | "pro" | "plus" | "max";
export type DiveBucket = "in-chat" | "standalone";

export type PlanLimits = {
  /** AI tokens per week, ALL surfaces combined (chat, cloud, own PC, own API key, plan engine, dive). */
  tokensPerWeek: number;
  /** Cloud computer hours per month. null = Free: runs on the person's own E2B key, not limited by us. */
  cloudHoursPerMonth: number | null;
  machine: { vCpu: number; ramGiB: number };
  storageGB: number;
  parallelCloudBrowsers: number;
  /** Agents running at the same time. */
  parallelAgents: number;
  /** Members in one group. */
  groupMax: number;
  /** Venus Dive minutes per month. Free has two separate buckets; paid plans share one combined bucket. */
  diveMinutesPerMonth: { inChat: number; standalone: number; combined: boolean };
  /** Longest single dive session, minutes. */
  diveSessionCapMinutes: number;
  /** Own computers connected at once. */
  pcsConnected: number;
  /** Agent hours per week on the person's own PC. */
  pcAgentHoursPerWeek: number;
  parallelPcAgents: number;
  /** Largest single uploaded file, MB. */
  uploadMaxMB: number;
};

export const PLAN_LIMITS: Record<LimitPlanId, PlanLimits> = {
  free: {
    tokensPerWeek: 5_000_000,
    cloudHoursPerMonth: null, // own E2B key
    machine: { vCpu: 2, ramGiB: 2 },
    storageGB: 2,
    parallelCloudBrowsers: 1,
    parallelAgents: 1,
    groupMax: 2,
    diveMinutesPerMonth: { inChat: 5, standalone: 10, combined: false },
    diveSessionCapMinutes: 5,
    pcsConnected: 1,
    pcAgentHoursPerWeek: 2,
    parallelPcAgents: 1,
    uploadMaxMB: 10,
  },
  pro: {
    tokensPerWeek: 20_000_000,
    cloudHoursPerMonth: 30,
    machine: { vCpu: 4, ramGiB: 4 },
    storageGB: 10,
    parallelCloudBrowsers: 2,
    parallelAgents: 3,
    groupMax: 6,
    diveMinutesPerMonth: { inChat: 200, standalone: 200, combined: true },
    diveSessionCapMinutes: 15,
    pcsConnected: 2,
    pcAgentHoursPerWeek: 20,
    parallelPcAgents: 2,
    uploadMaxMB: 25,
  },
  plus: {
    tokensPerWeek: 50_000_000,
    cloudHoursPerMonth: 60,
    machine: { vCpu: 4, ramGiB: 8 },
    storageGB: 25,
    parallelCloudBrowsers: 3,
    parallelAgents: 6,
    groupMax: 6,
    diveMinutesPerMonth: { inChat: 600, standalone: 600, combined: true },
    diveSessionCapMinutes: 30,
    pcsConnected: 3,
    pcAgentHoursPerWeek: 50,
    parallelPcAgents: 3,
    uploadMaxMB: 50,
  },
  max: {
    tokensPerWeek: 100_000_000,
    cloudHoursPerMonth: 100,
    machine: { vCpu: 8, ramGiB: 8 },
    storageGB: 50,
    parallelCloudBrowsers: 5,
    parallelAgents: 10,
    groupMax: 6,
    diveMinutesPerMonth: { inChat: 1800, standalone: 1800, combined: true },
    diveSessionCapMinutes: 60,
    pcsConnected: 5,
    pcAgentHoursPerWeek: 120,
    parallelPcAgents: 5,
    uploadMaxMB: 100,
  },
};

/** Trial caps (total across the 3 trial days; unused does not carry over). */
export const TRIAL_TOKEN_CAP: Record<"pro" | "plus" | "max", number> = {
  pro: 5_000_000, plus: 5_000_000, max: 10_000_000,
};
export const TRIAL_CLOUD_HOURS_CAP: Record<"pro" | "plus" | "max", number> = {
  pro: 3, plus: 3, max: 5,
};
export const TRIAL_DIVE_MINUTES_CAP: Record<"pro" | "plus" | "max", number> = {
  pro: 10, plus: 10, max: 20,
};

export const limitsForPlan = (plan: string): PlanLimits =>
  PLAN_LIMITS[(plan in PLAN_LIMITS ? plan : "free") as LimitPlanId];

/** Coworkers: unlimited on every plan. Kept as a named fact so no surface invents a cap. */
export const COWORKERS_UNLIMITED = true;

// ---------------- windows ----------------
const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the week containing `now`. Token + PC-agent weeks reset here. */
export function weekStartUtc(now: number): number {
  const d = new Date(now);
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const sinceMonday = (day + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday);
}
export const weekEndUtc = (now: number): number => weekStartUtc(now) + 7 * DAY_MS;

/** First of the month 00:00 UTC. Cloud hours + dive minutes reset here. */
export function monthStartUtc(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}
export function monthEndUtc(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

// ---------------- token pool ----------------
export type TokenState = {
  used: number;
  limit: number;
  /** 0..100, one decimal. */
  pctUsed: number;
  pctLeft: number;
  /** >= 80% used: show the warning banner. */
  warn80: boolean;
  /** >= 100%: new agent work is blocked server-side (running work finishes). */
  exhausted: boolean;
  resetsAt: number;
  /** true when any part of this week's count is a chars/4 estimate, not provider-reported. */
  estimated: boolean;
};

export function tokenState(o: {
  plan: string; usedThisWeek: number; now?: number;
  trialing?: boolean; trialUsed?: number; estimated?: boolean;
}): TokenState {
  const now = o.now ?? Date.now();
  const weekly = limitsForPlan(o.plan).tokensPerWeek;
  const trialCap = o.trialing && o.plan in TRIAL_TOKEN_CAP
    ? TRIAL_TOKEN_CAP[o.plan as "pro" | "plus" | "max"] : null;
  // During a trial the tighter of (weekly limit, remaining trial cap) is what
  // the person can still spend; the bar shows against that effective limit.
  const limit = trialCap !== null ? Math.min(weekly, trialCap) : weekly;
  const used = Math.max(0, Math.round(trialCap !== null ? (o.trialUsed ?? o.usedThisWeek) : o.usedThisWeek));
  const pctUsed = limit > 0 ? Math.min(100, Math.round((used / limit) * 1000) / 10) : 100;
  return {
    used, limit, pctUsed,
    pctLeft: Math.max(0, Math.round((100 - pctUsed) * 10) / 10),
    warn80: pctUsed >= 80 && pctUsed < 100,
    exhausted: used >= limit,
    resetsAt: weekEndUtc(now),
    estimated: Boolean(o.estimated),
  };
}

/** English block message at 100%. Plain chat/history/files keep working; only new agent work stops. */
export function tokenExhaustedMessage(plan: string, trialing = false): string {
  if (trialing) {
    return "Your trial token limit is used up. Your full weekly tokens start when the trial converts, or upgrade in Settings → Plans. Your chats and files still work.";
  }
  const name = plan === "free" ? "Free" : plan[0].toUpperCase() + plan.slice(1);
  return `Your weekly token limit on the ${name} plan is used up. It resets on Monday. Upgrade in Settings → Plans for more. Your chats and files still work.`;
}

export const tokenWarnMessage = (pctLeft: number): string =>
  `You have ${Math.max(0, Math.round(pctLeft))}% of this week's tokens left. It resets on Monday.`;

/** Honest estimate where a provider does not report usage: ~4 chars per token. */
export const estimateTokens = (chars: number): number => Math.ceil(Math.max(0, chars) / 4);

// ---------------- dive buckets ----------------
export type DiveState = {
  bucket: DiveBucket;
  usedMinutes: number;
  limitMinutes: number;
  minutesLeft: number;
  pctLeft: number;
  /** <= 1 minute left in the bucket or the session: warn now. */
  warn1Min: boolean;
  exhausted: boolean;
  sessionCapMinutes: number;
  sessionMinutesLeft: number | null;
  resetsAt: number;
};

/**
 * Dive allowance for one bucket. Free: in-chat 5 and standalone 10 are
 * separate buckets. Paid: one combined bucket (both surfaces draw from it).
 * Trial: a small total cap replaces the monthly bucket.
 */
export function diveState(o: {
  plan: string; bucket: DiveBucket;
  usedInChatMinutes: number; usedStandaloneMinutes: number;
  now?: number; trialing?: boolean; trialUsedMinutes?: number;
  sessionElapsedMinutes?: number;
}): DiveState {
  const now = o.now ?? Date.now();
  const lim = limitsForPlan(o.plan);
  const d = lim.diveMinutesPerMonth;
  let limit: number;
  let used: number;
  if (o.trialing && o.plan in TRIAL_DIVE_MINUTES_CAP) {
    limit = TRIAL_DIVE_MINUTES_CAP[o.plan as "pro" | "plus" | "max"];
    used = Math.max(0, o.trialUsedMinutes ?? (o.usedInChatMinutes + o.usedStandaloneMinutes));
  } else if (d.combined) {
    limit = d.inChat;
    used = Math.max(0, o.usedInChatMinutes + o.usedStandaloneMinutes);
  } else {
    limit = o.bucket === "in-chat" ? d.inChat : d.standalone;
    used = Math.max(0, o.bucket === "in-chat" ? o.usedInChatMinutes : o.usedStandaloneMinutes);
  }
  const minutesLeft = Math.max(0, Math.round((limit - used) * 10) / 10);
  const sessionLeft = o.sessionElapsedMinutes === undefined
    ? null
    : Math.max(0, Math.round((lim.diveSessionCapMinutes - o.sessionElapsedMinutes) * 10) / 10);
  return {
    bucket: o.bucket,
    usedMinutes: Math.round(used * 10) / 10,
    limitMinutes: limit,
    minutesLeft,
    pctLeft: limit > 0 ? Math.max(0, Math.round((minutesLeft / limit) * 1000) / 10) : 0,
    warn1Min: minutesLeft <= 1 || (sessionLeft !== null && sessionLeft <= 1),
    exhausted: minutesLeft <= 0 || (sessionLeft !== null && sessionLeft <= 0),
    sessionCapMinutes: lim.diveSessionCapMinutes,
    sessionMinutesLeft: sessionLeft,
    resetsAt: monthEndUtc(now),
  };
}

export function diveExhaustedMessage(plan: string, bucket: DiveBucket, trialing = false): string {
  if (trialing) return "Your trial Venus Dive minutes are used up. Your full minutes start when the trial converts, or upgrade in Settings → Plans.";
  if (plan === "free") {
    return bucket === "in-chat"
      ? "Your free in-chat Venus Dive minutes for this month are used up. Start Pro for $1 for 3 days to keep diving, or wait for next month."
      : "Your free Venus Dive minutes for this month are used up. Start Pro for $1 for 3 days to keep diving, or wait for next month.";
  }
  return "Your Venus Dive minutes for this month are used up. They reset next month, or upgrade in Settings → Plans.";
}

// ---------------- caps ----------------
export const canRunParallel = (plan: string, runningNow: number): boolean =>
  runningNow < limitsForPlan(plan).parallelAgents;

export const parallelMessage = (plan: string): string =>
  `Your plan runs ${limitsForPlan(plan).parallelAgents} agent${limitsForPlan(plan).parallelAgents === 1 ? "" : "s"} at a time. Wait for one to finish, or upgrade in Settings → Plans.`;

export const groupMaxFor = (plan: string): number => limitsForPlan(plan).groupMax;
export const groupFullMessage = (plan: string): string =>
  plan === "free"
    ? "Free groups hold 2 agents. Upgrade in Settings → Plans for groups of up to 6."
    : "This group is full (6 agents).";

export const uploadMaxBytes = (plan: string): number => limitsForPlan(plan).uploadMaxMB * 1024 * 1024;
export const uploadTooBigMessage = (plan: string): string =>
  `This file is too big for your plan (limit ${limitsForPlan(plan).uploadMaxMB} MB per file). Upgrade in Settings → Plans for bigger uploads.`;

export const storageMaxBytes = (plan: string): number => limitsForPlan(plan).storageGB * 1024 * 1024 * 1024;
export const storageFullMessage = (plan: string): string =>
  `Your storage is full (${limitsForPlan(plan).storageGB} GB on your plan). Delete some files or upgrade in Settings → Plans.`;

export const cloudBrowserMessage = (plan: string): string =>
  `Your plan runs ${limitsForPlan(plan).parallelCloudBrowsers} cloud browser${limitsForPlan(plan).parallelCloudBrowsers === 1 ? "" : "s"} at a time. Close one, or upgrade in Settings → Plans.`;

export const pcConnectedMessage = (plan: string): string =>
  `Your plan connects ${limitsForPlan(plan).pcsConnected} computer${limitsForPlan(plan).pcsConnected === 1 ? "" : "s"}. Disconnect one, or upgrade in Settings → Plans.`;

export const pcHoursMessage = (plan: string): string =>
  `Your own-PC agent hours for this week are used up (${limitsForPlan(plan).pcAgentHoursPerWeek}h on your plan). They reset on Monday, or upgrade in Settings → Plans.`;

/** Brief limit lines for pricing cards (kept short; trial copy itself is unchanged). */
export function limitLines(plan: string): string[] {
  const l = limitsForPlan(plan);
  const tok = `${l.tokensPerWeek / 1_000_000}M tokens / week`;
  const cloud = l.cloudHoursPerMonth === null ? "Cloud on your own E2B key" : `${l.cloudHoursPerMonth} cloud hours / month`;
  const dive = l.diveMinutesPerMonth.combined
    ? `${l.diveMinutesPerMonth.inChat} Venus Dive minutes / month`
    : `${l.diveMinutesPerMonth.inChat} in-chat + ${l.diveMinutesPerMonth.standalone} Venus Dive minutes / month`;
  return [tok, cloud, dive, "Unlimited coworkers"];
}

/** Generic usage bar state for the dashboard/settings. */
export function barState(used: number, limit: number | null): { pctUsed: number; pctLeft: number; warn80: boolean; exhausted: boolean } {
  if (limit === null || limit <= 0) return { pctUsed: 0, pctLeft: 100, warn80: false, exhausted: false };
  const pctUsed = Math.min(100, Math.round((Math.max(0, used) / limit) * 1000) / 10);
  return { pctUsed, pctLeft: Math.max(0, Math.round((100 - pctUsed) * 10) / 10), warn80: pctUsed >= 80 && pctUsed < 100, exhausted: used >= limit };
}
