// Kadam 1 — cloud-agent job queue core (pure, no I/O, no imports beyond plan limits).
//
// A chat message becomes a JOB. The job lives in Firestore
// (users/{uid}/jobs/{jobId}); the bridge (services/bridge, Cloudflare Worker)
// only verifies + writes + starts an E2B sandbox; the agent inside the sandbox
// (services/e2b-agent) claims and runs it. The phone/app can close — the job
// document is the source of truth and the UI re-subscribes to it on reopen.
//
// This module is the single definition of the state machine, the lease rules
// and the plan gates. It is imported by the app (lib/cloud-agent/client.ts),
// mirrored (not imported — Workers ship plain JS) by services/bridge, and
// unit-tested in scripts/tests/cloud-agent-queue.test.mjs. If a state or a
// cap changes here, change the mirror in services/bridge/src/queue.mjs too;
// a test asserts the caps still match lib/plan-limits.ts.
//
// Limits are Prince's exact numbers, reused from lib/plan-limits.ts — never
// re-typed here: tokens/week Pro 20M / Plus 50M / Max 100M, cloud hours/month
// 30 / 60 / 100, trial cloud 3 / 3 / 5 h, parallel agents 3 / 6 / 10.
// Trial-only: a "free" (no-plan) account cannot enqueue agent work at all.
import {
  PLAN_LIMITS, TRIAL_CLOUD_HOURS_CAP, TRIAL_TOKEN_CAP,
  limitsForPlan, tokenState, type LimitPlanId,
} from "../plan-limits.ts";

export type JobState =
  | "queued"            // written, nobody has claimed it yet
  | "claimed"           // a sandbox holds the lease, about to start
  | "running"           // agent is working; heartbeat keeps the lease alive
  | "waiting_approval"  // agent asked the user something (Open & pay, confirm…)
  | "done"
  | "failed"
  | "cancelled";

export const JOB_STATES: JobState[] = [
  "queued", "claimed", "running", "waiting_approval", "done", "failed", "cancelled",
];

export const TERMINAL_STATES: ReadonlySet<JobState> = new Set(["done", "failed", "cancelled"]);
/** States that occupy one of the plan's parallel-agent slots. */
export const ACTIVE_STATES: ReadonlySet<JobState> = new Set(["claimed", "running", "waiting_approval"]);

export const isTerminal = (s: JobState): boolean => TERMINAL_STATES.has(s);
export const isActive = (s: JobState): boolean => ACTIVE_STATES.has(s);

/**
 * Legal transitions. Everything not listed is refused — in particular a
 * terminal job can never move again (a late heartbeat from a dead sandbox
 * must not resurrect a cancelled job), and "queued" can only be claimed or
 * cancelled, never jumped straight to done.
 * waiting_approval -> running is the user answering; the lease is re-taken then.
 * running/claimed -> queued is the lease-expiry requeue (worker died).
 */
export const TRANSITIONS: Record<JobState, JobState[]> = {
  queued: ["claimed", "cancelled"],
  claimed: ["running", "queued", "failed", "cancelled"],
  running: ["waiting_approval", "queued", "done", "failed", "cancelled"],
  waiting_approval: ["running", "queued", "cancelled", "failed"],
  done: [],
  failed: [],
  cancelled: [],
};

export const canTransition = (from: JobState, to: JobState): boolean =>
  (TRANSITIONS[from] ?? []).includes(to);

export class JobTransitionError extends Error {
  constructor(from: JobState, to: JobState) {
    super(`Job cannot go from "${from}" to "${to}".`);
    this.name = "JobTransitionError";
  }
}

/** Where a job came from. Routines and coworker email enqueue the same shape as chat. */
export type JobSource = "chat" | "routine" | "email" | "api";

export type JobCheckpoint = {
  /** Agent-defined resume point, e.g. step index / last tool / summary so far. Opaque to the queue. */
  step: number;
  summary: string;
  at: number;
};

export type Job = {
  id: string;
  uid: string;
  chatId: string;
  /** Coworker/agent id inside the chat, when the job belongs to one agent. */
  agentId?: string;
  source: JobSource;
  /** The user's message / routine prompt / email body (already shield-checked upstream). */
  prompt: string;
  state: JobState;
  createdAt: number;
  updatedAt: number;
  /** Idempotency: same key from the same user = same job, never a duplicate run. */
  idempotencyKey: string;
  /** Lease: which sandbox owns the job and until when. Null while queued. */
  leaseOwner: string | null;
  leaseUntil: number | null;
  attempts: number;
  /** Set by the user (Stop button) or bridge; the agent polls it and stops cleanly. */
  stopRequested: boolean;
  /** Short human progress line for the dots pill / profile ("Working on it…"). */
  progress: string;
  /** The question on the approval card while waiting_approval (agent-written). */
  approvalQuestion?: string | null;
  checkpoint: JobCheckpoint | null;
  /** Final assistant text when done; calm user-facing error when failed. Never raw tech errors. */
  result: string | null;
  error: string | null;
  sandboxId: string | null;
  /** Metering written by the agent/bridge, read by the gates. */
  tokensUsed: number;
  cloudSecondsUsed: number;
};

export const LEASE_MS = 90_000;          // heartbeat every ~30s renews this
export const MAX_ATTEMPTS = 3;           // lease-expiry requeues before failing calmly
export const MAX_PROMPT_CHARS = 32_000;

export function newJob(o: {
  id: string; uid: string; chatId: string; prompt: string;
  source?: JobSource; agentId?: string; idempotencyKey: string; now?: number;
}): Job {
  const now = o.now ?? Date.now();
  const prompt = String(o.prompt ?? "").trim();
  if (!o.uid || !o.chatId) throw new Error("A job needs a user and a chat.");
  if (!prompt) throw new Error("Write a message first.");
  if (prompt.length > MAX_PROMPT_CHARS) throw new Error("That message is too long. Split it into smaller parts.");
  if (!o.idempotencyKey) throw new Error("A job needs an idempotency key.");
  return {
    id: o.id, uid: o.uid, chatId: o.chatId,
    ...(o.agentId ? { agentId: o.agentId } : {}),
    source: o.source ?? "chat",
    prompt, state: "queued",
    createdAt: now, updatedAt: now,
    idempotencyKey: o.idempotencyKey,
    leaseOwner: null, leaseUntil: null,
    attempts: 0, stopRequested: false,
    progress: "Queued", checkpoint: null,
    result: null, error: null, sandboxId: null,
    tokensUsed: 0, cloudSecondsUsed: 0,
  };
}

/** Apply a transition or throw. Returns a NEW job object (inputs are never mutated). */
export function transition(job: Job, to: JobState, patch: Partial<Job> = {}, now = Date.now()): Job {
  if (!canTransition(job.state, to)) throw new JobTransitionError(job.state, to);
  return { ...job, ...patch, state: to, updatedAt: now };
}

/**
 * Try to claim a queued job for `workerId`. Returns the claimed job, or null
 * when somebody else holds a live lease / the job is not claimable. This is
 * the pure decision; the caller must persist it with a compare-and-swap
 * (Firestore transaction / precondition on updatedAt) so two sandboxes racing
 * cannot both win — see docs/CLOUD_AGENT_ARCHITECTURE.md.
 */
export function tryClaim(job: Job, workerId: string, now = Date.now(), leaseMs = LEASE_MS): Job | null {
  if (job.stopRequested) return null;
  const leaseLive = job.leaseOwner !== null && job.leaseUntil !== null && job.leaseUntil > now;
  if (job.state === "queued") {
    if (leaseLive && job.leaseOwner !== workerId) return null;
  } else if (job.state === "claimed" || job.state === "running") {
    // Re-claim is only the same worker renewing, or taking over an expired lease.
    if (leaseLive && job.leaseOwner !== workerId) return null;
    if (!leaseLive && job.attempts >= MAX_ATTEMPTS) return null;
  } else {
    return null;
  }
  return {
    ...job, state: "claimed", leaseOwner: workerId, leaseUntil: now + leaseMs,
    attempts: job.leaseOwner === workerId ? job.attempts : job.attempts + 1,
    updatedAt: now,
  };
}

/** Renew the lease (heartbeat). Only the lease owner may; a stale worker gets null and must stop. */
export function heartbeat(job: Job, workerId: string, now = Date.now(), leaseMs = LEASE_MS): Job | null {
  if (job.leaseOwner !== workerId || isTerminal(job.state)) return null;
  return { ...job, leaseUntil: now + leaseMs, updatedAt: now };
}

export const leaseExpired = (job: Job, now = Date.now()): boolean =>
  (job.state === "claimed" || job.state === "running") &&
  (job.leaseUntil === null || job.leaseUntil <= now);

/**
 * What to do with a job whose worker died (lease expired): requeue it while
 * attempts remain (the checkpoint lets the next sandbox resume), otherwise
 * fail it calmly. waiting_approval never expires into a requeue — the user
 * may answer hours later; the sandbox is paused meanwhile, costing nothing.
 */
export function recoverExpired(job: Job, now = Date.now()): Job | null {
  if (!leaseExpired(job, now)) return null;
  if (job.attempts >= MAX_ATTEMPTS) {
    return transition(job, "failed", {
      leaseOwner: null, leaseUntil: null,
      error: "This task stopped unexpectedly and could not be restarted. Please send it again.",
      progress: "Stopped",
    }, now);
  }
  return transition(job, "queued", {
    leaseOwner: null, leaseUntil: null, progress: "Queued again",
  }, now);
}

/** Save a checkpoint (resume point). Only meaningful while running/waiting. */
export function withCheckpoint(job: Job, step: number, summary: string, now = Date.now()): Job {
  if (job.state !== "running" && job.state !== "waiting_approval") return job;
  return {
    ...job,
    checkpoint: { step: Math.max(0, Math.floor(step)), summary: String(summary ?? "").slice(0, 4000), at: now },
    updatedAt: now,
  };
}

/** User pressed Stop. Queued jobs cancel at once; running jobs get the flag the agent polls. */
export function requestStop(job: Job, now = Date.now()): Job {
  if (isTerminal(job.state)) return job;
  if (job.state === "queued") {
    return transition(job, "cancelled", { stopRequested: true, progress: "Stopped" }, now);
  }
  return { ...job, stopRequested: true, updatedAt: now };
}

// ---------------- plan gates (numbers reused from lib/plan-limits.ts) ----------------

export type GateInput = {
  plan: string;                 // "free" | "pro" | "plus" | "max" (free = no plan, trial-only)
  trialing?: boolean;
  /** Jobs currently claimed/running/waiting for this user. */
  activeJobs: number;
  tokensUsedThisWeek: number;
  trialTokensUsed?: number;
  cloudSecondsUsedThisMonth: number;
  trialCloudSecondsUsed?: number;
};

export type GateResult =
  | { ok: true; parallelCap: number; warn80: boolean }
  | { ok: false; code: "no_plan" | "parallel_cap" | "tokens" | "cloud_hours"; message: string };

/** Parallel running-agent cap: Pro 3 / Plus 6 / Max 10 (plan-limits parallelAgents). */
export const parallelCapFor = (plan: string): number => limitsForPlan(plan).parallelAgents;

/**
 * May a NEW job start now? Checked by the bridge before writing the job and
 * again by the agent before claiming (usage may have moved). Running work is
 * never killed by a gate — only new starts are refused (Prince, 22 Dec:
 * 80% warn, running finishes, new stops at 100%).
 * Messages are calm, English, no technical text.
 */
export function gateNewJob(g: GateInput): GateResult {
  const plan = (g.plan in PLAN_LIMITS ? g.plan : "free") as LimitPlanId;
  if (plan === "free") {
    return {
      ok: false, code: "no_plan",
      message: "Start your trial to run your agent: $1 for 3 days, then $29/mo. Your chats and files still work.",
    };
  }
  const cap = parallelCapFor(plan);
  if (g.activeJobs >= cap) {
    return {
      ok: false, code: "parallel_cap",
      message: `Your plan runs ${cap} agents at a time. Wait for one to finish, or upgrade in Settings → Plans.`,
    };
  }
  const tok = tokenState({
    plan, usedThisWeek: g.tokensUsedThisWeek,
    trialing: Boolean(g.trialing), trialUsed: g.trialTokensUsed,
  });
  if (tok.exhausted) {
    return {
      ok: false, code: "tokens",
      message: g.trialing
        ? "Your trial token limit is used up. Your full weekly tokens start when the trial converts, or upgrade in Settings → Plans."
        : "Your weekly token limit is used up. It resets on Monday. Upgrade in Settings → Plans for more.",
    };
  }
  const cloudCapHours = g.trialing
    ? TRIAL_CLOUD_HOURS_CAP[plan as "pro" | "plus" | "max"]
    : limitsForPlan(plan).cloudHoursPerMonth;
  const cloudUsedSec = g.trialing ? (g.trialCloudSecondsUsed ?? 0) : g.cloudSecondsUsedThisMonth;
  if (cloudCapHours !== null && cloudUsedSec >= cloudCapHours * 3600) {
    return {
      ok: false, code: "cloud_hours",
      message: g.trialing
        ? "Your trial cloud time is used up. Your full cloud hours start when the trial converts, or upgrade in Settings → Plans."
        : "Your cloud computer hours for this month are used up. They reset next month, or upgrade in Settings → Plans.",
    };
  }
  return { ok: true, parallelCap: cap, warn80: tok.warn80 };
}

/** Count jobs occupying parallel slots. */
export const countActive = (jobs: Pick<Job, "state">[]): number =>
  jobs.filter((j) => isActive(j.state)).length;

/** Pick the next job to run: oldest queued first (FIFO), skipping stop-requested. */
export function nextQueued(jobs: Job[]): Job | null {
  const queued = jobs
    .filter((j) => j.state === "queued" && !j.stopRequested)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  return queued[0] ?? null;
}

/** Dots-pill / profile label for a job state. One short calm line, English. */
export function progressLabel(job: Pick<Job, "state" | "progress">): string {
  switch (job.state) {
    case "queued": return "Queued";
    case "claimed": return "Starting";
    case "running": return job.progress && job.progress !== "Queued" ? job.progress : "Working on it";
    case "waiting_approval": return "Waiting for you";
    case "done": return "Done";
    case "failed": return "Stopped";
    case "cancelled": return "Stopped";
  }
}

/** What the chat UI shows for a job: pill, approval card, or a calm final line. */
export function jobUiState(job: Pick<Job, "state" | "progress" | "result" | "error" | "approvalQuestion">): {
  working: boolean; waiting: boolean; terminal: boolean; label: string; question: string; finalText: string;
} {
  const waiting = job.state === "waiting_approval";
  const terminal = isTerminal(job.state);
  return {
    working: !terminal && !waiting,
    waiting,
    terminal,
    label: progressLabel(job),
    question: waiting
      ? String(job.approvalQuestion || job.progress || "Could you confirm how I should continue?")
      : "",
    finalText: job.state === "done" ? String(job.result ?? "")
      : job.state === "failed" ? String(job.error || "Your agent could not finish this. Please send it again.")
      : job.state === "cancelled" ? "Stopped."
      : "",
  };
}

/**
 * Should this chat submit go to the cloud job queue? Only when the bridge is
 * configured, and never for the flows the existing app owns better: groups
 * (multi-agent), photo questions (the cloud brain cannot see the picture),
 * explicit Computer mode (the visible panel), and slash/memory/connect/
 * meeting commands (handled before this is asked). Everything else falls
 * back to the existing server/browser path untouched when this is false.
 */
export function shouldUseCloudJob(o: {
  bridgeConfigured: boolean; isGroup?: boolean; hasVision?: boolean; computerMode?: boolean;
}): boolean {
  return Boolean(o.bridgeConfigured) && !o.isGroup && !o.hasVision && !o.computerMode;
}
