// Kadam 2 — app-side cloud-agent client (browser / Electron / Capacitor webview).
//
// When NEXT_PUBLIC_BRIDGE_URL is configured, the chat submit enqueues a cloud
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
import { collection, doc, limit, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import type { Job } from "./job-core";
import { progressLabel } from "./job-core";

/** Bridge base URL, e.g. https://bridge.agenticvnus.xyz — set NEXT_PUBLIC_BRIDGE_URL. */
const bridgeUrl = (): string =>
  String(process.env.NEXT_PUBLIC_BRIDGE_URL ?? "").replace(/\/$/, "");

/** True only when a bridge URL is configured: the chat then uses the cloud queue. */
export const bridgeConfigured = (): boolean => /^https?:\/\/\S+$/.test(bridgeUrl());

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
  const base = bridgeUrl();
  if (!base) throw new CloudAgentUnavailable();
  const token = await idToken();
  let lastError: CloudAgentUnavailable | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${base}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(o),
      });
    } catch {
      lastError = new CloudAgentUnavailable();
      continue; // same idempotency key: safe to ask again
    }
    const data = (await res.json().catch(() => ({}))) as Partial<EnqueueResult> & { message?: string };
    if (!res.ok || !data.jobId) {
      // Bridge messages are already calm English (plan gates, trial-only…).
      throw new CloudAgentUnavailable(data.message || undefined, res.status);
    }
    return { jobId: data.jobId, state: data.state ?? "queued", deduplicated: Boolean(data.deduplicated) };
  }
  throw lastError ?? new CloudAgentUnavailable();
}

/** Stop a job. Queued cancels at once; running gets stopRequested, the agent polls and stops cleanly. */
export async function stopJob(jobId: string): Promise<void> {
  const base = bridgeUrl();
  if (!base) throw new CloudAgentUnavailable();
  const res = await fetch(`${base}/jobs/${encodeURIComponent(jobId)}/stop`, {
    method: "POST",
    headers: { authorization: `Bearer ${await idToken()}` },
  }).catch(() => null);
  if (!res || !res.ok) throw new CloudAgentUnavailable("Stop could not be sent. Please try again.", res?.status ?? 0);
}

/** Answer a waiting_approval job (approval card / ask_user) so the agent resumes. */
export async function approveJob(jobId: string, answer: string): Promise<void> {
  const base = bridgeUrl();
  if (!base) throw new CloudAgentUnavailable();
  const res = await fetch(`${base}/jobs/${encodeURIComponent(jobId)}/approve`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await idToken()}` },
    body: JSON.stringify({ answer }),
  }).catch(() => null);
  if (!res || !res.ok) {
    throw new CloudAgentUnavailable("That answer could not be sent. Please try again.", res?.status ?? 0);
  }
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
