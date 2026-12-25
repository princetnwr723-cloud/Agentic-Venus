// Agent machine executors — the EXECUTORS_MODULE server.mjs loads.
// NO BRIDGE. Prince's decisions (24–25 Dec 2026), enforced here:
//   - Model is ALWAYS the user's own key/plan, trial included. There is no
//     owner/platform model key fallback anywhere in this file: no user key
//     = calm English failure telling the user to add their key.
//   - Routing: chat ("hi") = model only, cloud PC asleep. Tool work
//     (email/calendar/Slack/…) = Composio REST, cloud PC asleep. Browser /
//     file work = wake an E2B cloud PC. (routing.mjs picks the lane; this
//     module never wakes a PC from the chat/tool lanes.)
//   - Owner keys (COMPOSIO_API_KEY, E2B_API_KEY, Firebase, JOB_KEY_SECRET /
//     ROUTINE_RUNNER_SECRET) come from the owner tijori, handed in as `env`
//     by server.mjs (memory only). Values are never logged or returned.
//   - User key handoff: the app seals the user's provider key for ONE job
//     into users/{uid}/jobKeys/{jobId} { provider, model, iv, ct }
//     (AES-256-GCM, AAD "uid:jobId", key from JOB_KEY_SECRET or HKDF over
//     ROUTINE_RUNNER_SECRET — same contract services/bridge used). The
//     machine pulls it once, deletes the doc, holds the key in memory for
//     this job only. The user's tijori itself is never opened here — by
//     design Prince/machine cannot open it.
//   - Plan gate + metering on the machine, Prince's exact numbers from
//     lib/plan-limits.ts (mirrored below; a test pins them). Running work
//     is never killed by a gate; only new starts are refused. 80% = warn.
//   - No fake success: empty model text, a missing key, an unconnected
//     app, or the not-yet-wired browser loop all fail calmly in English.
//     Raw provider/technical errors never reach the user.
//
// Run: EXECUTORS_MODULE=./executors.mjs node server.mjs
//      (server.mjs defaults to this module when the env var is unset.)

import { getDoc, patchDoc, deleteDoc } from "./firestore-rest.mjs";

export class CalmError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = "CalmError";
    this.calm = true;
    Object.assign(this, extra); // may carry tokensUsed / cloudSecondsUsed for metering
  }
}
const calm = (message, extra) => new CalmError(message, extra);

export const MESSAGES = {
  noUserKey:
    "Add your AI key to run your agent: Settings → AI key. Your model is always your own key, including in the trial. Your message is saved — send it again after adding the key.",
  keyRejected:
    "Your AI key was not accepted by your provider. Check the key in Settings → AI key, then send this again.",
  modelLimit:
    "Your AI provider says your key has hit its limit right now. Wait a little, or check your provider account, then send this again.",
  modelDown:
    "Your AI provider could not be reached just now. Please send this again in a moment.",
  emptyReply: "Your agent could not finish this. Please send it again.",
  noPlan:
    "Start your trial to run your agent: $1 for 3 days, then $29/mo. Your chats and files still work.",
  composioNotSetUp:
    "Connected apps are not set up on the cloud machine yet. Please try again soon.",
  e2bNotSetUp:
    "Your cloud computer is not set up yet. Please try again soon.",
  browserLoopPending:
    "Your cloud computer started, but the browser agent is not connected yet, so this task was not completed. Nothing was booked or bought. Please try again soon.",
};

// Prince's exact numbers (lib/plan-limits.ts, 22 Dec 2026). Mirror only —
// change them there first, then here; scripts/tests pin both copies.
export const PLAN_CAPS = {
  pro:  { tokensPerWeek: 20_000_000,  cloudHoursPerMonth: 30,  trialTokens: 5_000_000,  trialCloudHours: 3 },
  plus: { tokensPerWeek: 50_000_000,  cloudHoursPerMonth: 60,  trialTokens: 5_000_000,  trialCloudHours: 3 },
  max:  { tokensPerWeek: 100_000_000, cloudHoursPerMonth: 100, trialTokens: 10_000_000, trialCloudHours: 5 },
};

const DAY = 86_400_000;
export function weekStartUtc(now) {
  const d = new Date(now);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday);
}
const estimateTokens = (chars) => Math.ceil(Math.max(0, chars) / 4);

// ---------------- plan gate (machine-side, app can never grant itself) ----

/** Effective plan from a billing/plan doc. Accepts both the app shape
 *  { plan, status, accessUntil, trialing, trialEndsAt } and the machine
 *  webhook shape { plan, state }. Legacy free-trial docs never give access. */
export function effectivePlan(planDoc, now = Date.now()) {
  if (!planDoc || !PLAN_CAPS[planDoc.plan]) return "free";
  if (planDoc.trial && !planDoc.trialing) return "free";
  if (planDoc.state === "active") return planDoc.plan;
  if (planDoc.status === "active" && Number(planDoc.accessUntil || 0) > now) return planDoc.plan;
  return "free";
}
export const isTrialing = (planDoc, plan, now = Date.now()) =>
  Boolean(planDoc?.trialing) && plan !== "free" &&
  (!planDoc.trialEndsAt || Number(planDoc.trialEndsAt) > now);

/**
 * May this job start? Token gate on every lane; cloud-hours gate only on
 * the browser lane (chat/tool never wake the PC, so they never burn cloud
 * hours). Returns { ok, plan, trialing, warn80, cloudSecondsLeft } or
 * { ok:false, message } with calm English.
 */
export function planGateFull(planDoc, usageDoc, lane, now = Date.now()) {
  const plan = effectivePlan(planDoc, now);
  if (plan === "free") return { ok: false, code: "no_plan", message: MESSAGES.noPlan };
  const caps = PLAN_CAPS[plan];
  const trialing = isTrialing(planDoc, plan, now);
  const sameWeek = Number(usageDoc?.tokenWeekStart) === weekStartUtc(now);
  const tokensUsed = trialing
    ? Number(usageDoc?.trialTokens || 0)
    : sameWeek ? Number(usageDoc?.tokensWeek || 0) : 0;
  const tokenCap = trialing ? caps.trialTokens : caps.tokensPerWeek;
  if (tokensUsed >= tokenCap) {
    return { ok: false, code: "tokens", plan, trialing, message: trialing
      ? "Your trial token limit is used up. Your full weekly tokens start when the trial converts, or upgrade in Settings → Plans. Your chats and files still work."
      : "Your weekly token limit is used up. It resets on Monday. Upgrade in Settings → Plans for more. Your chats and files still work." };
  }
  const windowRolled = !Number(usageDoc?.windowStart) || now - Number(usageDoc.windowStart) >= 30 * DAY;
  const cloudUsedSec = windowRolled ? 0 : Number(usageDoc?.pcSeconds || 0);
  const cloudCapSec = (trialing ? caps.trialCloudHours : caps.cloudHoursPerMonth) * 3600;
  if (lane === "browser" && cloudUsedSec >= cloudCapSec) {
    return { ok: false, code: "cloud_hours", plan, trialing, message: trialing
      ? "Your trial cloud time is used up. Your full cloud hours start when the trial converts, or upgrade in Settings → Plans."
      : "Your cloud computer hours for this month are used up. They reset next month, or upgrade in Settings → Plans." };
  }
  return { ok: true, plan, trialing,
    warn80: tokensUsed >= tokenCap * 0.8,
    cloudSecondsLeft: Math.max(0, cloudCapSec - cloudUsedSec) };
}

/** Usage-doc patch for one finished job (same windows as lib/billing-server.ts). */
export function meteringPatch(usageDoc, { tokensUsed = 0, cloudSecondsUsed = 0, estimated = false, trialing = false }, now = Date.now()) {
  const sameWeek = Number(usageDoc?.tokenWeekStart) === weekStartUtc(now);
  const rolled = !Number(usageDoc?.windowStart) || now - Number(usageDoc.windowStart) >= 30 * DAY;
  const tokens = Math.max(0, Math.round(tokensUsed));
  const seconds = Math.max(0, Math.round(cloudSecondsUsed));
  return {
    windowStart: rolled ? now : Number(usageDoc.windowStart),
    tokens: (rolled ? 0 : Number(usageDoc?.tokens || 0)) + tokens,
    pcSeconds: (rolled ? 0 : Number(usageDoc?.pcSeconds || 0)) + seconds,
    tokenWeekStart: weekStartUtc(now),
    tokensWeek: (sameWeek ? Number(usageDoc?.tokensWeek || 0) : 0) + tokens,
    tokensEstimated: Boolean((sameWeek && usageDoc?.tokensEstimated) || estimated),
    ...(trialing ? { trialTokens: Number(usageDoc?.trialTokens || 0) + tokens } : {}),
    updatedAt: now,
  };
}

// ---------------- user key (one-time sealed jobKey) -----------------------

async function jobKeyCryptoKey(env) {
  if (env.JOB_KEY_SECRET?.trim()) {
    const bytes = Buffer.from(env.JOB_KEY_SECRET.trim(), "base64");
    if (bytes.length === 32)
      return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["decrypt"]);
  }
  if (!env.ROUTINE_RUNNER_SECRET) return null;
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(env.ROUTINE_RUNNER_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("agenticvenus-jobkey-salt"), info: enc.encode("agenticvenus-jobkey-v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}

/** Pull + delete the one-time sealed user key for this job. Null = none. */
export async function pullJobKey(env, uid, jobId, store) {
  const path = `users/${uid}/jobKeys/${jobId}`;
  const doc = await store.getDoc(env, path).catch(() => null);
  if (!doc?.ct || !doc?.iv) return null;
  await store.deleteDoc(env, path).catch(() => {}); // one-time, even on failure below
  const key = await jobKeyCryptoKey(env).catch(() => null);
  if (!key) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(doc.iv, "base64"),
        additionalData: new TextEncoder().encode(`${uid}:${jobId}`) },
      key, Buffer.from(doc.ct, "base64"));
    const apiKey = new TextDecoder().decode(plain);
    if (!apiKey) return null;
    return { provider: String(doc.provider || "").toLowerCase(), model: String(doc.model || ""), apiKey };
  } catch { return null; }
}

// ---------------- model call (user's key only) ----------------------------

export const PROVIDERS = {
  openai:     { baseUrl: "https://api.openai.com/v1",        defaultModel: "gpt-4o-mini" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1",     defaultModel: "openai/gpt-4o-mini" },
  grok:       { baseUrl: "https://api.x.ai/v1",              defaultModel: "grok-4-fast" },
  mistral:    { baseUrl: "https://api.mistral.ai/v1",        defaultModel: "mistral-large-latest" },
  groq:       { baseUrl: "https://api.groq.com/openai/v1",   defaultModel: "llama-3.3-70b-versatile" },
  deepseek:   { baseUrl: "https://api.deepseek.com/v1",      defaultModel: "deepseek-chat" },
  perplexity: { baseUrl: "https://api.perplexity.ai",        defaultModel: "sonar" },
  apinex:     { baseUrl: "https://apinex.bond/v1",           defaultModel: "gpt-4o-mini" },
  opencode:   { baseUrl: "https://opencode.ai/zen/v1",       defaultModel: "big-pickle" },
  anthropic:  { defaultModel: "claude-sonnet-5" },
  gemini:     { defaultModel: "gemini-2.0-flash" },
  custom:     { defaultModel: "" }, // OpenAI-compatible, job.modelBaseUrl (https only)
};
const SYSTEM =
  "You are AgenticVenus, the user's personal agent. Reply in English unless the user clearly writes and continues in another language. Be short, clear and helpful. Never invent results: if you could not do something, say so plainly.";

function messagesFor(job, extraSystem = "") {
  const history = Array.isArray(job.history) ? job.history.slice(-20) : [];
  const msgs = [{ role: "system", content: SYSTEM + (extraSystem ? `\n${extraSystem}` : "") }];
  for (const m of history) {
    if (["user", "assistant"].includes(m?.role) && typeof m.content === "string" && m.content.trim())
      msgs.push({ role: m.role, content: m.content.slice(0, 8000) });
  }
  msgs.push({ role: "user", content: String(job.prompt ?? "").slice(0, 32_000) });
  return msgs;
}

async function fetchJson(fetchFn, url, init, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: ctl.signal });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  } catch {
    throw calm(MESSAGES.modelDown);
  } finally { clearTimeout(timer); }
}
function providerGate(status) {
  if (status === 401 || status === 403) throw calm(MESSAGES.keyRejected);
  if (status === 429) throw calm(MESSAGES.modelLimit);
  if (status >= 400) throw calm(MESSAGES.modelDown);
}
const usageOrEstimate = (input, output, promptChars, replyChars) => {
  const total = (Number(input) || 0) + (Number(output) || 0);
  return total > 0
    ? { tokensUsed: Math.round(total), estimated: false }
    : { tokensUsed: estimateTokens(promptChars + replyChars), estimated: true };
};

/**
 * One model call on the USER's key. `cred` = { provider, model, apiKey }.
 * Returns { text, tokensUsed, estimated }. Throws CalmError on any failure —
 * provider error bodies are never forwarded (they can echo request details).
 */
export async function callModel(cred, job, { fetchFn = fetch, timeoutMs = 120_000, extraSystem = "", promptOverride = null } = {}) {
  const provider = String(cred?.provider || job.modelProvider || "").toLowerCase();
  const meta = PROVIDERS[provider];
  if (!meta || !cred?.apiKey) throw calm(MESSAGES.noUserKey);
  const model = String(cred.model || job.model || meta.defaultModel || "").trim();
  if (!model) throw calm(MESSAGES.noUserKey);
  const msgs = promptOverride
    ? [{ role: "system", content: SYSTEM + (extraSystem ? `\n${extraSystem}` : "") },
       { role: "user", content: promptOverride.slice(0, 32_000) }]
    : messagesFor(job, extraSystem);
  const promptChars = msgs.reduce((n, m) => n + m.content.length, 0);
  const done = (text, input, output) => {
    const clean = String(text ?? "").trim();
    if (!clean) throw calm(MESSAGES.emptyReply);
    return { text: clean, ...usageOrEstimate(input, output, promptChars, clean.length) };
  };

  if (provider === "anthropic") {
    const { status, data } = await fetchJson(fetchFn, "https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cred.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 4096,
        system: msgs.find((m) => m.role === "system")?.content,
        messages: msgs.filter((m) => m.role !== "system") }),
    }, timeoutMs);
    providerGate(status);
    const text = (Array.isArray(data?.content) ? data.content : [])
      .filter((b) => b?.type === "text").map((b) => b.text ?? "").join("");
    const u = data?.usage ?? {};
    return done(text, (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0), u.output_tokens);
  }
  if (provider === "gemini") {
    const system = msgs.find((m) => m.role === "system")?.content;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const { status, data } = await fetchJson(fetchFn, url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": cred.apiKey },
      body: JSON.stringify({
        contents: msgs.filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: { maxOutputTokens: 4096 },
      }),
    }, timeoutMs);
    providerGate(status);
    const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p?.text ?? "").join("");
    const um = data?.usageMetadata ?? {};
    return done(text, um.promptTokenCount, um.candidatesTokenCount);
  }
  // OpenAI-compatible: openai / openrouter / grok / mistral / groq /
  // deepseek / perplexity / apinex / opencode / custom.
  let baseUrl = meta.baseUrl;
  if (provider === "custom") {
    const raw = String(job.modelBaseUrl || cred.baseUrl || "");
    let u; try { u = new URL(raw); } catch { throw calm(MESSAGES.noUserKey); }
    if (u.protocol !== "https:") throw calm(MESSAGES.noUserKey);
    baseUrl = raw.replace(/\/+$/, "");
  }
  const { status, data } = await fetchJson(fetchFn, `${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cred.apiKey}` },
    body: JSON.stringify({ model, messages: msgs }),
  }, timeoutMs);
  providerGate(status);
  return done(data?.choices?.[0]?.message?.content,
    data?.usage?.prompt_tokens, data?.usage?.completion_tokens);
}

// ---------------- Composio (owner key, user's connected accounts) --------

const COMPOSIO_BASE = "https://backend.composio.dev/api/v3";
const READ_VERB = /^(GET|LIST|FETCH|SEARCH|FIND|READ|RETRIEVE|QUERY|CHECK|COUNT|VIEW|DESCRIBE|LOOKUP|SHOW|DOWNLOAD|EXPORT|PREVIEW|VALIDATE|VERIFY|WHOAMI)(_|$)/;
const WRITE_WORD = /(^|_)(SEND|CREATE|DELETE|REMOVE|UPDATE|EDIT|WRITE|POST|PUBLISH|PAY|TRANSFER|MERGE|PUSH|COMMIT|SHARE|CANCEL|DROP|ADD|INSERT|UPLOAD|APPROVE|REJECT|REPLY|FORWARD|ARCHIVE|MOVE|RUN|EXECUTE|SUBMIT|INVITE|ASSIGN|CLOSE|REVOKE)(_|$)/;
/** Same rule as lib/composio.ts riskOf: only clearly-read tools run unasked. */
export function toolRisk(slug, toolkit, tags = []) {
  if (tags.includes("destructiveHint")) return "write";
  if (tags.includes("readOnlyHint")) return "read";
  const action = String(slug).toUpperCase()
    .replace(new RegExp("^" + String(toolkit).toUpperCase().replace(/[^A-Z0-9]/g, "_") + "_"), "");
  return READ_VERB.test(action) && !WRITE_WORD.test(action.replace(READ_VERB, "")) ? "read" : "write";
}

async function composio(env, fetchFn, path, init = {}) {
  if (!env.COMPOSIO_API_KEY?.trim()) throw calm(MESSAGES.composioNotSetUp);
  let res;
  try {
    res = await fetchFn(`${COMPOSIO_BASE}${path}`, {
      ...init,
      headers: { "x-api-key": env.COMPOSIO_API_KEY.trim(), accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}) },
    });
  } catch { throw calm("Your connected app could not be reached just now. Please send this again in a moment."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw calm(MESSAGES.composioNotSetUp);
    throw calm("Your connected app could not finish that just now. Please send this again in a moment.");
  }
  return data;
}

/** Execute one Composio tool for this user. Returns the raw data payload. */
export async function composioExecute(env, fetchFn, uid, { toolkit, tool, args = {}, connectedAccountId = null }) {
  if (!/^[A-Za-z0-9_]{2,120}$/.test(String(tool))) throw calm(MESSAGES.emptyReply);
  const r = await composio(env, fetchFn, `/tools/execute/${encodeURIComponent(tool)}`, {
    method: "POST",
    body: JSON.stringify({ user_id: uid,
      ...(connectedAccountId ? { connected_account_id: connectedAccountId } : {}),
      arguments: args && typeof args === "object" ? args : {}, version: "latest" }),
  });
  if (r?.successful === false || r?.error)
    throw calm(`That did not go through in ${toolkit}. Nothing was changed. Please check the app connection in Settings, then send this again.`);
  return r?.data ?? null;
}

async function connectedAccounts(env, fetchFn, uid) {
  const r = await composio(env, fetchFn,
    `/connected_accounts?user_ids=${encodeURIComponent(uid)}&limit=100`);
  return (r?.items ?? [])
    .map((a) => ({ id: String(a?.id ?? ""), toolkit: String(a?.toolkit?.slug ?? "").toLowerCase(),
      status: String(a?.status ?? "").toUpperCase() }))
    .filter((a) => a.id && a.toolkit && a.status === "ACTIVE");
}
async function toolsOf(env, fetchFn, toolkit) {
  const r = await composio(env, fetchFn,
    `/tools?toolkit_slug=${encodeURIComponent(toolkit)}&limit=1000&toolkit_versions=latest`);
  return (r?.items ?? [])
    .map((t) => ({ slug: String(t?.slug ?? ""), toolkit,
      description: String(t?.human_description || t?.description || "").replace(/\s+/g, " ").slice(0, 200),
      tags: Array.isArray(t?.tags) ? t.tags.map(String) : [],
      params: Object.keys(t?.input_parameters?.properties ?? {}).slice(0, 9) }))
    .filter((t) => /^[A-Za-z0-9_]{2,120}$/.test(t.slug))
    .sort((a, b) => Number(b.tags.includes("important")) - Number(a.tags.includes("important")))
    .slice(0, 40);
}

// ---------------- E2B cloud PC -------------------------------------------

const E2B_API = "https://api.e2b.app";
export const templateForPlan = (env, plan) =>
  env[`E2B_TEMPLATE_${String(plan).toUpperCase()}`] || env.E2B_TEMPLATE || "";

async function e2b(env, fetchFn, path, init = {}) {
  if (!env.E2B_API_KEY?.trim()) throw calm(MESSAGES.e2bNotSetUp);
  let res;
  try {
    res = await fetchFn(`${E2B_API}${path}`, { ...init,
      headers: { "x-api-key": env.E2B_API_KEY.trim(), "content-type": "application/json" } });
  } catch { throw calm("Your cloud computer could not start just now. Please send this again in a moment."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw calm("Your cloud computer could not start just now. Please send this again in a moment.");
  return data;
}

/** Start (or resume) the user's cloud PC. User model key rides in sandbox
 *  env only (services/e2b-agent contract) — never the owner E2B/Firebase keys. */
export async function startCloudPc(env, fetchFn, { plan, uid, job, cred, timeoutSec }) {
  const template = templateForPlan(env, plan);
  const body = {
    ...(template ? { templateID: template } : {}),
    timeout: Math.min(3600, Math.max(60, Math.round(timeoutSec || 3600))),
    autoPause: true,
    envs: {
      VENUS_JOB_ID: String(job.id ?? ""), VENUS_UID: String(uid),
      VENUS_MODEL_PROVIDER: String(cred?.provider ?? ""), VENUS_MODEL: String(cred?.model ?? ""),
      ...(cred?.apiKey ? { VENUS_MODEL_API_KEY: cred.apiKey } : {}),
    },
    metadata: { uid: String(uid), jobId: String(job.id ?? ""), plan },
  };
  if (job.sandboxId) {
    const resumed = await e2b(env, fetchFn,
      `/sandboxes/${encodeURIComponent(job.sandboxId)}/connect`,
      { method: "POST", body: JSON.stringify({ timeout: body.timeout }) }).catch(() => null);
    if (resumed) return { sandboxId: resumed.sandboxID ?? job.sandboxId, resumed: true };
  }
  const created = await e2b(env, fetchFn, "/sandboxes",
    { method: "POST", body: JSON.stringify(body) });
  const sandboxId = created.sandboxID ?? created.sandboxId ?? created.id;
  if (!sandboxId) throw calm("Your cloud computer could not start just now. Please send this again in a moment.");
  return { sandboxId, resumed: false };
}
export const pauseCloudPc = (env, fetchFn, sandboxId) =>
  e2b(env, fetchFn, `/sandboxes/${encodeURIComponent(sandboxId)}/pause`, { method: "POST" })
    .catch(() => null);

// ---------------- executors ----------------------------------------------

/**
 * deps (all injectable for tests):
 *   fetchFn        — fetch implementation
 *   store          — { getDoc, patchDoc, deleteDoc } (firestore-rest default)
 *   resolveUserKey — async (env, job) => { provider, model, apiKey } | null
 *                    (default: one-time sealed jobKey pull)
 *   browserLoop    — async ({ sandboxId, job, cred, env }) =>
 *                    { result, tokensUsed?, estimated? } — the real in-PC
 *                    agent loop once wired; absent = honest stub failure.
 *   now            — clock
 */
export function createExecutors(deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const store = deps.store ?? { getDoc, patchDoc, deleteDoc };
  const now = deps.now ?? Date.now;
  const resolveUserKey = deps.resolveUserKey ??
    ((env, job) => pullJobKey(env, job.uid, job.id, store));

  /** Plan gate + user key + metering wrapper shared by every lane. */
  async function run(lane, job, env, work) {
    if (!job?.uid || !String(job.prompt ?? "").trim()) throw calm(MESSAGES.emptyReply);
    const [planDoc, usageDoc] = await Promise.all([
      store.getDoc(env, `users/${job.uid}/billing/plan`).catch(() => null),
      store.getDoc(env, `users/${job.uid}/billing/usage`).catch(() => null),
    ]);
    const owner = (env.OWNER_UIDS ?? "").split(",").map((s) => s.trim()).filter(Boolean)
      .includes(job.uid);
    const gate = owner
      ? { ok: true, plan: "max", trialing: false, warn80: false, cloudSecondsLeft: 3600 }
      : planGateFull(planDoc, usageDoc, lane, now());
    if (!gate.ok) throw calm(gate.message);
    const cred = await resolveUserKey(env, job).catch(() => null);
    if (!cred?.apiKey || !PROVIDERS[String(cred.provider || "").toLowerCase()])
      throw calm(MESSAGES.noUserKey);
    let out;
    try {
      out = await work({ gate, cred });
    } catch (e) {
      // Meter whatever really burned (e.g. cloud seconds) even on failure.
      if (e?.calm && (e.tokensUsed || e.cloudSecondsUsed))
        await meter(job, env, usageDoc, gate, e).catch(() => {});
      throw e;
    }
    const metered = await meter(job, env, usageDoc, gate, out)
      .then(() => true).catch(() => false);
    return { result: out.result, tokensUsed: out.tokensUsed ?? 0,
      cloudSecondsUsed: lane === "browser" ? (out.cloudSecondsUsed ?? 0) : 0,
      estimated: Boolean(out.estimated), warn80: gate.warn80, metered,
      ...(out.sandboxId ? { sandboxId: out.sandboxId } : {}) };
  }
  async function meter(job, env, usageDoc, gate, out) {
    if (job.meteredAt) return; // idempotent: one job meters once
    const patch = meteringPatch(usageDoc, {
      tokensUsed: out.tokensUsed ?? 0,
      cloudSecondsUsed: out.cloudSecondsUsed ?? 0,
      estimated: out.estimated, trialing: gate.trialing,
    }, now());
    await store.patchDoc(env, `users/${job.uid}/billing/usage`, patch);
    await store.patchDoc(env, job.path ?? `users/${job.uid}/jobs/${job.id}`,
      { meteredAt: now() }).catch(() => {});
  }

  // Chat lane: model only. Cloud PC stays asleep — nothing here can wake it.
  const chat = (job, { env }) => run("chat", job, env, async ({ cred }) => {
    const r = await callModel(cred, job, { fetchFn });
    return { result: r.text, tokensUsed: r.tokensUsed, estimated: r.estimated };
  });

  // Tool lane: Composio only, cloud PC asleep. The user's model picks ONE
  // tool from the user's connected apps; read tools run, write tools need
  // the user's approval on the job (job.approvedTool) — same rule as the app.
  const tool = (job, { env }) => run("tool", job, env, async ({ cred }) => {
    if (!env.COMPOSIO_API_KEY?.trim()) throw calm(MESSAGES.composioNotSetUp);
    let tokensUsed = 0, estimated = false;
    const add = (r) => { tokensUsed += r.tokensUsed; estimated ||= r.estimated; };

    // Direct tool job (routine/api): { tool: { toolkit, slug, arguments } }
    let pick = null;
    if (job.tool?.slug && job.tool?.toolkit) {
      pick = { toolkit: String(job.tool.toolkit).toLowerCase(), tool: String(job.tool.slug),
        arguments: job.tool.arguments ?? {}, tags: [] };
    } else {
      const accounts = await connectedAccounts(env, fetchFn, job.uid);
      if (!accounts.length)
        throw calm("No app is connected yet. Connect Gmail, Calendar or another app in Settings → Connectors, then send this again.");
      const catalog = [];
      for (const acc of accounts.slice(0, 6)) catalog.push(...await toolsOf(env, fetchFn, acc.toolkit));
      if (!catalog.length)
        throw calm("Your connected apps have no tools available right now. Please send this again in a moment.");
      const menu = catalog.map((t) =>
        `${t.toolkit} ${t.slug} (${t.params.join(", ")}) — ${t.description}`).join("\n").slice(0, 24_000);
      const plan = await callModel(cred, job, { fetchFn,
        extraSystem: "Pick exactly ONE tool for the user's request from this list. Reply with ONLY JSON: {\"toolkit\":\"...\",\"tool\":\"...\",\"arguments\":{...}}. No other text.\n" + menu });
      add(plan);
      try { pick = JSON.parse(plan.text.replace(/^```(?:json)?|```$/g, "").trim()); } catch { /* below */ }
      const found = catalog.find((t) => t.slug === pick?.tool && t.toolkit === pick?.toolkit);
      if (!found)
        throw calm("I could not match that to a connected app tool. Connect the app in Settings → Connectors, or say it another way.", { tokensUsed, estimated });
      pick = { toolkit: found.toolkit, tool: found.slug, arguments: pick.arguments ?? {}, tags: found.tags };
    }

    if (toolRisk(pick.tool, pick.toolkit, pick.tags) === "write" && job.approvedTool !== pick.tool) {
      throw calm(`This needs your OK first because it changes something in ${pick.toolkit}. Approve it in the app, then send this again. Nothing was changed.`,
        { tokensUsed, estimated });
    }
    const accounts = await connectedAccounts(env, fetchFn, job.uid);
    const acc = accounts.find((a) => a.toolkit === pick.toolkit);
    if (!acc)
      throw calm(`${pick.toolkit} is not connected. Connect it in Settings → Connectors, then send this again.`,
        { tokensUsed, estimated });
    const data = await composioExecute(env, fetchFn, job.uid,
      { toolkit: pick.toolkit, tool: pick.tool, args: pick.arguments, connectedAccountId: acc.id });
    const summary = await callModel(cred, job, { fetchFn,
      promptOverride: `User asked: ${String(job.prompt).slice(0, 2000)}\n\nThe ${pick.toolkit} tool ${pick.tool} returned:\n${JSON.stringify(data).slice(0, 12_000)}\n\nAnswer the user from this result only. If it is empty, say so plainly. Never invent items that are not in the result.` });
    add(summary);
    return { result: summary.text, tokensUsed, estimated };
  });

  // Browser lane: wake the E2B cloud PC. Until the in-PC agent loop is
  // wired (deps.browserLoop), this starts the PC, pauses it again so no
  // cloud hours burn, meters the seconds really used, and fails honestly —
  // never a fake "done".
  const browser = (job, { env }) => run("browser", job, env, async ({ gate, cred }) => {
    if (!env.E2B_API_KEY?.trim()) throw calm(MESSAGES.e2bNotSetUp);
    const startedAt = now();
    const { sandboxId } = await startCloudPc(env, fetchFn, {
      plan: gate.plan, uid: job.uid, job, cred,
      timeoutSec: Math.min(3600, gate.cloudSecondsLeft || 3600),
    });
    if (deps.browserLoop) {
      try {
        const out = await deps.browserLoop({ sandboxId, job, cred, env, fetchFn });
        const cloudSecondsUsed = Math.max(1, Math.ceil((now() - startedAt) / 1000));
        if (!String(out?.result ?? "").trim())
          throw calm(MESSAGES.emptyReply, { cloudSecondsUsed, sandboxId });
        return { result: String(out.result), tokensUsed: out.tokensUsed ?? 0,
          estimated: out.estimated, cloudSecondsUsed, sandboxId };
      } catch (e) {
        if (e?.calm && !e.cloudSecondsUsed)
          e.cloudSecondsUsed = Math.max(1, Math.ceil((now() - startedAt) / 1000));
        throw e;
      }
    }
    await pauseCloudPc(env, fetchFn, sandboxId);
    throw calm(MESSAGES.browserLoopPending, {
      cloudSecondsUsed: Math.max(1, Math.ceil((now() - startedAt) / 1000)), sandboxId });
  });

  return { chat, tool, browser };
}

export const executors = createExecutors();
