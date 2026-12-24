// Kadam 1 — cloud-agent job queue core + bridge mirror + rules/landing guards.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  newJob, transition, canTransition, tryClaim, heartbeat, recoverExpired,
  withCheckpoint, requestStop, gateNewJob, countActive, nextQueued,
  parallelCapFor, progressLabel, MAX_ATTEMPTS,
} from "../../lib/cloud-agent/job-core.ts";
import { PLAN_LIMITS, TRIAL_CLOUD_HOURS_CAP, TRIAL_TOKEN_CAP } from "../../lib/plan-limits.ts";
import { PLAN_CAPS, gateNewJob as bridgeGate, jobIdFor } from "../../services/bridge/src/queue.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const job = (patch = {}) => ({
  ...newJob({ id: "j1", uid: "u1", chatId: "c1", prompt: "do it", idempotencyKey: "k1", now: 1000 }),
  ...patch,
});

test("state machine: legal path queued->claimed->running->waiting->running->done", () => {
  let j = job();
  j = transition(j, "claimed");
  j = transition(j, "running");
  j = transition(j, "waiting_approval");
  j = transition(j, "running");
  j = transition(j, "done");
  assert.equal(j.state, "done");
});

test("state machine: illegal jumps and terminal resurrection are refused", () => {
  assert.equal(canTransition("queued", "done"), false);
  assert.equal(canTransition("queued", "running"), false);
  assert.throws(() => transition(job(), "done"));
  for (const terminal of ["done", "failed", "cancelled"]) {
    for (const to of ["queued", "claimed", "running", "waiting_approval", "done"]) {
      assert.equal(canTransition(terminal, to), false, `${terminal}->${to}`);
    }
  }
});

test("claim: one winner, live lease blocks others, owner can renew", () => {
  const j = job();
  const claimed = tryClaim(j, "sandbox-a", 2000);
  assert.equal(claimed.state, "claimed");
  assert.equal(claimed.attempts, 1);
  assert.equal(tryClaim(claimed, "sandbox-b", 3000), null); // live lease
  const renewed = heartbeat(claimed, "sandbox-a", 4000);
  assert.ok(renewed.leaseUntil > claimed.leaseUntil);
  assert.equal(heartbeat(claimed, "sandbox-b", 4000), null); // stale worker must stop
});

test("lease expiry: requeue with checkpoint kept, fail calmly after max attempts", () => {
  let j = tryClaim(job(), "sandbox-a", 2000, 1000);
  j = transition(j, "running");
  j = withCheckpoint(j, 3, "half done", 2500);
  const recovered = recoverExpired(j, 10_000);
  assert.equal(recovered.state, "queued");
  assert.equal(recovered.leaseOwner, null);
  assert.equal(recovered.checkpoint.summary, "half done");
  const exhausted = { ...j, attempts: MAX_ATTEMPTS };
  const failed = recoverExpired(exhausted, 10_000);
  assert.equal(failed.state, "failed");
  assert.match(failed.error, /send it again/);
  assert.doesNotMatch(failed.error, /error|exception|stack/i);
});

test("waiting_approval never lease-expires into a requeue", () => {
  const j = job({ state: "waiting_approval", leaseOwner: null, leaseUntil: null });
  assert.equal(recoverExpired(j, Date.now() + 86_400_000), null);
});

test("stop: queued cancels at once, running gets the flag, terminal untouched", () => {
  assert.equal(requestStop(job()).state, "cancelled");
  const running = requestStop(job({ state: "running" }));
  assert.equal(running.state, "running");
  assert.equal(running.stopRequested, true);
  assert.equal(requestStop(job({ state: "done" })).stopRequested, false);
  assert.equal(tryClaim(job({ stopRequested: true }), "s", 2000), null);
});

test("gates: trial-only — no plan cannot enqueue", () => {
  const g = gateNewJob({ plan: "free", activeJobs: 0, tokensUsedThisWeek: 0, cloudSecondsUsedThisMonth: 0 });
  assert.equal(g.ok, false);
  assert.equal(g.code, "no_plan");
  assert.match(g.message, /\$1 for 3 days, then \$29\/mo/);
});

test("gates: parallel caps are Pro 3 / Plus 6 / Max 10", () => {
  assert.deepEqual(["pro", "plus", "max"].map(parallelCapFor), [3, 6, 10]);
  const base = { tokensUsedThisWeek: 0, cloudSecondsUsedThisMonth: 0 };
  assert.equal(gateNewJob({ plan: "pro", activeJobs: 2, ...base }).ok, true);
  assert.equal(gateNewJob({ plan: "pro", activeJobs: 3, ...base }).code, "parallel_cap");
  assert.equal(gateNewJob({ plan: "plus", activeJobs: 6, ...base }).code, "parallel_cap");
  assert.equal(gateNewJob({ plan: "max", activeJobs: 9, ...base }).ok, true);
  assert.equal(gateNewJob({ plan: "max", activeJobs: 10, ...base }).code, "parallel_cap");
});

test("gates: token caps 20M/50M/100M, trial caps tighter, 80% warns", () => {
  const base = { activeJobs: 0, cloudSecondsUsedThisMonth: 0 };
  assert.equal(gateNewJob({ plan: "pro", tokensUsedThisWeek: 20_000_000, ...base }).code, "tokens");
  assert.equal(gateNewJob({ plan: "plus", tokensUsedThisWeek: 49_999_999, ...base }).ok, true);
  assert.equal(gateNewJob({ plan: "max", tokensUsedThisWeek: 100_000_000, ...base }).code, "tokens");
  const warn = gateNewJob({ plan: "pro", tokensUsedThisWeek: 16_000_000, ...base });
  assert.equal(warn.ok, true);
  assert.equal(warn.warn80, true);
  // Trial: 5M tokens cap even though weekly Pro is 20M.
  assert.equal(gateNewJob({
    plan: "pro", trialing: true, tokensUsedThisWeek: 0, trialTokensUsed: 5_000_000, ...base,
  }).code, "tokens");
});

test("gates: cloud hours 30/60/100, trial 3/3/5", () => {
  const base = { activeJobs: 0, tokensUsedThisWeek: 0 };
  assert.equal(gateNewJob({ plan: "pro", cloudSecondsUsedThisMonth: 30 * 3600, ...base }).code, "cloud_hours");
  assert.equal(gateNewJob({ plan: "plus", cloudSecondsUsedThisMonth: 59 * 3600, ...base }).ok, true);
  assert.equal(gateNewJob({ plan: "max", cloudSecondsUsedThisMonth: 100 * 3600, ...base }).code, "cloud_hours");
  assert.equal(gateNewJob({
    plan: "max", trialing: true, cloudSecondsUsedThisMonth: 0, trialCloudSecondsUsed: 5 * 3600, ...base,
  }).code, "cloud_hours");
  assert.equal(gateNewJob({
    plan: "pro", trialing: true, cloudSecondsUsedThisMonth: 0, trialCloudSecondsUsed: 2 * 3600, ...base,
  }).ok, true);
});

test("bridge mirror caps still equal lib/plan-limits.ts (no drift)", () => {
  for (const plan of ["pro", "plus", "max"]) {
    assert.equal(PLAN_CAPS[plan].parallel, PLAN_LIMITS[plan].parallelAgents, plan);
    assert.equal(PLAN_CAPS[plan].tokensPerWeek, PLAN_LIMITS[plan].tokensPerWeek, plan);
    assert.equal(PLAN_CAPS[plan].cloudHours, PLAN_LIMITS[plan].cloudHoursPerMonth, plan);
    assert.equal(PLAN_CAPS[plan].trialTokens, TRIAL_TOKEN_CAP[plan], plan);
    assert.equal(PLAN_CAPS[plan].trialCloudHours, TRIAL_CLOUD_HOURS_CAP[plan], plan);
  }
  // Bridge gate agrees with core gate on the headline cases.
  assert.equal(bridgeGate({ plan: "free", activeJobs: 0 }).code, "no_plan");
  assert.equal(bridgeGate({ plan: "pro", activeJobs: 3, tokensUsedThisWeek: 0, cloudSecondsUsed: 0 }).code, "parallel_cap");
  assert.equal(bridgeGate({ plan: "pro", activeJobs: 0, tokensUsedThisWeek: 0, cloudSecondsUsed: 0 }).ok, true);
});

test("idempotency: same key -> same job id, different user -> different id", async () => {
  const a = await jobIdFor("u1", "chat1:msg1");
  assert.equal(a, await jobIdFor("u1", "chat1:msg1"));
  assert.notEqual(a, await jobIdFor("u2", "chat1:msg1"));
  assert.match(a, /^job_[0-9a-f]{24}$/);
});

test("queue order: oldest queued first, stop-requested skipped, active counted", () => {
  const jobs = [
    job({ id: "b", createdAt: 2000 }),
    job({ id: "a", createdAt: 1000 }),
    job({ id: "c", createdAt: 500, stopRequested: true }),
    job({ id: "d", state: "running" }),
    job({ id: "e", state: "waiting_approval" }),
    job({ id: "f", state: "done" }),
  ];
  assert.equal(nextQueued(jobs).id, "a");
  assert.equal(countActive(jobs), 2);
  assert.equal(progressLabel({ state: "running", progress: "Queued" }), "Working on it");
  assert.equal(progressLabel({ state: "waiting_approval", progress: "" }), "Waiting for you");
});

test("firestore rules: Kadam 1 additions present, existing grants intact, copies identical", () => {
  const rules = read("firestore.rules");
  assert.equal(rules, read("firebase/firestore.rules"));
  for (const kept of [
    "match /users/{uid}/teams/{document=**}",
    "match /users/{uid}/routines/{document=**}",
    "match /users/{uid}/runs/{document=**}",
    "match /users/{uid}/coworkerMail/{document=**}",
    "match /ops/{document=**}",
    "hasOnly(['pcSandboxId'])",
  ]) assert.ok(rules.includes(kept), kept);
  for (const added of [
    "function isAgentFor(uid)",
    "match /users/{uid}/jobs/{jobId}",
    "match /users/{uid}/cloudPc/{document=**}",
    "match /users/{uid}/devices/{document=**}",
    "match /users/{uid}/billing/plan",
    "hasOnly(['stopRequested', 'updatedAt'])",
  ]) assert.ok(rules.includes(added), added);
  // The agent must never reach billing/vault: no agent grant outside jobs/chats.
  const agentGrants = rules.split("\n").filter((l) => l.includes("isAgentFor") && l.includes("allow"));
  assert.ok(agentGrants.every((l) => !/billing|vault|devices|cloudPc/.test(l)));
});

test("landing: trial copy exact, videos preload=none, no free plan", () => {
  const html = read("apps/landing/index.html");
  for (const copy of [
    "$1 for 3 days, then $29/mo", "$1 for 3 days, then $59/mo",
    "$5 for 3 days, then $100/mo", "Billed monthly", "Start for $1", "Start for $5",
  ]) assert.ok(html.includes(copy), copy);
  assert.equal((html.match(/preload="none"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /free plan/i);
});
