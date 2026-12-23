// Server-only. Plan state, usage metering and Paddle helpers.
// Firestore layout (written ONLY by the server, never by the browser):
//   users/{uid}/billing/plan   -> which plan the user paid for
//   users/{uid}/billing/usage  -> tokens + computer time inside the current window
//   billingIndex/{subscriptionId | transactionId} -> uid (so later Paddle events find the user)
//   billingUnclaimed/{transactionId}  -> paid transactions we could not tie to a user (check by hand)
//   billingEvents/*            -> small audit log
// Plans: three paid plans with a $1/$5 first-time trial (cloud computer hours included, see lib/plans.ts).
// Trial-only since 23 Dec 2026: an account with no plan/trial ("free" access) cannot RUN the agent
// (assertPaidAccess in lib/paid-access-server.ts); history, files, settings and export stay readable.
// access is "free" or "paid". Only "paid" (and the owner) may use the platform's E2B key: see managedCloudAllowed().
import { createHmac, timingSafeEqual } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { RequestError } from "@/lib/request";
import { fmtDuration, fullName, isPaid, machineForPlan, nextPlan, planById, type PlanDef, type PlanId } from "@/lib/plans";
import { createStore, type DbLike } from "@/lib/agent/store";
import { envFailOpen, guarded, type Lost, type Mode } from "@/lib/billing-policy";
import { isOwner } from "@/lib/owner";
import { assertPaidAccess, clearPaidAccessCache } from "@/lib/paid-access-server";

export { assertPaidAccess } from "@/lib/paid-access-server";
import { verifyPaddleSignature as verifyBySecret } from "@/lib/paddle-signature";
import {
  pcLimitSeconds, trialActivationDecision, trialEligibility, trialStatus,
  TRIAL_HOURS, type TrialPlan,
} from "@/lib/trial-core";
import {
  barState, cloudBrowserMessage, diveExhaustedMessage, diveState, limitsForPlan,
  monthStartUtc, pcConnectedMessage, pcHoursMessage, storageFullMessage, storageMaxBytes,
  tokenExhaustedMessage, tokenState, weekStartUtc,
  type DiveBucket, type DiveState,
} from "@/lib/plan-limits";

const db = () => getAdminDb();
const base = (uid: string) => db().collection("users").doc(uid).collection("billing");
const planRef = (uid: string) => base(uid).doc("plan");
const usageRef = (uid: string) => base(uid).doc("usage");

const DAY = 86_400_000;
const GRACE_MS = 3 * DAY; // late renewal payments do not cut access instantly
const MAX_JOB_MS = 130 * 60_000; // a computer job never runs longer than ~2h

/**
 * The OWNER of the deployment is never limited (tokens, computer time, daily videos / websites).
 * Who the owner is comes from lib/owner.ts (OWNER_EMAILS or OWNER_UIDS in the server environment).
 */
const unlimitedUser = (uid: string): Promise<boolean> => isOwner(uid);

export type PlanDoc = {
  plan?: PlanId;
  status?: "active" | "ended";
  cancelled?: boolean;
  renewsAt?: number;
  subscriptionId?: string;
  saleId?: string;
  email?: string;
  /** Which payment service powers this plan: "whop" (primary), "gumroad" or "paddle" (older). */
  provider?: string;
  /** Whop membership manage page (cancel / card / receipts), when Whop sent one. */
  manageUrl?: string;
  /** A renewal payment failed and Whop is retrying: access continues for the grace window. */
  pastDue?: boolean;
  /** When access really stops (period end + grace). Shown to the user as "active until". */
  accessUntil?: number;
  updatedAt?: number;
  /** LEGACY: old accounts may still carry trial fields from the removed free trial. A legacy trial doc never gives access. */
  trial?: boolean;
  /** $1/$5 trial running now (lib/trial-core.ts): plan access with capped cloud hours until trialEndsAt. */
  trialing?: boolean;
  trialEndsAt?: number;
  /** First trial ever granted. Never cleared: one trial per account, ever. */
  trialUsedAt?: number;
  /** First full-price plan payment. Never cleared: past buyers get no trial offer. */
  everPaidAt?: number;
};
export type Access = "free" | "paid";
type Open = { sandboxId: string; since: number; seen: number };
type FeatDoc = { since?: number; count?: number; recent?: string[]; reuse?: Record<string, number> };
type DiveSession = { bucket: DiveBucket; startedAt: number; lastSeen: number };
type UsageDoc = {
  windowStart?: number; tokens?: number; pcSeconds?: number; pcOpen?: Record<string, Open>; feat?: Record<string, FeatDoc>;
  /** Weekly token pool (all surfaces), resets Monday UTC. */
  tokenWeekStart?: number; tokensWeek?: number; tokensEstimated?: boolean;
  /** Trial totals (never reset by week/month rolls; cleared on conversion/upgrade). */
  trialTokens?: number; trialDiveSec?: number;
  /** Dive minutes this month, per bucket (paid plans draw from one combined bucket). */
  diveMonthStart?: number; diveInChatSec?: number; diveStandaloneSec?: number;
  diveSessions?: Record<string, DiveSession>;
  /** Own-PC agent hours this week + currently open PC agents. */
  pcWeekStart?: number; pcAgentSec?: number; pcAgentOpen?: Record<string, Open>;
  /** Reserved storage bytes (counted at upload sign time). */
  storageBytes?: number;
  /** Connected own computers (device ids seen). */
  pcDevices?: Record<string, { name?: string; lastSeen: number }>;
};
type Norm = {
  windowStart: number; tokens: number; pcSeconds: number; pcOpen: Record<string, Open>;
  tokenWeekStart: number; tokensWeek: number; tokensEstimated: boolean;
  trialTokens: number; trialDiveSec: number;
  diveMonthStart: number; diveInChatSec: number; diveStandaloneSec: number;
  diveSessions: Record<string, DiveSession>;
  pcWeekStart: number; pcAgentSec: number; pcAgentOpen: Record<string, Open>;
  storageBytes: number; pcDevices: Record<string, { name?: string; lastSeen: number }>;
};
type Ctx = { plan: PlanDef; access: Access; n: Norm; now: number; patch: Record<string, unknown>; doc: PlanDoc | undefined; dirty: boolean; feat: Record<string, FeatDoc> | undefined;
  /** Cloud seconds allowed: the trial cap while trialing, else the plan's monthly hours. */
  pcLimit: number | null;
  trialing: boolean };
type Obj = Record<string, any>;

export const estTokens = (chars: number) => Math.ceil(Math.max(0, chars) / 4);

// ---------------- which plan applies right now ----------------
export function effectivePlan(d?: PlanDoc | null, now = Date.now()): PlanId {
  if (!d || !d.plan || d.plan === "free") return "free";
  if (d.trial && !d.trialing) return "free"; // legacy removed-free-trial record counts as Free; a paid $1/$5 trial (trialing) gives access
  return d.status === "active" && Number(d.accessUntil || 0) > now ? planById(d.plan).id : "free";
}

/** free = no active paid plan (the Free plan), paid = a paid plan. */
export function accessOf(d?: PlanDoc | null, now = Date.now()): Access {
  return effectivePlan(d, now) === "free" ? "free" : "paid";
}

const limitsFor = (_access: Access, doc: PlanDoc | undefined, now: number): PlanDef => planById(effectivePlan(doc, now));


function norm(u: UsageDoc | undefined, p: PlanDef, now: number): Norm {
  const ms = p.windowHours * 3600_000;
  const ws = Number(u?.windowStart) || 0;
  const rolled = !ws || now - ws >= ms;
  const week = weekStartUtc(now);
  const month = monthStartUtc(now);
  const sameWeek = Number(u?.tokenWeekStart) === week;
  const sameMonth = Number(u?.diveMonthStart) === month;
  const samePcWeek = Number(u?.pcWeekStart) === week;
  // Dive sessions older than 2h are dead (overlay closed without a goodbye).
  const sessions: Record<string, DiveSession> = {};
  for (const [id, sess] of Object.entries(u?.diveSessions ?? {})) {
    if (sess && now - Number(sess.lastSeen || 0) < 2 * 3600_000) sessions[id] = sess;
  }
  return {
    windowStart: rolled ? now : ws,
    tokens: rolled ? 0 : Number(u?.tokens) || 0,
    pcSeconds: rolled ? 0 : Number(u?.pcSeconds) || 0,
    pcOpen: u?.pcOpen ?? {},
    tokenWeekStart: week,
    tokensWeek: sameWeek ? Number(u?.tokensWeek) || 0 : 0,
    tokensEstimated: sameWeek ? Boolean(u?.tokensEstimated) : false,
    trialTokens: Number(u?.trialTokens) || 0,
    trialDiveSec: Number(u?.trialDiveSec) || 0,
    diveMonthStart: month,
    diveInChatSec: sameMonth ? Number(u?.diveInChatSec) || 0 : 0,
    diveStandaloneSec: sameMonth ? Number(u?.diveStandaloneSec) || 0 : 0,
    diveSessions: sessions,
    pcWeekStart: week,
    pcAgentSec: samePcWeek ? Number(u?.pcAgentSec) || 0 : 0,
    pcAgentOpen: u?.pcAgentOpen ?? {},
    storageBytes: Math.max(0, Number(u?.storageBytes) || 0),
    pcDevices: u?.pcDevices ?? {},
  };
}

const normPatch = (n: Norm): Record<string, unknown> => ({
  windowStart: n.windowStart, tokens: n.tokens, pcSeconds: n.pcSeconds,
  tokenWeekStart: n.tokenWeekStart, tokensWeek: n.tokensWeek, tokensEstimated: n.tokensEstimated,
  trialTokens: n.trialTokens, trialDiveSec: n.trialDiveSec,
  diveMonthStart: n.diveMonthStart, diveInChatSec: n.diveInChatSec, diveStandaloneSec: n.diveStandaloneSec,
  pcWeekStart: n.pcWeekStart, pcAgentSec: n.pcAgentSec, storageBytes: n.storageBytes,
});

function liveSeconds(open: Record<string, Open>, ws: number, now: number): number {
  let s = 0;
  for (const o of Object.values(open)) {
    const end = Math.min(now, o.since + MAX_JOB_MS);
    s += Math.max(0, (end - Math.max(o.since, ws)) / 1000);
  }
  return s;
}
const pcUsed = (c: Ctx) => c.n.pcSeconds + liveSeconds(c.n.pcOpen, c.n.windowStart, c.now);

/** Reads plan + usage in one transaction. It only WRITES when something really changed (faster, no write contention). */
async function tx<T>(uid: string, fn: (c: Ctx) => T): Promise<T> {
  return db().runTransaction(async (t) => {
    const [ps, us] = await Promise.all([t.get(planRef(uid)), t.get(usageRef(uid))]);
    const now = Date.now();
    const doc = ps.data() as PlanDoc | undefined;
    const access = accessOf(doc, now);
    const plan = limitsFor(access, doc, now);
    const stored = us.data() as UsageDoc | undefined;
    const n = norm(stored, plan, now);
    const trialing = Boolean(doc?.trialing) && access === "paid";
    const c: Ctx = { plan, access, n, now, patch: {}, doc, dirty: false, feat: stored?.feat, trialing,
      pcLimit: pcLimitSeconds({ trialing, plan: plan.id, planPcSeconds: plan.pcSeconds }) };
    const out = fn(c);
    const rolled = !stored || n.windowStart !== Number(stored.windowStart)
      || n.tokenWeekStart !== Number(stored.tokenWeekStart) || n.diveMonthStart !== Number(stored.diveMonthStart)
      || n.pcWeekStart !== Number(stored.pcWeekStart);
    if (rolled || c.dirty || Object.keys(c.patch).length > 0) {
      t.set(usageRef(uid), { ...normPatch(n), ...c.patch }, { merge: true });
    }
    return out;
  });
}

/**
 * Limit errors (402) are shown to the user. A broken billing database is handled by lib/billing-policy.ts:
 * checks before work FAIL CLOSED (503, "try again"), writes after work are retried and, if they still fail, recorded in billingLost.
 */
const lost = (l: Lost) => db().collection("billingLost").add(l);
function guard<T>(mode: Mode, kind: string, uid: string, run: () => Promise<T>, fallback: T, detail?: unknown): Promise<T> {
  return guarded(run, { mode, kind, uid, fallback, detail, failOpen: envFailOpen(), onLost: lost, unavailable: () => new RequestError("Billing is temporarily unavailable, so this could not be started. Please try again in a moment.", 503) });
}

function limitError(what: string, c: Ctx) {
  const left = Math.max(60, (c.n.windowStart + c.plan.windowHours * 3600_000 - c.now) / 1000);
  const nx = nextPlan(c.plan.id);
  if (c.doc?.trialing && c.access === "paid") {
    const cap = TRIAL_HOURS[c.plan.id as TrialPlan] ?? 0;
    return new RequestError(
      `${what} limit reached on your ${c.plan.name} trial (${cap} cloud hours included). Your full ${c.plan.cloudHours ?? ""} hours start when the trial converts, or upgrade in Settings → Plans.`,
      402
    );
  }
  return new RequestError(
    `${what} limit reached on the ${c.plan.name} plan. It refreshes in ${fmtDuration(left)}.${nx ? ` Upgrade to ${nx.name} in Settings → Plans.` : ""}`,
    402
  );
}

// ---------------- tokens: one weekly pool, every surface ----------------
// Chat, cloud agent, own PC, own API key, plan engine and Venus Dive all draw
// from the same tokens/week (lib/plan-limits.ts). 80% = banner state (summary),
// 100% = NEW agent work blocked here; work already running finishes (the agent
// loop meters but does not re-gate mid-run), plain chat/history/files still work.
const tokensOf = (c: Ctx) => tokenState({
  plan: c.plan.id, usedThisWeek: c.n.tokensWeek, now: c.now,
  trialing: c.trialing, trialUsed: c.n.trialTokens, estimated: c.n.tokensEstimated,
});

export const assertTokens = async (uid: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await assertPaidAccess(uid); // trial-only: no plan/trial = no agent work (chat, dive, every token surface)
  await guard("gate", "assertTokens", uid, () =>
    tx(uid, (c) => {
      if (tokensOf(c).exhausted) throw new RequestError(tokenExhaustedMessage(c.plan.id, c.trialing), 402);
    }),
    undefined
  );
};

/** Meter tokens. `estimated` marks chars/4 counts (provider did not report usage). */
export const addTokens = (uid: string, tokens: number, opts: { estimated?: boolean; surface?: string } = {}) =>
  guard("meter", "addTokens", uid, () =>
    tx(uid, (c) => {
      const n = Math.max(0, Math.round(tokens));
      c.n.tokens += n;
      c.n.tokensWeek += n;
      if (c.trialing) c.n.trialTokens += n;
      if (opts.estimated) c.n.tokensEstimated = true;
      c.dirty = true;
    }),
    undefined,
    { tokens: Math.max(0, Math.round(tokens)), surface: opts.surface ?? "chat" }
  );

// ---------------- Venus Dive minutes ----------------
const diveOf = (c: Ctx, bucket: DiveBucket, sessionElapsedMinutes?: number): DiveState => diveState({
  plan: c.plan.id, bucket,
  usedInChatMinutes: c.n.diveInChatSec / 60,
  usedStandaloneMinutes: c.n.diveStandaloneSec / 60,
  now: c.now, trialing: c.trialing, trialUsedMinutes: c.n.trialDiveSec / 60,
  sessionElapsedMinutes,
});

/**
 * Meter one dive step and return the bucket state (minutes left, 1-min warning).
 * A NEW session is refused when the bucket is empty; a running session that
 * crosses the line gets `exhausted: true` so the caller finishes the current
 * action and stops cleanly instead of being cut mid-click.
 */
export async function meterDiveStep(uid: string, bucket: DiveBucket, sessionId: string): Promise<DiveState & { isNewSession: boolean }> {
  if (await unlimitedUser(uid)) {
    const st = diveState({ plan: "max", bucket, usedInChatMinutes: 0, usedStandaloneMinutes: 0 });
    return { ...st, limitMinutes: 0, minutesLeft: 9999, pctLeft: 100, warn1Min: false, exhausted: false, isNewSession: false };
  }
  const id = String(sessionId || "default").slice(0, 80);
  // Trial-only: a NEW dive session needs a plan/trial. A session already
  // running when a plan lapses finishes its current work, then stops.
  const existingSession = await usageRef(uid).get()
    .then((snap) => Boolean(((snap.data() as UsageDoc | undefined)?.diveSessions ?? {})[id]))
    .catch(() => false);
  if (!existingSession) await assertPaidAccess(uid);
  return guard("gate", "meterDiveStep", uid, () =>
    tx(uid, (c) => {
      const existing = c.n.diveSessions[id];
      const isNew = !existing;
      if (isNew) {
        const before = diveOf(c, bucket, 0);
        if (before.minutesLeft <= 0) throw new RequestError(diveExhaustedMessage(c.plan.id, bucket, c.trialing), 402);
        c.patch.diveSessions = { [id]: { bucket, startedAt: c.now, lastSeen: c.now } };
        return { ...before, isNewSession: true };
      }
      const elapsedSec = Math.max(0, Math.min(600, (c.now - existing.lastSeen) / 1000));
      if (existing.bucket === "in-chat") c.n.diveInChatSec += elapsedSec; else c.n.diveStandaloneSec += elapsedSec;
      if (c.trialing) c.n.trialDiveSec += elapsedSec;
      c.patch.diveSessions = { [id]: { ...existing, lastSeen: c.now } };
      c.dirty = true;
      const sessionMin = (c.now - existing.startedAt) / 60000;
      return { ...diveOf(c, existing.bucket, sessionMin), isNewSession: false };
    }),
    diveState({ plan: "free", bucket, usedInChatMinutes: 0, usedStandaloneMinutes: 0 }) as DiveState & { isNewSession: boolean }
  );
}

/** End a dive session (STOP/Finish): final seconds are metered, session forgotten. */
export const endDiveSession = (uid: string, sessionId: string) =>
  guard("meter", "endDiveSession", uid, () =>
    tx(uid, (c) => {
      const id = String(sessionId || "default").slice(0, 80);
      const existing = c.n.diveSessions[id];
      if (!existing) return;
      const elapsedSec = Math.max(0, Math.min(600, (c.now - existing.lastSeen) / 1000));
      if (existing.bucket === "in-chat") c.n.diveInChatSec += elapsedSec; else c.n.diveStandaloneSec += elapsedSec;
      if (c.trialing) c.n.trialDiveSec += elapsedSec;
      c.patch.diveSessions = { [id]: FieldValue.delete() };
      c.dirty = true;
    }),
    undefined, { sessionId }
  );

// ---------------- parallel cloud browsers / storage / own PC ----------------
const freshOpen = (open: Record<string, Open>, now: number) =>
  Object.values(open).filter((o) => now - Number(o.seen || o.since || 0) < MAX_JOB_MS).length;

/** Refuse a new cloud browser when the plan's parallel-browser cap is already running. */
export const assertCloudBrowserSlot = async (uid: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await assertPaidAccess(uid); // trial-only: no cloud browser without a plan/trial
  await guard("gate", "assertCloudBrowserSlot", uid, () =>
    tx(uid, (c) => {
      if (freshOpen(c.n.pcOpen, c.now) >= limitsForPlan(c.plan.id).parallelCloudBrowsers) {
        throw new RequestError(cloudBrowserMessage(c.plan.id), 402);
      }
    }), undefined);
};

export const assertStorage = async (uid: string, addBytes: number): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await guard("gate", "assertStorage", uid, () =>
    tx(uid, (c) => {
      if (c.n.storageBytes + Math.max(0, addBytes) > storageMaxBytes(c.plan.id)) {
        throw new RequestError(storageFullMessage(c.plan.id), 402);
      }
      c.n.storageBytes += Math.max(0, Math.round(addBytes));
      c.dirty = true;
    }), undefined);
};

export const releaseStorage = (uid: string, bytes: number) =>
  guard("meter", "releaseStorage", uid, () =>
    tx(uid, (c) => { c.n.storageBytes = Math.max(0, c.n.storageBytes - Math.max(0, Math.round(bytes))); c.dirty = true; }),
    undefined, { bytes });

/** Register an own computer; refuses beyond the plan's connected-PC cap. */
export const assertPcDevice = async (uid: string, deviceId: string, name?: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  const id = String(deviceId || "").slice(0, 120);
  if (!id) return;
  await guard("gate", "assertPcDevice", uid, () =>
    tx(uid, (c) => {
      const devices = { ...c.n.pcDevices };
      for (const [k, v] of Object.entries(devices)) if (c.now - Number(v.lastSeen || 0) > 30 * DAY) delete devices[k];
      if (!devices[id] && Object.keys(devices).length >= limitsForPlan(c.plan.id).pcsConnected) {
        throw new RequestError(pcConnectedMessage(c.plan.id), 402);
      }
      devices[id] = { name: String(name || devices[id]?.name || "").slice(0, 80), lastSeen: c.now };
      c.patch.pcDevices = devices;
    }), undefined);
};

/** Own-PC agent work: weekly hours + parallel PC agents, metered like dive sessions. */
export async function meterPcAgent(uid: string, jobId: string): Promise<{ hoursLeft: number; warn: boolean }> {
  if (await unlimitedUser(uid)) return { hoursLeft: 9999, warn: false };
  const id = String(jobId || "default").slice(0, 80);
  // Trial-only: a NEW own-PC agent job needs a plan/trial; a job already
  // running when a plan lapses finishes, then stops.
  const existingJob = await usageRef(uid).get()
    .then((snap) => Boolean(((snap.data() as UsageDoc | undefined)?.pcAgentOpen ?? {})[id]))
    .catch(() => false);
  if (!existingJob) await assertPaidAccess(uid);
  return guard("gate", "meterPcAgent", uid, () =>
    tx(uid, (c) => {
      const lim = limitsForPlan(c.plan.id);
      const existing = c.n.pcAgentOpen[id];
      if (!existing) {
        if (c.n.pcAgentSec >= lim.pcAgentHoursPerWeek * 3600) throw new RequestError(pcHoursMessage(c.plan.id), 402);
        if (freshOpen(c.n.pcAgentOpen, c.now) >= lim.parallelPcAgents) {
          throw new RequestError(`Your plan runs ${lim.parallelPcAgents} agent${lim.parallelPcAgents === 1 ? "" : "s"} on your own PC at a time. Wait for one to finish, or upgrade in Settings → Plans.`, 402);
        }
        c.patch.pcAgentOpen = { [id]: { sandboxId: id, since: c.now, seen: c.now } };
      } else {
        const elapsed = Math.max(0, Math.min(3600, (c.now - existing.seen) / 1000));
        c.n.pcAgentSec += elapsed;
        c.patch.pcAgentOpen = { [id]: { ...existing, seen: c.now } };
        c.dirty = true;
      }
      const left = Math.max(0, lim.pcAgentHoursPerWeek - c.n.pcAgentSec / 3600);
      return { hoursLeft: Math.round(left * 10) / 10, warn: left <= 1 };
    }), { hoursLeft: 0, warn: true });
}

export const endPcAgent = (uid: string, jobId: string) =>
  guard("meter", "endPcAgent", uid, () =>
    tx(uid, (c) => {
      const id = String(jobId || "default").slice(0, 80);
      const existing = c.n.pcAgentOpen[id];
      if (!existing) return;
      c.n.pcAgentSec += Math.max(0, Math.min(3600, (c.now - existing.seen) / 1000));
      c.patch.pcAgentOpen = { [id]: FieldValue.delete() };
      c.dirty = true;
    }), undefined, { jobId });

// ---------------- computer time ----------------
export const assertPcAllowed = async (uid: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await assertPaidAccess(uid); // trial-only: no cloud computer without a plan/trial (own E2B key included)
  await guard("gate", "assertPcAllowed", uid, () =>
    tx(uid, (c) => {
      if (c.pcLimit !== null && pcUsed(c) >= c.pcLimit) throw limitError("Computer agent time", c);
    }),
    undefined
  );
};

// "not used up yet" is remembered for 20 seconds, so a status poll does not hit the database every time
const notExhaustedAt = new Map<string, number>();
export const pcExhausted = async (uid: string): Promise<boolean> => {
  if (await unlimitedUser(uid)) return false;
  const hit = notExhaustedAt.get(uid);
  if (hit && Date.now() - hit < 20_000) return false;
  // a poll that can end a job that is already running: a database blip must not kill it (starting a job is gated by assertPcAllowed)
  const r = await guard("meter", "pcExhausted", uid, () => tx(uid, (c) => c.pcLimit !== null && pcUsed(c) >= c.pcLimit), false);
  if (!r) {
    if (notExhaustedAt.size > 500) notExhaustedAt.clear();
    notExhaustedAt.set(uid, Date.now());
  }
  return r;
};

export const openPcJob = (uid: string, jobId: string, sandboxId: string) => {
  notExhaustedAt.delete(uid);
  return guard("meter", "openPcJob", uid, () =>
    tx(uid, (c) => {
      c.patch.pcOpen = { [jobId]: { sandboxId, since: c.now, seen: c.now } };
    }),
    undefined,
    { jobId }
  );
};

// "I saw this job running" is written at most every 25 seconds per job
const lastTouch = new Map<string, number>();
export const touchPcSeen = async (uid: string, jobId: string): Promise<void> => {
  const k = `${uid}:${jobId}`;
  const now = Date.now();
  if (now - (lastTouch.get(k) ?? 0) < 25_000) return;
  if (lastTouch.size > 500) lastTouch.clear();
  lastTouch.set(k, now);
  await guard("meter", "touchPcSeen", uid, () =>
    tx(uid, (c) => {
      const o = c.n.pcOpen[jobId];
      if (o) c.patch.pcOpen = { [jobId]: { ...o, seen: c.now } };
    }),
    undefined,
    { jobId }
  );
};

/** Idempotent: closing a job twice adds its time only once. */
export const settlePcJob = (uid: string, jobId: string, endMs: number) => {
  notExhaustedAt.delete(uid);
  return guard("meter", "settlePcJob", uid, () =>
    tx(uid, (c) => {
      const o = c.n.pcOpen[jobId];
      if (!o) return;
      const end = Math.min(endMs || c.now, o.since + MAX_JOB_MS);
      c.n.pcSeconds += Math.max(0, (end - Math.max(o.since, c.n.windowStart)) / 1000);
      c.patch.pcOpen = { [jobId]: FieldValue.delete() };
      c.dirty = true;
    }),
    undefined,
    { jobId, endMs }
  );
};

export const listOpenPcJobs = async (uid: string): Promise<Record<string, Open>> => {
  try {
    return ((await usageRef(uid).get()).data() as UsageDoc | undefined)?.pcOpen ?? {};
  } catch {
    return {};
  }
};

// ---------------- daily features: Venus Pro videos and Venus Apps websites ----------------
export type Feature = "video" | "site";
const FEATURE_LABEL: Record<Feature, string> = { video: "Video", site: "Website" };
const featureLimitOf = (plan: PlanDef, kind: Feature) => (kind === "video" ? plan.videosPerDay : plan.sitesPerDay);

/**
 * Counts one video / website for today (a rolling 24 hours that starts with the first one).
 * The same key (a video project id, a code workspace id) is counted only once, so finishing or fixing the same thing is free,
 * BUT only for a few repeats: the key is chosen by the browser, so without a cap one id could be reused for unlimited videos.
 * After FREE_REPEATS repeats of one key inside the window, the next one counts as a new video / website.
 * Throws a 402 limit error when today's allowance is used up.
 */
const FREE_REPEATS = 3;

export async function consumeFeature(uid: string, kind: Feature, key: string): Promise<void> {
  if (!uid || (await unlimitedUser(uid))) return;
  await assertPaidAccess(uid); // trial-only: no video/website generation without a plan/trial
  const id = String(key || "default").slice(0, 120);
  await guard("gate", "consumeFeature:" + kind, uid, () =>
    db().runTransaction(async (t) => {
      const [ps, us] = await Promise.all([t.get(planRef(uid)), t.get(usageRef(uid))]);
      const now = Date.now();
      const pdoc = ps.data() as PlanDoc | undefined;
      const access = accessOf(pdoc, now);
      const plan = limitsFor(access, pdoc, now);
      const stored = ((us.data() as UsageDoc | undefined)?.feat ?? {})[kind];
      const live = Boolean(stored?.since) && now - Number(stored?.since) < DAY;
      const since = live ? Number(stored?.since) : now;
      const count = live ? Number(stored?.count) || 0 : 0;
      const recent = live ? stored?.recent ?? [] : [];
      const reuse: Record<string, number> = live ? { ...(stored?.reuse ?? {}) } : {};

      // same thing again: free, but only FREE_REPEATS times per window
      if (recent.includes(id)) {
        const used = Number(reuse[id]) || 0;
        if (used < FREE_REPEATS) {
          t.set(usageRef(uid), { feat: { [kind]: { since, count, recent, reuse: { ...reuse, [id]: used + 1 } } } }, { merge: true });
          return;
        }
      }

      const limit = featureLimitOf(plan, kind);
      if (count >= limit) {
        const nx = nextPlan(plan.id);
        throw new RequestError(
          `${FEATURE_LABEL[kind]} limit reached on the ${plan.name} plan (${limit.toLocaleString("en-US")} per day). It refreshes in ${fmtDuration(Math.max(60, (since + DAY - now) / 1000))}.${nx ? ` Upgrade to ${nx.name} in Settings → Plans.` : ""}`,
          402
        );
      }
      // counts as a new one: it gets a fresh repeat allowance
      const nextRecent = [...recent.filter((r) => r !== id), id].slice(-50);
      const nextReuse: Record<string, number> = { [id]: 0 };
      for (const r of nextRecent) if (r !== id && reuse[r]) nextReuse[r] = reuse[r];
      t.set(usageRef(uid), { feat: { [kind]: { since, count: count + 1, recent: nextRecent, reuse: nextReuse } } }, { merge: true });
    }),
    undefined
  );
}

const featureState = (c: Ctx, kind: Feature, unlimited: boolean) => {
  const f = c.feat?.[kind];
  const live = Boolean(f?.since) && c.now - Number(f?.since) < DAY;
  return {
    used: live ? Number(f?.count) || 0 : 0,
    limit: unlimited ? null : featureLimitOf(c.plan, kind),
    resetsAt: live ? Number(f?.since) + DAY : null,
  };
};

const pct = (used: number, limit: number | null) => (limit ? Math.min(100, Math.round((used / limit) * 100)) : 0);

// ---------------- what the UI shows ----------------
export async function billingSummary(uid: string) {
  const unlimited = await unlimitedUser(uid);
  return tx(uid, (c) => {
    const tok = tokensOf(c);
    const tokenLimit = unlimited ? null : tok.limit;
    const pcLimit = unlimited ? null : c.pcLimit;
    const lim = limitsForPlan(unlimited ? "max" : c.plan.id);
    const diveIn = diveOf(c, "in-chat");
    const diveOut = diveOf(c, "standalone");
    const cloudBar = barState(pcUsed(c) / 3600, unlimited ? null : (c.pcLimit === null ? null : c.pcLimit / 3600));
    const pcAgentBar = barState(c.n.pcAgentSec / 3600, unlimited ? null : lim.pcAgentHoursPerWeek);
    const storageBar = barState(c.n.storageBytes, unlimited ? null : storageMaxBytes(c.plan.id));
    const trial = unlimited ? null : trialStatus(c.doc, c.now);
    return {
      plan: c.plan.id,
      /** free = the Free plan (own keys) · paid = a paid plan (the owner is always paid) */
      access: (unlimited ? "paid" : c.access) as Access,
      /** Trial-only: true = this account may run the agent (owner, paid or trial). false = upgrade screen, history/files stay readable. */
      canRun: unlimited || c.access === "paid",
      upgradeRequired: !unlimited && c.access !== "paid",
      /** true = the platform's cloud computer is included (paid plan or owner) */
      managed: unlimited || c.access === "paid",
      cloudHours: unlimited ? null : trial?.active ? trial.hoursCap : c.plan.cloudHours,
      /** $1/$5 trial state for the banner + Settings → Plans (null when not trialing). */
      trial,
      /** First-time buyer: pricing/checkout may show the trial offer. The checkout re-checks email history server-side. */
      trialEligible: !unlimited && trialEligibility({
        trialUsedAt: c.doc?.trialUsedAt, everPaidAt: c.doc?.everPaidAt,
        legacyTrial: Boolean(c.doc?.trial), hadPaidPlan: Boolean(c.doc?.plan && c.doc.plan !== "free"),
      }).eligible,
      machine: machineForPlan(unlimited ? "max" : c.plan.id),
      // false = this plan's bigger browser template is not set up on the server yet, so a
      // new browser really runs at the standard size — the UI must say so, not claim the
      // plan size. (Same rule as machineConfiguredForPlan in lib/e2b-server.ts.)
      machineConfigured: (unlimited ? "max" : c.plan.id) === "free" || Boolean(String(process.env[`E2B_TEMPLATE_${(unlimited ? "max" : c.plan.id).toUpperCase()}`] ?? "").trim()),
      status: c.doc?.status ?? "none",
      cancelled: Boolean(c.doc?.cancelled),
      pastDue: Boolean(c.doc?.pastDue) && c.access === "paid",
      provider: c.doc?.provider ?? null,
      manageUrl: c.doc?.manageUrl ?? null,
      accessUntil: c.doc?.accessUntil ?? null,
      renewsAt: c.doc?.renewsAt ?? null,
      mult: c.plan.mult,
      rel: c.plan.rel,
      windowHours: c.plan.windowHours,
      windowEndsAt: c.n.windowStart + c.plan.windowHours * 3600_000,
      tokens: {
        used: Math.round(c.n.tokensWeek), limit: tokenLimit, pct: unlimited ? 0 : tok.pctUsed,
        pctLeft: unlimited ? 100 : tok.pctLeft, warn80: !unlimited && tok.warn80,
        exhausted: !unlimited && tok.exhausted, resetsAt: tok.resetsAt, estimated: tok.estimated,
      },
      pc: { usedSeconds: Math.round(pcUsed(c)), limitSeconds: pcLimit, pct: pct(pcUsed(c), pcLimit), alwaysOn: c.plan.alwaysOn },
      /** Full limits picture for Usage/Settings bars (lib/plan-limits.ts). Coworkers: unlimited, always. */
      limits: {
        coworkers: "unlimited" as const,
        parallelAgents: lim.parallelAgents,
        groupMax: lim.groupMax,
        parallelCloudBrowsers: lim.parallelCloudBrowsers,
        uploadMaxMB: lim.uploadMaxMB,
        tokens: {
          used: Math.round(c.n.tokensWeek), limit: tokenLimit,
          pctUsed: unlimited ? 0 : tok.pctUsed, pctLeft: unlimited ? 100 : tok.pctLeft,
          warn80: !unlimited && tok.warn80, exhausted: !unlimited && tok.exhausted,
          resetsAt: tok.resetsAt, estimated: tok.estimated,
        },
        cloud: {
          usedHours: Math.round((pcUsed(c) / 3600) * 10) / 10,
          limitHours: unlimited || c.pcLimit === null ? null : Math.round((c.pcLimit / 3600) * 10) / 10,
          ownE2bKey: c.plan.ownE2bKey, ...cloudBar,
        },
        dive: {
          combined: lim.diveMinutesPerMonth.combined,
          sessionCapMinutes: lim.diveSessionCapMinutes,
          inChat: { usedMinutes: diveIn.usedMinutes, limitMinutes: unlimited ? null : diveIn.limitMinutes, minutesLeft: unlimited ? null : diveIn.minutesLeft, pctLeft: diveIn.pctLeft },
          standalone: { usedMinutes: diveOut.usedMinutes, limitMinutes: unlimited ? null : diveOut.limitMinutes, minutesLeft: unlimited ? null : diveOut.minutesLeft, pctLeft: diveOut.pctLeft },
          resetsAt: diveIn.resetsAt,
        },
        pcAgent: {
          usedHours: Math.round((c.n.pcAgentSec / 3600) * 10) / 10,
          limitHours: unlimited ? null : lim.pcAgentHoursPerWeek,
          pcsConnected: lim.pcsConnected, parallelPcAgents: lim.parallelPcAgents, ...pcAgentBar,
        },
        storage: {
          usedGB: Math.round((c.n.storageBytes / 1024 ** 3) * 100) / 100,
          limitGB: unlimited ? null : lim.storageGB, ...storageBar,
        },
      },
      video: featureState(c, "video", unlimited),
      site: featureState(c, "site", unlimited),
      label: unlimited ? "Owner · unlimited" : c.plan.rel,
    };
  });
}

// ---------------- access gate ----------------
/** The state of the account: owner = always paid. Never throws (a failed read counts as "unknown" = null). */
/** The plan whose machine size a new cloud browser gets. Owner = Max size. Never throws (Free on a failed read). */
export async function planIdFor(uid: string): Promise<PlanId> {
  if (!uid) return "free";
  try {
    if (await unlimitedUser(uid)) return "max";
    return effectivePlan((await planRef(uid).get()).data() as PlanDoc | undefined);
  } catch { return "free"; }
}

export async function accessFor(uid: string): Promise<Access | null> {
  if (await unlimitedUser(uid)) return "paid";
  try { return accessOf((await planRef(uid).get()).data() as PlanDoc | undefined); } catch { return null; }
}

/**
 * Called before ANY agent run starts (start button, routines, missions, channels all go through startRun).
 * Trial-only (23 Dec 2026): an account with no plan/trial is refused here, server-side,
 * with the calm trial message — history, files and settings stay readable.
 * Paid/trial accounts are then checked against the weekly token pool at 100%
 * (new work only — running work finishes, chats/files stay open). The owner is never refused.
 */
export async function assertCanRun(uid: string, _chatId?: string): Promise<void> {
  if (!uid) return;
  await assertPaidAccess(uid);
  // New agent work draws from the weekly token pool: at 100% it is refused here,
  // before the run starts. A run already going finishes (no mid-run re-gate).
  await assertTokens(uid);
}

// ---------------- who may use the platform's cloud computer (the server's E2B key) ----------------
const managedCache = new Map<string, { at: number; ok: boolean }>();

/**
 * true  = this account may use the platform's E2B key: the owner, or a person with an active PAID plan.
 * false = Free plan: the cloud computer must run on the person's own E2B key.
 * A failed read counts as false (the platform key is never handed out by accident). Remembered for 15 seconds.
 */
export async function managedCloudAllowed(uid: string): Promise<boolean> {
  if (!uid) return false;
  const hit = managedCache.get(uid);
  if (hit && Date.now() - hit.at < 15_000) return hit.ok;
  let ok = false;
  try {
    ok = (await unlimitedUser(uid)) || accessOf((await planRef(uid).get()).data() as PlanDoc | undefined) === "paid";
  } catch { ok = false; }
  if (managedCache.size > 500) managedCache.clear();
  managedCache.set(uid, { at: Date.now(), ok });
  return ok;
}

/** A new plan just started: lift the "limit reached" hold that was armed before, give a fresh usage window and wake tasks that were waiting. */
async function releaseAfterUpgrade(uid: string, resetUsage: boolean): Promise<void> {
  managedCache.delete(uid);
  clearPaidAccessCache(uid); // the trial/plan just started: the next run must not wait out the cache
  try { await base(uid).doc("latch").delete(); } catch { /* none */ }
  if (resetUsage) { try { await usageRef(uid).set({ windowStart: Date.now(), tokens: 0, pcSeconds: 0, trialTokens: 0, trialDiveSec: 0 }, { merge: true }); } catch { /* the window rolls by itself */ } }
  try {
    const S = createStore(db() as unknown as DbLike);
    for (const r of await S.listRuns(uid, 30)) if (r.status === "budget") await S.setQueue(uid, r.id, "run", Date.now() - 1);
  } catch { /* the scheduler tick still picks them up */ }
}

// ---------------- checkout signature (ties a payment to a user) ----------------
function secret() {
  const s = process.env.ROUTINE_RUNNER_SECRET;
  if (!s || s.length < 32) throw new Error("ROUTINE_RUNNER_SECRET must be set (32+ characters).");
  return s;
}
export const signCheckout = (uid: string, plan: string, trial = false) =>
  createHmac("sha256", secret()).update(`checkout:${uid}:${plan}${trial ? ":trial" : ""}`).digest("base64url").slice(0, 32);

export function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export const verifyCheckout = (uid: string, plan: string, sig: string, trial = false) =>
  Boolean(uid && plan && sig) && safeEq(sig, signCheckout(uid, plan, trial));

// ---------------- Paddle ----------------
/** NEXT_PUBLIC_PADDLE_ENV=production uses the live Paddle. Anything else is the Sandbox (safe default: no real money moves). */
const paddleLive = () => (process.env.NEXT_PUBLIC_PADDLE_ENV || "").trim().toLowerCase() === "production";
const paddleApi = () => (paddleLive() ? "https://api.paddle.com" : "https://sandbox-api.paddle.com");

/** What the browser needs to open Paddle.js (the client-side token is public by design). */
export const paddleClientConfig = () => ({
  token: (process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN || "").trim(),
  env: (paddleLive() ? "production" : "sandbox") as "production" | "sandbox",
});

async function pd(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const key = (process.env.PADDLE_API_KEY || "").trim();
  if (!key) throw new Error("PADDLE_API_KEY is not set on the server.");
  const r = await fetch(`${paddleApi()}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(`Paddle API: ${String(j?.error?.detail ?? r.status).slice(0, 160)}`);
  return j;
}

/**
 * Builds the payment for a plan ON THE FLY: nothing has to exist in the Paddle catalog. The price comes from lib/plans.ts
 * (one monthly price, quantity fixed to 1, NO trial). Paddle gets a non-catalog price + product, and returns a transaction id
 * that Paddle.js opens as a checkout inside our own page. The transaction is remembered here, so a later webhook knows who bought what.
 * Needs: Paddle -> Checkout -> Checkout settings -> Default payment link (any page on your domain, for example /checkout).
 */
export async function createPaddleCheckout(uid: string, plan: PlanId): Promise<string> {
  const p = planById(plan);
  if (!isPaid(plan)) throw new RequestError("Pick a paid plan.", 400);
  const j = await pd("/transactions", {
    method: "POST",
    body: {
      items: [{
        quantity: 1,
        price: {
          name: "Monthly",
          description: `${fullName(p)} (monthly)`,
          billing_cycle: { interval: "month", frequency: 1 },
          unit_price: { amount: String(Math.round(p.price * 100)), currency_code: "USD" },
          quantity: { minimum: 1, maximum: 1 },
          product: { name: fullName(p), description: p.tagline, tax_category: "standard" },
        },
      }],
      collection_mode: "automatic",
      custom_data: { uid, plan, sig: signCheckout(uid, plan) },
    },
  });
  const id = String(j.data?.id ?? "");
  if (!id) throw new Error("Paddle did not return a transaction.");
  await db().collection("billingIndex").doc(id).set({ uid, plan, at: Date.now() });
  return id;
}

/** A webhook proves itself with the Paddle-Signature header (see lib/paddle-signature.ts). The RAW body must be used. */
export const verifyPaddleSignature = (raw: string, header: string): boolean =>
  verifyBySecret(raw, header, (process.env.PADDLE_WEBHOOK_SECRET || "").trim());

export async function logEvent(kind: string, data: Record<string, unknown>) {
  try {
    await db().collection("billingEvents").add({ at: Date.now(), kind, ...JSON.parse(JSON.stringify(data)) });
  } catch {
    /* the log is best effort */
  }
}

/** Start and length of the period a transaction paid for (Paddle sends billing_period; else one month from now). */
export function periodOfTransaction(tx: Obj, now = Date.now()): { at: number; periodMs: number } {
  const starts = Date.parse(String(tx.billing_period?.starts_at ?? ""));
  const ends = Date.parse(String(tx.billing_period?.ends_at ?? ""));
  if (starts && ends && ends > starts && ends - starts <= 400 * DAY) return { at: starts, periodMs: ends - starts };
  return { at: Date.parse(String(tx.billed_at ?? tx.created_at ?? "")) || now, periodMs: 31 * DAY };
}

/**
 * Who paid, and for which plan? Our own records decide, never the webhook alone:
 *  1. the transaction was created by createPaddleCheckout (billingIndex has its id)
 *  2. a renewal of a subscription we already know
 *  3. the signed custom_data of the checkout (uid + plan + signature)
 */
export async function whoPaid(tx: Obj): Promise<{ uid: string; plan: PlanId; how: "checkout" | "subscription" | "signed" } | null> {
  const byTx = await uidByKey(String(tx.id ?? ""));
  if (byTx && isPaid(byTx.plan)) return { ...byTx, how: "checkout" };
  const bySub = await uidByKey(String(tx.subscription_id ?? ""));
  if (bySub && isPaid(bySub.plan)) return { ...bySub, how: "subscription" };
  const c = (tx.custom_data && typeof tx.custom_data === "object" ? tx.custom_data : {}) as Record<string, any>;
  const uid = String(c.uid ?? ""), plan = String(c.plan ?? "");
  if (isPaid(plan) && verifyCheckout(uid, plan, String(c.sig ?? ""))) return { uid, plan: plan as PlanId, how: "signed" };
  return null;
}

/**
 * There is no free trial any more. A transaction that costs 0 (a trial, a 100% discount, anything free) must NEVER give access.
 * Paddle sends amounts in the smallest currency unit as text, e.g. "1900".
 */
export function isFreeTransaction(tx: Obj): boolean {
  return Number(tx.details?.totals?.total ?? NaN) === 0;
}

export async function activatePlan(
  uid: string,
  plan: PlanId,
  o: { subscriptionId?: string; saleId?: string; email?: string; periodMs: number; at: number; provider?: string; manageUrl?: string }
): Promise<boolean> {
  // always remember which subscription / sale belongs to this user, so later events find them
  for (const k of [o.subscriptionId, o.saleId]) if (k) await db().collection("billingIndex").doc(k).set({ uid, plan, at: Date.now() });

  const renewsAt = o.at + o.periodMs;
  // An old receipt / replayed ping whose paid period is already over must never switch a plan on
  // (or overwrite the plan the person has now with an expired one).
  if (renewsAt + GRACE_MS <= Date.now()) {
    await logEvent("ignored_expired_plan", { uid, plan, saleId: o.saleId, subscriptionId: o.subscriptionId, renewsAt });
    return false;
  }

  // Decide and write in one transaction: two pings racing (upgrade + old renewal) cannot leave the
  // lower plan on top, and a lower plan never replaces a bigger active one — cancelled or not,
  // because the bigger plan is still paid for until its period ends.
  const outcome = await db().runTransaction(async (t) => {
    const cur = (await t.get(planRef(uid))).data() as PlanDoc | undefined;
    const curId = effectivePlan(cur);
    const sameSub = Boolean(o.subscriptionId) && cur?.subscriptionId === o.subscriptionId;
    if (!sameSub && curId !== "free" && !cur?.trialing && planById(plan).price < planById(curId).price) {
      return { done: false, curId, trial: Boolean(cur?.trial), trialing: Boolean(cur?.trialing) };
    }
    // A replay of an older sale of the same plan must not shorten the period already paid for.
    if (curId === plan && Number(cur?.renewsAt || 0) >= renewsAt && cur?.status === "active") {
      // A duplicate / replayed success still proves the renewal recovered: clear any past-due flag.
      if (cur?.pastDue) t.set(planRef(uid), { pastDue: false, ...(o.manageUrl ? { manageUrl: o.manageUrl } : {}), updatedAt: Date.now() }, { merge: true });
      return { done: false, curId, trial: Boolean(cur?.trial), trialing: Boolean(cur?.trialing) };
    }
    const doc: Record<string, unknown> = {
      plan, status: "active", cancelled: false, pastDue: false, renewsAt, accessUntil: renewsAt + GRACE_MS,
      ...(o.provider ? { provider: o.provider } : {}),
      ...(o.manageUrl ? { manageUrl: o.manageUrl } : {}),
      trial: FieldValue.delete(), // clean legacy free-trial record
      trialing: FieldValue.delete(), trialEndsAt: FieldValue.delete(), // conversion / full purchase ends any trial
      everPaidAt: Number(cur?.everPaidAt || 0) || Date.now(), // never cleared: past buyers get no trial offer
      // trialUsedAt is kept on purpose: one trial per account, ever
      subscriptionId: o.subscriptionId ?? FieldValue.delete(),
      ...(o.saleId ? { saleId: o.saleId } : {}),
      ...(o.email ? { email: o.email } : {}),
      updatedAt: Date.now(),
    };
    t.set(planRef(uid), doc, { merge: true });
    return { done: true, curId, trial: Boolean(cur?.trial), trialing: Boolean(cur?.trialing) };
  });
  if (!outcome.done) {
    await logEvent("ignored_lower_plan", { uid, plan, current: outcome.curId, saleId: o.saleId, subscriptionId: o.subscriptionId });
    return false;
  }
  await logEvent("activated", { uid, plan, saleId: o.saleId, subscriptionId: o.subscriptionId });
  // a new plan must work AT ONCE: lift the old limit hold and give a fresh window
  // Conversion from a trial grants the FULL hours fresh: unused trial hours do not carry over, and trial usage does not eat the month.
  await releaseAfterUpgrade(uid, outcome.curId !== plan || outcome.trial || outcome.trialing);
  return true;
}

// ---------------- $1/$5 trial (lib/trial-core.ts) ----------------
const emailKey = (email: string) =>
  createHmac("sha256", "venus-trial-email").update(email.trim().toLowerCase()).digest("hex");

/** Remember that this email used a trial / paid plan, so a fresh account with the same email gets no second trial. */
export async function recordBillingEmail(email: string | undefined, uid: string): Promise<void> {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return;
  try {
    await db().collection("trialEmailIndex").doc(emailKey(e)).set({ uid, at: Date.now() }, { merge: true });
  } catch { /* best effort; account-level flags still apply */ }
}

async function emailUsedBefore(email: string | undefined, uid: string): Promise<boolean> {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return false;
  try {
    const d = (await db().collection("trialEmailIndex").doc(emailKey(e)).get()).data();
    return Boolean(d && String(d.uid ?? "") !== uid);
  } catch { return false; }
}

/**
 * First-time-buyer check for the trial offer, from our own records only:
 * account flags (trialUsedAt / everPaidAt), any past paid plan doc, any
 * billingIndex activation, and the per-email index. Whop's
 * trial_eligibility: once_per_variant is the second lock at checkout.
 */
export async function trialEligibilityFor(uid: string, email?: string): Promise<{ eligible: boolean; reason: string }> {
  if (await unlimitedUser(uid)) return { eligible: false, reason: "owner account already has full access" };
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  let hasBillingRecord = false;
  try {
    hasBillingRecord = !(await db().collection("billingIndex").where("uid", "==", uid).limit(1).get()).empty;
  } catch { /* flags below still decide */ }
  return trialEligibility({
    trialUsedAt: cur?.trialUsedAt,
    everPaidAt: cur?.everPaidAt,
    legacyTrial: Boolean(cur?.trial),
    hadPaidPlan: Boolean(cur?.plan && cur.plan !== "free"),
    hasBillingRecord,
    emailUsed: await emailUsedBefore(email, uid),
  });
}

/**
 * Grant the $1/$5 trial: plan access until trialEndsAt with capped cloud
 * hours (pcLimitSeconds), fresh usage window, trialUsedAt set forever.
 * Duplicate deliveries of the same trial membership never re-grant hours.
 * Returns the decision so the webhook can log / save unclaimed payments.
 */
export async function activateTrialPlan(
  uid: string,
  plan: PlanId,
  o: { subscriptionId?: string; saleId?: string; email?: string; trialEndsAt: number; provider?: string; manageUrl?: string }
): Promise<"grant" | "duplicate" | "blocked_trial_used" | "blocked_paid_plan"> {
  for (const k of [o.subscriptionId, o.saleId]) if (k) await db().collection("billingIndex").doc(k).set({ uid, plan, at: Date.now() });
  const decision = await db().runTransaction(async (t) => {
    const cur = (await t.get(planRef(uid))).data() as PlanDoc | undefined;
    const d = trialActivationDecision(cur, o.subscriptionId ?? "");
    if (d === "duplicate") {
      // Same trial seen again (activated + payment.succeeded, or a retry, or a
      // cancellation undone): keep access, clear flags, NEVER reset usage.
      t.set(planRef(uid), {
        cancelled: false, pastDue: false,
        ...(o.manageUrl ? { manageUrl: o.manageUrl } : {}),
        ...(o.email ? { email: o.email } : {}),
        updatedAt: Date.now(),
      }, { merge: true });
      return d;
    }
    if (d !== "grant") return d;
    t.set(planRef(uid), {
      plan, status: "active", cancelled: false, pastDue: false,
      trialing: true, trialEndsAt: o.trialEndsAt,
      renewsAt: o.trialEndsAt, accessUntil: o.trialEndsAt, // no grace past trial end; a failed conversion adds it via markPastDue
      trialUsedAt: Date.now(),
      trial: FieldValue.delete(),
      ...(o.provider ? { provider: o.provider } : {}),
      ...(o.manageUrl ? { manageUrl: o.manageUrl } : {}),
      subscriptionId: o.subscriptionId ?? FieldValue.delete(),
      ...(o.saleId ? { saleId: o.saleId } : {}),
      ...(o.email ? { email: o.email } : {}),
      updatedAt: Date.now(),
    }, { merge: true });
    return d;
  });
  if (decision === "grant") {
    await recordBillingEmail(o.email, uid);
    await logEvent("trial_started", { uid, plan, subscriptionId: o.subscriptionId, trialEndsAt: o.trialEndsAt });
    await releaseAfterUpgrade(uid, true); // fresh usage window for the capped trial hours
  } else {
    await logEvent("trial_activation_" + decision, { uid, plan, subscriptionId: o.subscriptionId });
  }
  return decision;
}

/**
 * Why this person must not start a checkout for `plan` right now, or null when they may.
 * Buying the same (or a lower) plan again would charge them twice for one plan; renewing a
 * cancelled plan and upgrading to a bigger one are fine.
 */
export async function checkoutBlockReason(uid: string, plan: PlanId): Promise<string | null> {
  if (await unlimitedUser(uid)) return "This account already has full access. No payment is needed.";
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const curId = effectivePlan(cur);
  if (curId === "free") return null;
  const curPrice = planById(curId).price, wantPrice = planById(plan).price;
  if (wantPrice < curPrice) return `You already have the bigger ${planById(curId).name} plan. A smaller plan would charge you twice, so checkout is blocked.`;
  if (wantPrice === curPrice && !cur?.cancelled) return `Your ${planById(curId).name} plan is already active. Buying it again would charge you twice.`;
  return null;
}

/** True when this subscription / sale is the one that currently powers the user's plan. Old ones must not end it. */
export async function isCurrentPlanKey(uid: string, key: string): Promise<boolean> {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  if (!cur) return true;
  if (!cur.subscriptionId && !cur.saleId) return true;
  return cur.subscriptionId === key || cur.saleId === key;
}

export async function markCancelled(uid: string) {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  // paid period stays usable; no renewal will arrive, so access simply runs out
  // Keep whatever access was already paid for; never shorten it because a date was missing.
  const until = Math.max(Number(cur?.accessUntil || 0), Number(cur?.renewsAt || 0));
  await planRef(uid).set({ cancelled: true, ...(until ? { accessUntil: Math.min(until, Number(cur?.renewsAt || until)) } : {}), updatedAt: Date.now() }, { merge: true });
  await logEvent("cancelled", { uid });
}

/**
 * A renewal payment failed and the provider is retrying it. Access does NOT stop at once:
 * the paid period plus the normal grace window stays usable, and the UI shows a clear
 * "payment failed, update your card" state instead of silently dropping to Free.
 */
export async function markPastDue(uid: string) {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  if (!cur || cur.status !== "active") return;
  const until = Math.max(Number(cur.accessUntil || 0), Number(cur.renewsAt || 0) + GRACE_MS); // capped: repeated failures never extend access further
  await planRef(uid).set({ pastDue: true, accessUntil: until, updatedAt: Date.now() }, { merge: true });
  await logEvent("past_due", { uid, accessUntil: until });
}

export async function endPlan(uid: string, why: string) {
  managedCache.delete(uid);
  await planRef(uid).set({ status: "ended", pastDue: false, trialing: false, accessUntil: 0, updatedAt: Date.now() }, { merge: true });
  await logEvent("ended", { uid, why });
}

export async function uidByKey(key: string): Promise<{ uid: string; plan: PlanId } | null> {
  if (!key) return null;
  const d = (await db().collection("billingIndex").doc(key).get()).data() as { uid?: string; plan?: PlanId } | undefined;
  return d?.uid ? { uid: d.uid, plan: (d.plan ?? "free") as PlanId } : null;
}

export async function saveUnclaimed(saleId: string, data: Record<string, unknown>) {
  await db().collection("billingUnclaimed").doc(saleId || String(Date.now())).set({ at: Date.now(), ...JSON.parse(JSON.stringify(data)) }, { merge: true });
}

// ---------------- plan changes that come from Paddle ----------------
/** The customer took back a scheduled cancellation: the plan simply keeps renewing. */
export async function markResumed(uid: string) {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  if (!cur?.cancelled) return;
  await planRef(uid).set({ cancelled: false, pastDue: false, accessUntil: Number(cur.renewsAt || 0) + GRACE_MS, updatedAt: Date.now() }, { merge: true });
  await logEvent("resumed", { uid });
}

/**
 * Activates a plan from a Paddle payment. Paddle makes a NEW subscription when someone buys a bigger plan, so the older
 * Paddle subscription is cancelled right away (otherwise the person would be billed twice).
 */
export async function activateFromPaddle(
  uid: string,
  plan: PlanId,
  o: { subscriptionId?: string; transactionId?: string; email?: string; periodMs: number; at: number }
): Promise<boolean> {
  const prev = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const done = await activatePlan(uid, plan, { subscriptionId: o.subscriptionId, saleId: o.transactionId, email: o.email, periodMs: o.periodMs, at: o.at });
  const old = String(prev?.subscriptionId ?? "");
  if (done && o.subscriptionId && old && old !== o.subscriptionId && /^sub_/.test(old) && prev?.status === "active" && !prev?.cancelled) {
    try {
      await pd(`/subscriptions/${encodeURIComponent(old)}/cancel`, { method: "POST", body: { effective_from: "immediately" } });
      await logEvent("old_subscription_cancelled", { uid, old, now: o.subscriptionId });
    } catch (e) {
      await logEvent("old_subscription_cancel_failed", { uid, old, message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
    }
  }
  return done;
}

/** A full refund or chargeback of the LATEST payment ends the plan (older payments never touch the plan you have now). */
export async function endIfRefunded(subscriptionId: string, transactionId: string, why: string) {
  const hit = (await uidByKey(subscriptionId)) ?? (await uidByKey(transactionId));
  if (!hit) return;
  const cur = (await planRef(hit.uid).get()).data() as PlanDoc | undefined;
  if (cur?.saleId === transactionId) await endPlan(hit.uid, why);
  else await logEvent("ignored_old_refund", { uid: hit.uid, transactionId, why });
}

// ---------------- "I paid but my plan does not show": ask Paddle directly ----------------
const lastSync = new Map<string, number>();

/**
 * Looks at this user's own checkouts (the transactions and subscriptions recorded in billingIndex) on Paddle and activates the best live one.
 * This rescues payments whose webhook never arrived or was rejected. No email matching: only ids WE created are asked about.
 */
export async function syncFromPaddle(uid: string): Promise<{ plan: PlanId | null; note: string }> {
  const now = Date.now();
  if (now - (lastSync.get(uid) ?? 0) < 10_000) return { plan: null, note: "Checked a moment ago. Try again in a few seconds." };
  if (lastSync.size > 500) lastSync.clear();
  lastSync.set(uid, now);

  const none = { plan: null, note: "No active purchase found yet. If you just paid, wait a minute and check again." };
  const mine = (await db().collection("billingIndex").where("uid", "==", uid).limit(50).get()).docs
    .map((d) => ({ id: d.id, plan: String(d.get("plan") ?? ""), at: Number(d.get("at") || 0) }))
    .filter((x) => isPaid(x.plan))
    .sort((x, y) => y.at - x.at)
    .slice(0, 20);
  if (!mine.length) return none;

  // subscription id -> plan: the ones we already know, plus the ones that finished checkouts created
  const planOfSub = new Map<string, PlanId>();
  for (const x of mine) if (x.id.startsWith("sub_")) planOfSub.set(x.id, x.plan as PlanId);
  const txnIds = mine.filter((x) => x.id.startsWith("txn_")).map((x) => x.id);
  if (txnIds.length) {
    const txs: Obj[] = (await pd(`/transactions?id=${txnIds.join(",")}&status=completed&per_page=50`)).data ?? [];
    for (const t of txs) {
      const plan = mine.find((x) => x.id === t.id)?.plan;
      if (t.subscription_id && plan && !isFreeTransaction(t)) planOfSub.set(String(t.subscription_id), plan as PlanId);
    }
  }
  if (!planOfSub.size) return none;

  const subs: Obj[] = (await pd(`/subscriptions?id=${Array.from(planOfSub.keys()).join(",")}&status=active,past_due&per_page=50`)).data ?? [];
  let best: { plan: PlanId; at: number; periodMs: number; cancelled: boolean; subId: string } | null = null;
  for (const sub of subs) {
    const plan = planOfSub.get(String(sub.id));
    const at = Date.parse(String(sub.current_billing_period?.starts_at ?? ""));
    const end = Date.parse(String(sub.current_billing_period?.ends_at ?? ""));
    if (!plan || !at || !end || end <= at) continue;
    if (end + GRACE_MS <= now) continue; // too old to still give access
    const better = !best || planById(plan).price > planById(best.plan).price || (plan === best.plan && at > best.at);
    if (better) best = { plan, at, periodMs: end - at, cancelled: sub.scheduled_change?.action === "cancel", subId: String(sub.id) };
  }
  if (!best) return none;

  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const alreadyOk = effectivePlan(cur) === best.plan && Number(cur?.renewsAt || 0) >= best.at + best.periodMs;
  if (!alreadyOk) {
    await activateFromPaddle(uid, best.plan, { subscriptionId: best.subId, periodMs: best.periodMs, at: best.at });
    if (best.cancelled) await markCancelled(uid);
    await logEvent("synced", { uid, plan: best.plan, subscriptionId: best.subId });
  }
  return { plan: best.plan, note: "Purchase found." };
}

/** A link to Paddle's customer portal, where the person cancels, updates the card or downloads receipts. */
export async function portalUrl(uid: string): Promise<string> {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const subId = String(cur?.subscriptionId ?? "");
  if (!/^sub_/.test(subId)) throw new RequestError("No active Paddle subscription was found for this account.", 404);
  const customerId = String((await pd(`/subscriptions/${encodeURIComponent(subId)}`)).data?.customer_id ?? "");
  if (!customerId) throw new RequestError("Could not find your billing profile.", 404);
  const s = await pd(`/customers/${encodeURIComponent(customerId)}/portal-sessions`, { method: "POST", body: { subscription_ids: [subId] } });
  const url = String(s.data?.urls?.general?.overview ?? "");
  if (!url) throw new RequestError("Could not open the billing portal.", 502);
  return url;
}
