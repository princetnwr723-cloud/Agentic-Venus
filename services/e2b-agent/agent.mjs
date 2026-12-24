// AgenticVenus agent loop — runs INSIDE the user's E2B cloud computer.
//
// This is the piece that makes "app closed / phone off, work still happens"
// true: the bridge only starts this sandbox; this loop claims queued jobs
// from Firestore, works on them, writes progress/checkpoints/results back,
// and pauses the sandbox when idle (paused = $0, state kept).
//
// Auth: a SCOPED Firebase custom token (claims: agent_uid = this user only),
// exchanged for an ID token, then Firestore REST. Security rules let this
// identity touch only users/{uid}/jobs + chats — never billing, plan, vault
// or another user. The token expires hourly; refresh goes through the bridge
// with a per-sandbox secret. The platform E2B key and the Firebase service
// account are NEVER present in this sandbox.
//
// Model work (Kadam 2): brain.mjs is the real model + tools loop
// (OpenAI-compatible / Anthropic / Gemini, shell + files + web tools inside
// this computer, destructive actions pause for owner approval). Without a
// model key configured the job fails calmly and says so in the chat —
// nothing here fakes a result. Connected-app (Composio) tools and the
// visible browser are NOT in the brain yet; that gate is documented in
// docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md, not hidden.
//
// Env (injected by the bridge at sandbox CREATE only — E2B resume cannot
// change env, so a rotated key needs a fresh computer or the per-job key):
//   VENUS_UID, VENUS_PROJECT_ID, VENUS_FIREBASE_API_KEY (public web key),
//   VENUS_AGENT_CUSTOM_TOKEN, VENUS_AGENT_REFRESH_SECRET, VENUS_BRIDGE_URL,
//   VENUS_MODEL_PROVIDER, VENUS_MODEL_API_KEY, VENUS_MODEL, VENUS_MODEL_BASE_URL
//   (user's vault key decrypted by the bridge, or Prince's platform key)

import { runBrain } from "./brain.mjs";

const env = process.env;
const UID = env.VENUS_UID;
const PROJECT = env.VENUS_PROJECT_ID;
const WORKER_ID = env.VENUS_SANDBOX_ID || `sandbox-${Math.random().toString(36).slice(2, 10)}`;
const LEASE_MS = 90_000;
const HEARTBEAT_MS = 30_000;
const POLL_MS = 5_000;
const IDLE_PAUSE_MS = 5 * 60_000; // no queued job for 5 min -> ask bridge/E2B to pause

if (!UID || !PROJECT) {
  console.error("agent: VENUS_UID / VENUS_PROJECT_ID missing — exiting");
  process.exit(1);
}

// ---------- scoped Firestore REST (ID token from custom token) ----------

let idToken = null;
let idTokenExpiresAt = 0;
let customToken = env.VENUS_AGENT_CUSTOM_TOKEN ?? "";

async function refreshCustomToken() {
  if (!env.VENUS_BRIDGE_URL || !env.VENUS_AGENT_REFRESH_SECRET) return false;
  const res = await fetch(`${env.VENUS_BRIDGE_URL}/agent/token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.VENUS_AGENT_REFRESH_SECRET}`,
    },
    body: JSON.stringify({ uid: UID }),
  }).catch(() => null);
  if (!res?.ok) return false;
  const body = await res.json().catch(() => ({}));
  if (!body.customToken) return false;
  customToken = body.customToken;
  return true;
}

async function getIdToken() {
  if (idToken && idTokenExpiresAt > Date.now() + 60_000) return idToken;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(env.VENUS_FIREBASE_API_KEY ?? "")}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: customToken, returnSecureToken: true }),
      },
    ).catch(() => null);
    if (res?.ok) {
      const body = await res.json();
      idToken = body.idToken;
      idTokenExpiresAt = Date.now() + Number(body.expiresIn ?? 3600) * 1000;
      return idToken;
    }
    if (!(await refreshCustomToken())) break; // expired custom token -> mint a fresh one via bridge
  }
  throw new Error("agent auth failed");
}

// Minimal Firestore value codec (same subset as the bridge).
const toFs = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
};
const fromFs = (v) => {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(fromFs);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, fromFs(x)]));
  return null;
};
const fieldsOf = (doc) => Object.fromEntries(Object.entries(doc?.fields ?? {}).map(([k, v]) => [k, fromFs(v)]));

const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
async function fsFetch(path, init = {}) {
  const token = await getIdToken();
  return fetch(`${FS}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

async function getJob(jobId) {
  const res = await fsFetch(`users/${UID}/jobs/${jobId}`);
  if (!res.ok) return null;
  return { id: jobId, ...fieldsOf(await res.json()) };
}

/**
 * Patch job fields with an optimistic precondition on updateTime: if another
 * writer touched the job since we read it, Firestore returns 412 and the
 * claim is lost cleanly instead of double-running. Returns true on success.
 */
async function patchJob(job, patch) {
  const mask = Object.keys(patch).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const pre = job._updateTime ? `&currentDocument.updateTime=${encodeURIComponent(job._updateTime)}` : "";
  const res = await fsFetch(`users/${UID}/jobs/${job.id}?${mask}${pre}`, {
    method: "PATCH",
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, toFs(v)])) }),
  });
  if (res.status === 412) return false; // somebody else won the race
  if (!res.ok) throw new Error(`job patch failed (${res.status})`);
  const body = await res.json().catch(() => ({}));
  job._updateTime = body.updateTime ?? job._updateTime;
  Object.assign(job, patch);
  return true;
}

async function listQueuedJobs() {
  const res = await fsFetch(`users/${UID}:runQuery`, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "jobs" }],
        where: { fieldFilter: { field: { fieldPath: "state" }, op: "EQUAL", value: { stringValue: "queued" } } },
        orderBy: [{ field: { fieldPath: "createdAt" }, direction: "ASCENDING" }],
        limit: 10,
      },
    }),
  });
  if (!res.ok) return [];
  const rows = await res.json().catch(() => []);
  return rows.filter((r) => r.document).map((r) => ({
    id: r.document.name.split("/").at(-1),
    _updateTime: r.document.updateTime,
    ...fieldsOf(r.document),
  }));
}

// ---------- batched progress writes ----------
// Progress/heartbeat are coalesced: at most one write per HEARTBEAT_MS, so a
// chatty agent never turns into a Firestore write storm (cost + quota).
function makeProgressWriter(job) {
  let pending = null;
  let lastWrite = 0;
  let timer = null;
  const flush = async () => {
    if (!pending) return;
    const patch = pending;
    pending = null;
    lastWrite = Date.now();
    await patchJob(job, patch).catch(() => {});
  };
  return {
    update(patch) {
      pending = { ...(pending ?? {}), ...patch, leaseUntil: Date.now() + LEASE_MS, updatedAt: Date.now() };
      const wait = Math.max(0, HEARTBEAT_MS - (Date.now() - lastWrite));
      if (wait === 0) void flush();
      else if (!timer) timer = setTimeout(() => { timer = null; void flush(); }, wait);
    },
    async flushNow() {
      if (timer) { clearTimeout(timer); timer = null; }
      await flush();
    },
  };
}

// ---------- the agent turn (Kadam 2 brain) ----------

/** Recent chat history + coworker identity, so the brain continues the conversation. */
async function loadChatContext(job) {
  if (!job.chatId) return { history: [], systemExtra: "" };
  const res = await fsFetch(`users/${UID}/chats/${job.chatId}`).catch(() => null);
  if (!res?.ok) return { history: [], systemExtra: "" };
  const chat = fieldsOf(await res.json().catch(() => ({})));
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  // The prompt itself is already the newest user message in most flows;
  // drop a trailing duplicate so the model does not see it twice.
  const history = messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-21);
  if (history.at(-1)?.role === "user" && history.at(-1).content.trim() === String(job.prompt ?? "").trim()) {
    history.pop();
  }
  const systemExtra = [
    chat.agentName ? `Your name is ${chat.agentName}.` : "",
    chat.role ? `Your role: ${String(chat.role).slice(0, 500)}` : "",
    job.source === "routine" ? "This task came from the owner's routine schedule. Report the result in this chat." : "",
    job.source === "email" ? "This task came from coworker email. Follow the email safety rules in the task exactly." : "",
  ].filter(Boolean).join("\n");
  return { history, systemExtra, provider: chat.provider, model: chat.model };
}

/** Per-job user key: pulled once from the bridge, held in memory only for this turn. */
async function pullJobKey(job) {
  if (!env.VENUS_BRIDGE_URL || !env.VENUS_AGENT_REFRESH_SECRET) return null;
  const res = await fetch(`${env.VENUS_BRIDGE_URL}/agent/job-key`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.VENUS_AGENT_REFRESH_SECRET}`,
    },
    body: JSON.stringify({ uid: UID, jobId: job.id }),
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = await res.json().catch(() => ({}));
  return body.key?.apiKey ? body.key : null;
}

async function runAgentTurn(job, { report, shouldStop }) {
  const [{ history, systemExtra, provider, model }, jobKey] = await Promise.all([
    loadChatContext(job).catch(() => ({ history: [], systemExtra: "" })),
    pullJobKey(job).catch(() => null),
  ]);
  // The chat's chosen provider/model win when the sandbox key matches that
  // provider; a per-job key always wins for this one turn.
  const turnEnv = { ...env };
  if (jobKey) {
    turnEnv.VENUS_MODEL_PROVIDER = jobKey.provider;
    turnEnv.VENUS_MODEL_API_KEY = jobKey.apiKey;
    if (jobKey.model) turnEnv.VENUS_MODEL = jobKey.model;
  } else if (provider && provider === env.VENUS_MODEL_PROVIDER && model && !job.model) {
    turnEnv.VENUS_MODEL = model;
  }
  return runBrain(job, { env: turnEnv, report, shouldStop, history, systemExtra });
}

// ---------- job execution ----------

async function runJob(job) {
  const claimed = await patchJob(job, {
    state: "claimed", leaseOwner: WORKER_ID, leaseUntil: Date.now() + LEASE_MS,
    attempts: Number(job.attempts ?? 0) + 1, sandboxId: WORKER_ID,
    progress: "Starting", updatedAt: Date.now(),
  });
  if (!claimed) return; // another sandbox won; nothing to do

  const startedAt = Date.now();
  const writer = makeProgressWriter(job);
  await patchJob(job, { state: "running", progress: "Working on it", updatedAt: Date.now() }).catch(() => {});

  let stopSeen = false;
  let lastBeat = Date.now();
  const stopPoll = setInterval(async () => {
    const fresh = await getJob(job.id).catch(() => null);
    if (fresh?.stopRequested) stopSeen = true;
    if (Date.now() - lastBeat >= HEARTBEAT_MS) {
      lastBeat = Date.now();
      writer.update({}); // heartbeat: renew the lease even between steps
    }
  }, 5_000); // Stop is polled every 5s so the square button feels immediate

  try {
    const out = await runAgentTurn(job, {
      report: ({ progress, checkpoint } = {}) => writer.update({
        ...(progress ? { progress: String(progress).slice(0, 120) } : {}),
        // Keep a pending approval checkpoint until the turn ends, so a
        // sandbox death mid-resume can still continue the same conversation.
        ...(checkpoint ? { checkpoint: job.checkpoint?.pending && !checkpoint.pending
          ? { ...checkpoint, pending: job.checkpoint.pending } : checkpoint } : {}),
      }),
      shouldStop: () => stopSeen,
    });
    await writer.flushNow();
    const cloudSecondsUsed = Math.round((Date.now() - startedAt) / 1000);
    if (stopSeen || out?.stopped) {
      await patchJob(job, {
        state: "cancelled", progress: "Stopped", leaseOwner: null, leaseUntil: null,
        tokensUsed: Number(out?.tokensUsed ?? 0), tokensEstimated: Boolean(out?.tokensEstimated),
        cloudSecondsUsed, updatedAt: Date.now(),
      });
      await meter(job, out, cloudSecondsUsed);
      return;
    }
    if (out?.waitingApproval) {
      await patchJob(job, {
        state: "waiting_approval", progress: "Waiting for you",
        approvalQuestion: String(out.waitingApproval).slice(0, 2000),
        ...(out.checkpoint ? { checkpoint: out.checkpoint } : {}),
        tokensUsed: Number(out.tokensUsed ?? 0),
        tokensEstimated: Boolean(out.tokensEstimated),
        leaseOwner: null, leaseUntil: null, cloudSecondsUsed, updatedAt: Date.now(),
      });
      await appendChatMessage(job, String(out.waitingApproval));
      await notify(job, "Waiting for you", String(out.waitingApproval).slice(0, 200));
      return;
    }
    await patchJob(job, {
      state: "done", progress: "Done", result: String(out?.text ?? "").slice(0, 32_000),
      tokensUsed: Number(out?.tokensUsed ?? 0), tokensEstimated: Boolean(out?.tokensEstimated),
      approvalAnswer: null, checkpoint: null, cloudSecondsUsed,
      leaseOwner: null, leaseUntil: null, updatedAt: Date.now(),
    });
    await meter(job, out, cloudSecondsUsed);
    await appendChatMessage(job, String(out?.text ?? ""));
    await notify(job, "Your agent finished", String(out?.text ?? "Done").slice(0, 200));
  } catch (e) {
    await writer.flushNow().catch(() => {});
    const message = e instanceof Error && e.message ? e.message
      : "Your agent could not finish this. Please send it again.";
    await patchJob(job, {
      state: stopSeen ? "cancelled" : "failed",
      progress: "Stopped", error: message,
      cloudSecondsUsed: Math.round((Date.now() - startedAt) / 1000),
      leaseOwner: null, leaseUntil: null, updatedAt: Date.now(),
    }).catch(() => {});
    if (!stopSeen) await appendChatMessage(job, message).catch(() => {});
  } finally {
    clearInterval(stopPoll);
  }
}

/** Append the assistant result to the chat document (CAS with retries: a message
 *  landing meanwhile must never lose the result or be clobbered by it). */
async function appendChatMessage(job, text) {
  if (!text || !job.chatId) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fsFetch(`users/${UID}/chats/${job.chatId}`).catch(() => null);
    if (!res?.ok) return;
    const doc = await res.json().catch(() => null);
    if (!doc) return;
    const chat = fieldsOf(doc);
    const messages = Array.isArray(chat.messages) ? chat.messages : [];
    if (messages.some((m) => m?.jobId === job.id && m?.content === text)) return; // already appended
    messages.push({ role: "assistant", content: text, at: Date.now(), jobId: job.id });
    const patch = await fsFetch(
      `users/${UID}/chats/${job.chatId}?updateMask.fieldPaths=messages&currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}`,
      { method: "PATCH", body: JSON.stringify({ fields: { messages: toFs(messages) } }) },
    ).catch(() => null);
    if (patch?.ok) return;
    if (patch && patch.status !== 412) return; // only a lost race is worth retrying
  }
}

/** Fold tokens + cloud seconds into billing/usage via the bridge (idempotent per job). */
async function meter(job, out, cloudSecondsUsed) {
  if (!env.VENUS_BRIDGE_URL || !env.VENUS_AGENT_REFRESH_SECRET) return;
  await fetch(`${env.VENUS_BRIDGE_URL}/agent/meter`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.VENUS_AGENT_REFRESH_SECRET}`,
    },
    body: JSON.stringify({
      uid: UID, jobId: job.id,
      tokensUsed: Number(out?.tokensUsed ?? 0),
      tokensEstimated: Boolean(out?.tokensEstimated),
      cloudSecondsUsed,
    }),
  }).catch(() => {});
}

async function notify(job, title, body) {
  if (!env.VENUS_BRIDGE_URL || !env.VENUS_AGENT_REFRESH_SECRET) return;
  await fetch(`${env.VENUS_BRIDGE_URL}/agent/notify`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.VENUS_AGENT_REFRESH_SECRET}`,
    },
    body: JSON.stringify({ uid: UID, title, body, chatId: job.chatId, jobId: job.id }),
  }).catch(() => {});
}

// ---------- main loop ----------

async function main() {
  let idleSince = Date.now();
  for (;;) {
    let jobs = [];
    try { jobs = await listQueuedJobs(); } catch { /* transient: retry next poll */ }
    const next = jobs.find((j) => !j.stopRequested);
    if (!next) {
      if (Date.now() - idleSince > IDLE_PAUSE_MS) {
        // Idle: exiting lets E2B autoPause keep the computer's state at $0.
        // The bridge resumes it on the next job. (Template must run this
        // loop as its start command — see README.md.)
        console.log("agent: idle, exiting so the computer can pause");
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    idleSince = Date.now();
    await runJob(next).catch(() => {});
    idleSince = Date.now();
  }
}

main().catch((e) => {
  console.error("agent: fatal", e instanceof Error ? e.message : "unknown");
  process.exit(1);
});
