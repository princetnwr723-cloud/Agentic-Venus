// E2B sandbox lifecycle via the REST API (api.e2b.app) — the bridge only
// STARTS/RESUMES/PAUSES the user's cloud computer; all agent work happens
// inside the sandbox (services/e2b-agent). Key from env only: E2B_API_KEY.
//
// Endpoints (E2B API reference, checked 24 Dec 2026):
//   POST /sandboxes                    create (templateID, timeout, envs, metadata, autoPause)
//   POST /sandboxes/{id}/connect       resume if paused, extend timeout
//   POST /sandboxes/{id}/pause         pause (state kept, $0 while paused)
//   DELETE /sandboxes/{id}             kill
// Header: X-API-Key. Newer /v2 paths exist; the unversioned paths above are
// what the current SDKs use and are kept here — re-check at deploy time.

const API = "https://api.e2b.app";

async function e2bFetch(env, path, init = {}, fetchFn = fetch) {
  const res = await fetchFn(`${API}${path}`, {
    ...init,
    headers: {
      "x-api-key": env.E2B_API_KEY,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  return res;
}

/**
 * Create the user's sandbox from the plan template, with the agent's scoped
 * env injected. `envs` must contain ONLY what the agent needs (its job
 * coordinates + a scoped token) — never the platform E2B key, never the
 * Firebase service account. See services/e2b-agent/README.md for the token
 * design and its honest limits.
 */
export async function createSandbox(env, { templateId, timeoutSec = 3600, envs = {}, metadata = {} }, fetchFn = fetch) {
  const res = await e2bFetch(env, "/sandboxes", {
    method: "POST",
    body: JSON.stringify({
      templateID: templateId,
      timeout: timeoutSec,
      autoPause: true,        // timeout -> pause (state kept), never silently killed mid-task
      envs,
      metadata,
    }),
  }, fetchFn);
  if (!res.ok) throw new Error(`e2b create failed (${res.status})`);
  const body = await res.json();
  return { sandboxId: body.sandboxID ?? body.sandboxId ?? body.id, raw: body };
}

/** Resume a paused sandbox (or extend a running one's timeout). */
export async function connectSandbox(env, sandboxId, timeoutSec = 3600, fetchFn = fetch) {
  const res = await e2bFetch(env, `/sandboxes/${encodeURIComponent(sandboxId)}/connect`, {
    method: "POST",
    body: JSON.stringify({ timeout: timeoutSec }),
  }, fetchFn);
  if (res.status === 404) return null; // gone — caller creates a fresh one
  if (!res.ok) throw new Error(`e2b connect failed (${res.status})`);
  const body = await res.json().catch(() => ({}));
  return { sandboxId: body.sandboxID ?? sandboxId, raw: body };
}

export async function pauseSandbox(env, sandboxId, fetchFn = fetch) {
  const res = await e2bFetch(env, `/sandboxes/${encodeURIComponent(sandboxId)}/pause`, { method: "POST" }, fetchFn);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`e2b pause failed (${res.status})`);
  return true;
}

/** Template per plan, same env names the Next.js server already uses. */
export function templateForPlan(env, plan) {
  return env[`E2B_TEMPLATE_${String(plan).toUpperCase()}`] || env.E2B_TEMPLATE || "";
}

/** Kill a sandbox (used when the owner asks for a fresh computer, e.g. after rotating a model key). */
export async function deleteSandbox(env, sandboxId, fetchFn = fetch) {
  const res = await e2bFetch(env, `/sandboxes/${encodeURIComponent(sandboxId)}`, { method: "DELETE" }, fetchFn);
  return res.ok || res.status === 404;
}
