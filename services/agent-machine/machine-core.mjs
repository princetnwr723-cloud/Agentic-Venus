// Agent machine core — NO BRIDGE.
// App writes a job document to Firestore. The agent machine (Prince's monthly
// VPS, or one long-lived E2B computer to start) polls Firestore directly,
// leases the job, runs the agent engine, writes progress back. Routines and
// webhooks also land on this machine. Nothing sits between app and machine
// except Firebase (memory) and the landing page (static, no keys).

import { createHmac, timingSafeEqual } from "node:crypto";

/** Pick the next job to run: queued, oldest first, plan/trial still valid. */
export function pickNextJob(jobs, now = Date.now()) {
  const runnable = jobs
    .filter((j) => j.state === "queued")
    .filter((j) => !j.notBefore || j.notBefore <= now)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return runnable[0] ?? null;
}

/** Lease: a job whose machine died mid-run becomes runnable again. */
export function leaseExpired(job, now = Date.now(), leaseMs = 5 * 60_000) {
  return job.state === "running" && (job.heartbeatAt ?? 0) + leaseMs < now;
}
export function reclaimable(jobs, now = Date.now()) {
  return jobs.filter((j) => leaseExpired(j, now));
}

/** Routines run on the machine clock — no cron bridge, no polling service. */
export function dueRoutines(routines, now = new Date()) {
  return routines.filter((r) => r.enabled && r.nextRunAt && new Date(r.nextRunAt) <= now);
}

/** Whop webhook HMAC (same scheme the bridge used, now verified on-machine). */
export function verifyWhop(rawBody, headers, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret) return false;
  const { id, timestamp, signature } = headers ?? {};
  if (!id || !timestamp || !signature) return false;
  if (Math.abs(nowSec - Number(timestamp)) > 300) return false;
  const want = "v1," + createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  const a = Buffer.from(want), b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Resend/Svix webhook HMAC. */
export function verifyResend(rawBody, headers, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret?.startsWith("whsec_")) return false;
  const { id, timestamp, signature } = headers ?? {};
  if (!id || !timestamp || !signature) return false;
  if (Math.abs(nowSec - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.slice(6), "base64");
  const want = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return String(signature).split(" ").some((part) => {
    const sig = part.replace(/^v1,/, "");
    const a = Buffer.from(want), b = Buffer.from(sig);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/**
 * Payment activation without a bridge: Whop webhook -> this machine ->
 * Firestore plan write. The app can also ASK for a re-check, but the app
 * alone can never grant itself a plan (Firestore rules: plan fields are
 * machine-write only). A forged app request changes nothing.
 */
export function planFromWhopEvent(event, planIds) {
  const type = event?.type ?? "";
  const planId = event?.data?.plan_id ?? event?.data?.plan?.id ?? "";
  const plan = Object.entries(planIds ?? {}).find(([, id]) => id && id === planId)?.[0] ?? null;
  if (!plan) return null;
  if (["payment.succeeded", "membership.went_valid", "membership.activated"].includes(type)) {
    return { plan, state: "active" };
  }
  if (["membership.went_invalid", "membership.deactivated", "payment.failed"].includes(type)) {
    return { plan, state: "inactive" };
  }
  return null;
}

/** Honest health: what the machine can and cannot do right now. */
export function machineHealth({ vaultUnlocked, firestoreOk, lastJobAt, now = Date.now() }) {
  return {
    ok: Boolean(vaultUnlocked && firestoreOk),
    vaultUnlocked: Boolean(vaultUnlocked),
    firestoreOk: Boolean(firestoreOk),
    idleMs: lastJobAt ? now - lastJobAt : null,
    bridge: "none — app talks to Firebase, machine picks jobs directly",
  };
}
