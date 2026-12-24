// Starts browser-agent (browser) tasks WITHOUT the website: from a chat app, a mission or a routine.
// A task goes into users/{uid}/pcQueue. advancePcQueue() walks it forward: make or wake the browser -> one-time setup -> start the
// background job. Everything is safe to call again and again (the watcher does, every few seconds).
import { getAdminDb } from "@/lib/firebase-admin";
import { callProvider, type ChatMsg } from "@/lib/ai-providers-server";
import { loadAgent } from "@/lib/voice-calls";
import { resolveValue } from "@/lib/vault";
import { connect, createSandbox, GONE_PREFIX } from "@/lib/e2b-server";
import { browserReady, codeState, startCodeSetup } from "@/lib/sandbox-core";
import { BusyError, runnerStatus, stopRunner } from "@/lib/runner-server";
import { startPcJob } from "@/lib/pc-runner-server";
import { assertPcAllowed, openPcJob, planIdFor } from "@/lib/billing-server";
import { machineForPlan, machineLabel } from "@/lib/plans";
import { contractPrompt, extractContract, NO_CONTRACT } from "@/lib/contract";
import { appBaseUrl } from "@/lib/voice-server";
import { notifyOwner } from "@/lib/channels";
import { cronSecret } from "@/lib/cron-auth";
import { pickE2bKeyFor } from "@/lib/e2b-key-server";
import { localeFor } from "@/lib/handoff-core";
import { stepBudgetForTask } from "@/lib/browser-stability-core";
import { progressRecord } from "@/lib/always-on-core";

type DocRef = FirebaseFirestore.DocumentReference;
type Q = {
  chatId: string; task: string; status: "queued" | "setup" | "started" | "failed" | "cancelled";
  createdAt: number; updatedAt: number; jobId?: string; error?: string; setupTries?: number; told?: string;
};
const ACTIVE = ["queued", "setup"];
const SETUP_TIMEOUT_MS = 25 * 60_000;
const userRef = (uid: string) => getAdminDb().collection("users").doc(uid);
const queue = (uid: string) => userRef(uid).collection("pcQueue");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

/** Owner locale saved on the user doc (dashboard sends it): India = en-IN / INR, never US by default. */
async function ownerLocale(uid: string) {
  const u = ((await userRef(uid).get()).data() ?? {}) as { locale?: string; timezone?: string; timeZone?: string; country?: string };
  return localeFor({ locale: u.locale, timeZone: u.timezone || u.timeZone, country: u.country });
}

async function e2bKeyOf(uid: string): Promise<string> {
  const raw = ((await userRef(uid).get()).data() as { e2bKey?: string } | undefined)?.e2bKey;
  return await pickE2bKeyFor(uid, raw ? await resolveValue(uid, raw) : "");
}

// ---------------- the watcher (keeps following jobs while nobody has the site open) ----------------

/** Calls /api/runner/watch in a separate function call, so one chain of 50-second slices can follow a job for hours. */
export function kickWatcher(uid: string, round = 0) {
  const secret = cronSecret();
  if (!secret) return;
  let base: string;
  try { base = appBaseUrl(); } catch { return; }
  const p = fetch(`${base}/api/runner/watch`, {
    method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ uid, round }), signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
  void Promise.resolve(p).catch(() => {}); // fire-and-forget: background work lives in the bridge/E2B, not the request
}

/** Only one watcher per user at a time. */
export async function takeWatchLease(uid: string, ms = 58_000): Promise<boolean> {
  const ref = userRef(uid).collection("pcWatch").doc("lease");
  try {
    return await getAdminDb().runTransaction(async (tx) => {
      const until = ((await tx.get(ref)).data() as { until?: number } | undefined)?.until ?? 0;
      if (until > Date.now()) return false;
      tx.set(ref, { until: Date.now() + ms });
      return true;
    });
  } catch { return false; }
}
export async function releaseWatchLease(uid: string) {
  await userRef(uid).collection("pcWatch").doc("lease").set({ until: 0 }).catch(() => {});
}

export async function activeQueueCount(uid: string): Promise<number> {
  return (await queue(uid).where("status", "in", ACTIVE).get()).size;
}

// ---------------- queue ----------------

export async function queuePcTask(uid: string, chatId: string, task: string): Promise<string> {
  const t = String(task ?? "").trim().slice(0, 6000);
  if (t.length < 10) throw new Error("The task is too short: say what to do, on which site, and what result you want. Give full detail.");
  const waiting = (await queue(uid).where("status", "in", ACTIVE).get()).docs.filter((d) => (d.data() as Q).chatId === chatId);
  if (waiting.length >= 3) throw new Error("This agent already has 3 browser tasks in the queue. Wait for them to finish or send /stop.");
  const ref = queue(uid).doc();
  const now = Date.now();
  const q: Q = { chatId, task: t, status: "queued", createdAt: now, updatedAt: now };
  await ref.set(q);
  kickWatcher(uid);
  return ref.id;
}

async function advanceOne(uid: string, ref: DocRef, q: Q) {
  const say = async (key: string, text: string) => {
    if (q.told === key) return;
    q.told = key;
    await ref.update({ told: key }).catch(() => {});
    await notifyOwner(uid, q.chatId, text).catch(() => null);
  };
  const fail = async (msg: string) => {
    await ref.update({ status: "failed", error: msg.slice(0, 300), updatedAt: Date.now() });
    await notifyOwner(uid, q.chatId, `⚠️ Could not start the browser task: ${msg}`).catch(() => null);
  };
  try {
    if (Date.now() - q.createdAt > SETUP_TIMEOUT_MS) return fail("The browser took too long to get ready (25 minutes). Please send it again.");
    const e2bKey = await e2bKeyOf(uid);
    const chatRef = userRef(uid).collection("chats").doc(q.chatId);
    const chat = ((await chatRef.get()).data() ?? {}) as { pcSandboxId?: string | null; pcMachinePlan?: string; pcMachineNoteShown?: string };
    const planId = await planIdFor(uid);

    let sandboxId = chat.pcSandboxId || "";
    let sb: Awaited<ReturnType<typeof connect>> | null = null;
    if (sandboxId) {
      try { sb = await connect(e2bKey, sandboxId); } // resumes a paused browser
      catch (e) { if (!(e instanceof Error) || !e.message.startsWith(GONE_PREFIX)) throw e; sandboxId = ""; }
    }
    if (!sb) {
      await say("create", "🖥️ Creating a new browser…");
      // Stable idempotency key for this queued task: if creation succeeds but the reply or
      // the chat update is lost, the watcher retry returns the same browser, not a second one.
      const idempotencyKey = ("pc-" + uid + "-" + q.chatId + "-" + q.createdAt).toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 200);
      const loc0 = await ownerLocale(uid);
      sandboxId = (await createSandbox(e2bKey, { planId, idempotencyKey, timezone: loc0.timeZone, lang: loc0.locale })).sandboxId;
      sb = await connect(e2bKey, sandboxId);
      await startCodeSetup(sb).catch(() => {}); // fast core installs while the task is prepared, not after it
      await chatRef.update({ pcSandboxId: sandboxId, pcPaused: false, pcActiveAt: Date.now(), pcMachinePlan: planId });
    } else {
      await chatRef.update({ pcPaused: false, pcActiveAt: Date.now() }).catch(() => {});
      // A saved browser keeps the machine size it was created with (recreating it would lose
      // logins/tabs). After a plan upgrade, say so once, in English, instead of silently
      // keeping the smaller machine.
      const madeFor = chat.pcMachinePlan || "free";
      if (machineForPlan(planId).vCpu + machineForPlan(planId).ramGiB > machineForPlan(madeFor).vCpu + machineForPlan(madeFor).ramGiB && chat.pcMachineNoteShown !== planId) {
        await chatRef.update({ pcMachineNoteShown: planId }).catch(() => {});
        await notifyOwner(uid, q.chatId, `Your ${planId} plan includes a bigger cloud machine (${machineLabel(planId)}). This saved browser keeps its current size so your logins and tabs stay safe; the bigger machine applies to the next new browser.`).catch(() => null);
      }
    }

    const st = await codeState(sb);
    if (st.state === "failed") {
      if ((q.setupTries ?? 0) >= 2) return fail("Browser setup failed: " + clip(st.log.slice(-200), 200));
      q.setupTries = (q.setupTries ?? 0) + 1;
      await ref.update({ setupTries: q.setupTries, status: "setup", updatedAt: Date.now() });
      await startCodeSetup(sb); // the setup script is safe to run again
      return;
    }
    if ((st.state === "none" || st.state === "installing") && (await browserReady(sb))) {
      if (st.state === "none") await startCodeSetup(sb); // the toolbelt finishes in the background; the browser task starts now
    } else if (st.state === "none" || st.state === "installing") {
      if (st.state === "none") await startCodeSetup(sb);
      await ref.update({ status: "setup", updatedAt: Date.now() });
      await say("setup", "⚙️ The browser is being set up for the first time (a few minutes, only once). Then the work will start by itself.");
      return;
    }

    // ready: start the background job
    await assertPcAllowed(uid); // plan limit: throws a clear message when the plan's browser time is used up
    const agent = await loadAgent(uid, q.chatId);
    const llm = async (system: string, prompt: string) =>
      callProvider({
        provider: agent.provider, apiKey: agent.apiKey, model: agent.model, maxTokens: 700,
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }] as ChatMsg[],
      });
    const contract = await extractContract(llm, q.task).catch(() => NO_CONTRACT);
    let jobId: string;
    try {
      const r = await startPcJob(sb, {
        uid, chatId: q.chatId, task: q.task + contractPrompt(contract), provider: agent.provider, model: agent.model, apiKey: agent.apiKey,
        appUrl: appBaseUrl(), proof: false,
        contract: contract.kind === "list" ? contract : undefined,
        maxSteps: stepBudgetForTask(q.task, contract.kind === "list" ? contract.quota : 0),
        locale: await ownerLocale(uid),
      });
      jobId = r.jobId;
    } catch (e) {
      if (e instanceof BusyError) { await say("busy", "⏳ The browser is already busy with another job. This task is queued and will start after it."); return; }
      throw e;
    }
    await openPcJob(uid, jobId, sandboxId);
    // hb: 0 = "nobody has the website open": the tick/watcher owns this job and reports to your chat apps.
    const maxSteps = stepBudgetForTask(q.task, contract.kind === "list" ? contract.quota : 0);
    await userRef(uid).collection("pcJobs").doc(q.chatId).set({
      running: true, task: q.task.slice(0, 300), startedAt: Date.now(), via: "channel", maxSteps,
      progress: progressRecord({ status: "running", step: 0, maxSteps, label: "Working on it", startedAt: Date.now() }),
      job: { id: jobId, sandboxId, offset: 0, hb: 0 },
    });
    await ref.update({ status: "started", jobId, updatedAt: Date.now() });
    await notifyOwner(uid, q.chatId, `🚀 Browser task started: ${clip(q.task, 140)}\n\nIt keeps running even if you close the website. Questions or approvals will arrive here. Use /status to check progress and /stop to stop it.`).catch(() => null);
  } catch (e) {
    await fail(e instanceof Error ? e.message : "Unknown error.");
  }
}

/** Walks every waiting task of this user one step forward. */
export async function advancePcQueue(uid: string) {
  const snap = await queue(uid).where("status", "in", ACTIVE).get();
  const rows = snap.docs.map((d) => ({ ref: d.ref, q: d.data() as Q })).sort((a, b) => a.q.createdAt - b.q.createdAt).slice(0, 3);
  for (const x of rows) await advanceOne(uid, x.ref, x.q);
}

// ---------------- status / stop (used by /jobs, /status, /stop and the pc.* tools) ----------------

export async function pcStatusText(uid: string, chatId: string): Promise<string> {
  const lines: string[] = [];
  const waiting = (await queue(uid).where("status", "in", ACTIVE).get()).docs.map((d) => d.data() as Q).filter((q) => q.chatId === chatId);
  for (const q of waiting) lines.push(`⏳ Queued (${q.status === "setup" ? "browser setup" : "waiting to start"}): ${clip(q.task, 100)}`);

  const j = (await userRef(uid).collection("pcJobs").doc(chatId).get()).data() as { running?: boolean; task?: string; job?: { id: string; sandboxId: string } } | undefined;
  if (j?.running && j.job) {
    try {
      const sb = await connect(await e2bKeyOf(uid), j.job.sandboxId);
      const s = await runnerStatus(sb, j.job.id, 0);
      const last = s.events.filter((e) => e.k !== "done").slice(-4).map((e) => "• " + clip(String(e.text), 140));
      lines.push(`🖥️ ${s.state.status === "running" ? "Running" : s.state.status}: ${clip(j.task ?? "", 100)}\nStep ${s.state.step ?? "?"}${last.length ? "\n" + last.join("\n") : ""}`);
    } catch { lines.push(`🖥️ A task was running (${clip(j.task ?? "", 100)}), but the browser cannot be reached right now.`); }
  }
  return lines.length ? lines.join("\n\n") : "No browser task is running right now.";
}

export async function stopPcTask(uid: string, chatId: string): Promise<string> {
  let n = 0;
  for (const d of (await queue(uid).where("status", "in", ACTIVE).get()).docs) {
    if ((d.data() as Q).chatId === chatId) { await d.ref.update({ status: "cancelled", updatedAt: Date.now() }); n++; }
  }
  const j = (await userRef(uid).collection("pcJobs").doc(chatId).get()).data() as { running?: boolean; job?: { id: string; sandboxId: string } } | undefined;
  if (j?.running && j.job) {
    try {
      const sb = await connect(await e2bKeyOf(uid), j.job.sandboxId);
      await stopRunner(sb, j.job.id);
      return "🛑 The task was stopped. A report of what got done will arrive here shortly.";
    } catch (e) { return `Problem stopping the task: ${e instanceof Error ? e.message : "unknown"}`; }
  }
  return n ? `🛑 Cancelled ${n} queued task(s).` : "No browser task found to stop.";
}