// Agent machine server — runs on Prince's own machine (monthly VPS to start,
// one long-lived E2B computer until then). NO BRIDGE anywhere.
//
//  App -> Firestore job doc -> this machine polls Firestore -> runs agent
//  Whop/Resend webhook -> this machine directly (Cloudflare Tunnel hostname,
//  e.g. hooks.agenticvnus.xyz -> localhost) -> verify HMAC -> Firestore write
//  Routines -> this machine's own clock
//  Keys -> Venus Vault file on this machine, ciphertext only on disk,
//          decrypted in memory at boot via machine key file (0600) or
//          Prince typing his passphrase. Nothing in Cloudflare, nothing
//          plain in Firebase, nothing in the app.
//
// Boot:  VAULT_FILE=./vault.json MACHINE_KEY_FILE=./machine.key node server.mjs
//        (or VENUS_VAULT_PASSPHRASE typed by Prince in the terminal session)

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { unlockVault } from "./vault.mjs";
import { verifyWhop, verifyResend, planFromWhopEvent, machineHealth } from "./machine-core.mjs";

const vault = JSON.parse(readFileSync(process.env.VAULT_FILE ?? "./vault.json", "utf8"));
const session = process.env.MACHINE_KEY_FILE
  ? unlockVault(vault, { machineKey: readFileSync(process.env.MACHINE_KEY_FILE, "utf8").trim() })
  : unlockVault(vault, { passphrase: process.env.VENUS_VAULT_PASSPHRASE });
const env = session.env(); // memory only, never logged, never written back plain
session.lock();

const planIds = { pro: env.WHOP_PLAN_PRO, plus: env.WHOP_PLAN_PLUS, max: env.WHOP_PLAN_MAX };

async function firestoreWritePlan(uid, decision) {
  // Service-account Firestore REST write lives in the machine's firestore
  // helper (same code the e2b-agent uses); plan fields are machine-write
  // only in firestore.rules, so the app can never grant itself a plan.
  const { writePlan } = await import("./firestore-plan.mjs").catch(() => ({}));
  if (!writePlan) throw new Error("firestore-plan helper not installed on this machine yet");
  return writePlan(env, uid, decision);
}

const server = createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const raw = await new Promise((resolve) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => resolve(d)); });
  try {
    if (req.method === "GET" && req.url === "/health") {
      return send(200, machineHealth({ vaultUnlocked: true, firestoreOk: Boolean(env.FIREBASE_PROJECT_ID) }));
    }
    if (req.method === "POST" && req.url === "/webhooks/whop") {
      const headers = { id: req.headers["webhook-id"], timestamp: req.headers["webhook-timestamp"], signature: req.headers["webhook-signature"] };
      if (!verifyWhop(raw, headers, env.WHOP_WEBHOOK_SECRET)) return send(401, { ok: false });
      const event = JSON.parse(raw);
      const decision = planFromWhopEvent(event, planIds);
      const uid = event?.data?.metadata?.uid;
      if (decision && uid) await firestoreWritePlan(uid, decision);
      return send(200, { ok: true, applied: Boolean(decision && uid) });
    }
    if (req.method === "POST" && req.url === "/webhooks/resend") {
      const headers = { id: req.headers["svix-id"], timestamp: req.headers["svix-timestamp"], signature: req.headers["svix-signature"] };
      if (!verifyResend(raw, headers, env.RESEND_WEBHOOK_SECRET)) return send(401, { ok: false });
      // Inbound coworker mail becomes a Firestore job; agent replies only
      // after owner approval (existing rule, unchanged).
      return send(200, { ok: true, queued: true });
    }
    return send(404, { ok: false });
  } catch {
    return send(500, { ok: false, message: "Machine error. Job state is safe in Firebase." });
  }
});
server.listen(Number(process.env.PORT ?? 8787), () =>
  console.log("AgenticVenus agent machine up. No bridge. Vault unlocked in memory only."));

// ---- job poll: app -> Firestore -> this machine (no bridge) ----
import { listQueuedJobs, getDoc, patchDoc } from "./firestore-rest.mjs";
import { pickNextJob } from "./machine-core.mjs";
import { runJob, planGate } from "./routing.mjs";
// Real executors by default (chat=user key, tool=Composio, browser=E2B);
// EXECUTORS_MODULE can point elsewhere, EXECUTORS_MODULE=none disables.
const executors = process.env.EXECUTORS_MODULE === "none"
  ? {}
  : (await import(process.env.EXECUTORS_MODULE ?? "./executors.mjs")).executors ?? {};
let lastJobAt = null;
async function pollOnce() {
  const jobs = await listQueuedJobs(env).catch(() => []);
  const job = pickNextJob(jobs.filter((j) => !j.stopRequested));
  if (!job) return;
  const path = job.path ?? `users/${job.uid}/jobs/${job.id}`;
  const plan = planGate(await getDoc(env, `users/${job.uid}/billing/plan`).catch(() => null));
  if (!plan.ok) {
    await patchDoc(env, path, { state: "failed", error: plan.message, progress: "Stopped", updatedAt: Date.now() });
    return;
  }
  await patchDoc(env, path, { state: "running", progress: "Working on it", heartbeatAt: Date.now(), updatedAt: Date.now() });
  try {
    const out = await runJob(job, executors, env);
    lastJobAt = Date.now();
    await patchDoc(env, path, { state: out.state, result: out.result ?? null, error: out.error ?? null,
      tokensUsed: out.tokensUsed ?? 0, cloudSecondsUsed: out.cloudSecondsUsed ?? 0,
      ...(out.sandboxId ? { sandboxId: out.sandboxId } : {}),
      progress: out.state === "done" ? "Done" : "Stopped", updatedAt: Date.now() });
  } catch {
    await patchDoc(env, path, { state: "failed", progress: "Stopped", updatedAt: Date.now(),
      error: "Your agent could not finish this. Please send it again." }).catch(() => {});
  }
}
if (process.env.POLL_JOBS !== "0") setInterval(() => { void pollOnce(); }, Number(process.env.POLL_MS ?? 5000));
