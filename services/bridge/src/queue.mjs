// Mirror of the pure gate/state parts of lib/cloud-agent/job-core.ts.
// The Worker ships plain JS and cannot import the app's TypeScript, so the
// few decisions it must make itself live here. Numbers are Prince's exact
// limits from lib/plan-limits.ts (parallel 3/6/10, tokens 20M/50M/100M,
// cloud 30/60/100 h, trial cloud 3/3/5 h, trial tokens 5M/5M/10M) —
// scripts/tests/cloud-agent-queue.test.mjs asserts this mirror still equals
// plan-limits.ts, so drift fails the test suite instead of shipping.

export const PLAN_CAPS = {
  pro:  { parallel: 3,  tokensPerWeek: 20_000_000,  cloudHours: 30,  trialTokens: 5_000_000,  trialCloudHours: 3 },
  plus: { parallel: 6,  tokensPerWeek: 50_000_000,  cloudHours: 60,  trialTokens: 5_000_000,  trialCloudHours: 3 },
  max:  { parallel: 10, tokensPerWeek: 100_000_000, cloudHours: 100, trialTokens: 10_000_000, trialCloudHours: 5 },
};

export const ACTIVE_STATES = ["claimed", "running", "waiting_approval"];

/**
 * Same gate as job-core gateNewJob, on plain usage numbers read from
 * users/{uid}/billing/{plan,usage}. Trial-only: no plan = no agent work.
 * Running work is never killed by a gate; only new starts are refused.
 */
export function gateNewJob({ plan, trialing, activeJobs, tokensUsedThisWeek, trialTokensUsed, cloudSecondsUsed, trialCloudSecondsUsed }) {
  const caps = PLAN_CAPS[plan];
  if (!caps) {
    return { ok: false, code: "no_plan", status: 402,
      message: "Start your trial to run your agent: $1 for 3 days, then $29/mo. Your chats and files still work." };
  }
  if (activeJobs >= caps.parallel) {
    return { ok: false, code: "parallel_cap", status: 429,
      message: `Your plan runs ${caps.parallel} agents at a time. Wait for one to finish, or upgrade in Settings → Plans.` };
  }
  const tokenLimit = trialing ? Math.min(caps.tokensPerWeek, caps.trialTokens) : caps.tokensPerWeek;
  const tokensUsed = trialing ? (trialTokensUsed ?? tokensUsedThisWeek ?? 0) : (tokensUsedThisWeek ?? 0);
  if (tokensUsed >= tokenLimit) {
    return { ok: false, code: "tokens", status: 402,
      message: trialing
        ? "Your trial token limit is used up. Your full weekly tokens start when the trial converts, or upgrade in Settings → Plans."
        : "Your weekly token limit is used up. It resets on Monday. Upgrade in Settings → Plans for more." };
  }
  const cloudCapSec = (trialing ? caps.trialCloudHours : caps.cloudHours) * 3600;
  const cloudUsed = trialing ? (trialCloudSecondsUsed ?? 0) : (cloudSecondsUsed ?? 0);
  if (cloudUsed >= cloudCapSec) {
    return { ok: false, code: "cloud_hours", status: 402,
      message: trialing
        ? "Your trial cloud time is used up. Your full cloud hours start when the trial converts, or upgrade in Settings → Plans."
        : "Your cloud computer hours for this month are used up. They reset next month, or upgrade in Settings → Plans." };
  }
  return { ok: true, parallelCap: caps.parallel, warn80: tokensUsed >= tokenLimit * 0.8 };
}

/** Deterministic job id from the idempotency key: a retry creates the same doc (409 = already there). */
export async function jobIdFor(uid, idempotencyKey) {
  const digest = new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(`${uid}:${idempotencyKey}`),
  ));
  return "job_" + [...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
