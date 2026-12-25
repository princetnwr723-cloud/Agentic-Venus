// Kadam 2 — app-side cloud-agent client (browser / Electron / Capacitor webview).
//
// When the old bridge URL is configured, the chat submit enqueues a cloud
// job here instead of running the agent in the page/server route: the bridge
// Worker verifies the Firebase ID token, checks the trial/plan gates, writes
// users/{uid}/jobs/{jobId} and starts/resumes the user's E2B sandbox. The job
// then runs with the app closed; the UI only SUBSCRIBES to the job document
// (CloudJobDock) for the dots pill, live progress, the approval card and the
// final state. The result itself is appended to the chat by the agent.
// When the bridge is NOT configured, bridgeConfigured() is false and the chat
// uses the existing path exactly as before — nothing breaks.
//
// Secret keys never travel from the browser: the user's provider key is a
// vault placeholder here; the bridge decrypts it from the vault (or uses the
// platform key) and injects it into the sandbox only. This client sends only
// the prompt, chat id, provider/model NAMES and the idempotency key.
import { collection, doc, getDoc, limit, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { newJob } from "./job-core";
import { auth, db } from "@/lib/firebase";
import type { Job } from "./job-core";
import { progressLabel } from "./job-core";

/**
 * NO BRIDGE (Prince, 25 Dec 2026): the app writes the job straight to
 * Firestore (users/{uid}/jobs/{jobId}); Prince's agent machine polls
 * Firestore, checks the plan gate there, and runs it. Nothing sits between.
 * Enabled only when the machine is live: NEXT_PUBLIC_AGENT_MACHINE=1.
 * Until then the existing path runs untouched — jobs never queue into void.
 */
export const agentMachineConfigured = (): boolean =>
  String(process.env.NEXT_PUBLIC_AGENT_MACHINE ?? "") === "1";
/** Legacy name kept for callers; now means "cloud queue via agent machine". */
export const bridgeConfigured = agentMachineConfigured;

export class CloudAgentUnavailable extends Error {
  /** HTTP status from the bridge (402/429 = a calm plan/trial gate answer, 0 = network). */
  status: number;
  constructor(
    message = "Your agent could not be started right now. Please try again in a moment.",
    status = 0,
  ) {
    super(message);
    this.name = "CloudAgentUnavailable";
    this.status = status;
  }
  /** A gate refusal is an answer to show in chat, never a reason to run around it. */
  get isGate(): boolean {
    return this.status === 402 || this.status === 429;
  }
}

async function idToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new CloudAgentUnavailable("Please sign in again to run your agent.", 401);
  return user.getIdToken();
}

export type EnqueueResult = { jobId: string; state: Job["state"]; deduplicated: boolean };

/**
 * Send a chat message as a cloud job. `idempotencyKey` must be stable for one
 * user action (e.g. `${chatId}:${clientMessageId}`) so a double-tap or a
 * retried request never runs the task twice. A lost response is retried once
 * with the same key — the bridge returns the same job, never a duplicate.
 */
export async function enqueueJob(o: {
  chatId: string;
  prompt: string;
  agentId?: string;
  idempotencyKey: string;
  modelProvider?: string;
  model?: string;
}): Promise<EnqueueResult> {
  if (!agentMachineConfigured()) throw new CloudAgentUnavailable();
  const user = auth.currentUser;
  if (!user) throw new CloudAgentUnavailable("Please sign in again to run your agent.", 401);
  // Deterministic id from the idempotency key: double-tap = same doc, never twice.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(o.idempotencyKey));
  const jobId = "job_" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const ref = doc(db, "users", user.uid, "jobs", jobId);
  const existing = await getDoc(ref).catch(() => null);
  if (existing?.exists()) {
    const d = existing.data() as Partial<Job>;
    return { jobId, state: d.state ?? "queued", deduplicated: true };
  }
  const job = newJob({ id: jobId, uid: user.uid, chatId: o.chatId, prompt: o.prompt,
    agentId: o.agentId, idempotencyKey: o.idempotencyKey });
  await setDoc(ref, { ...job,
    ...(o.modelProvider ? { modelProvider: o.modelProvider } : {}),
    ...(o.model ? { model: o.model } : {}) });
  return { jobId, state: "queued", deduplicated: false };
}

/** Stop a job directly in Firestore: queued cancels, running gets the flag. */
export async function stopJob(jobId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new CloudAgentUnavailable("Please sign in again.", 401);
  const ref = doc(db, "users", user.uid, "jobs", jobId);
  const snap = await getDoc(ref).catch(() => null);
  const state = snap?.data()?.state;
  await updateDoc(ref, state === "queued"
    ? { stopRequested: true, state: "cancelled", progress: "Stopped", updatedAt: Date.now() }
    : { stopRequested: true, updatedAt: Date.now() });
}

/** Answer a waiting_approval job; the machine resumes it. */
export async function approveJob(jobId: string, answer: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new CloudAgentUnavailable("Please sign in again.", 401);
  await updateDoc(doc(db, "users", user.uid, "jobs", jobId),
    { approvalAnswer: String(answer).slice(0, 4000), updatedAt: Date.now() });
}

export type LiveJob = Job & { label: string };

/**
 * Live job state for the UI. Returns an unsubscribe function.
 * Firestore rules let the owner READ their jobs; only the bridge/agent write.
 */
export function subscribeJob(
  uid: string,
  jobId: string,
  onJob: (job: LiveJob | null) => void,
): () => void {
  return onSnapshot(
    doc(db, "users", uid, "jobs", jobId),
    (snap) => {
      if (!snap.exists()) return onJob(null);
      const job = { id: snap.id, ...(snap.data() as Omit<Job, "id">) };
      onJob({ ...job, label: progressLabel(job) });
    },
    () => onJob(null),
  );
}

/**
 * The chat's recent cloud jobs, newest first — how the UI re-attaches after
 * the app was closed/reopened (or on another device) without page memory.
 * Same capped pattern as the server-run dock (watchChatRuns).
 */
export function subscribeChatJobs(
  uid: string,
  chatId: string,
  onJobs: (jobs: LiveJob[]) => void,
): () => void {
  const q = query(collection(db, "users", uid, "jobs"), where("chatId", "==", chatId), limit(12));
  return onSnapshot(
    q,
    (snap) => {
      const jobs = snap.docs
        .map((d) => {
          const job = { id: d.id, ...(d.data() as Omit<Job, "id">) };
          return { ...job, label: progressLabel(job) };
        })
        .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
      onJobs(jobs);
    },
    () => onJobs([]),
  );
}
