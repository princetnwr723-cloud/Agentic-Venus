// Firestore REST via service account — agent machine only, NO BRIDGE.
// Credentials come from the owner tijori (memory only): FIREBASE_PROJECT_ID,
// FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY. Values never logged.
import { createSign } from "node:crypto";

const b64url = (x) => Buffer.from(x).toString("base64url");
let cached = null;

export async function accessToken(env, now = Math.floor(Date.now() / 1000)) {
  if (cached && cached.exp > now + 60) return cached.token;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: env.FIREBASE_CLIENT_EMAIL, sub: env.FIREBASE_CLIENT_EMAIL,
    aud: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/datastore",
    iat: now, exp: now + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${signer.sign(env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"), "base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  if (!res.ok) throw new Error("Firebase auth failed on agent machine");
  const { access_token } = await res.json();
  cached = { token: access_token, exp: now + 3600 };
  return access_token;
}

const base = (env) =>
  `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;

export function toFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) fields[k] = { nullValue: null };
    else if (typeof v === "boolean") fields[k] = { booleanValue: v };
    else if (typeof v === "number") fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else if (typeof v === "object") fields[k] = { mapValue: { fields: toFields(v) } };
    else fields[k] = { stringValue: String(v) };
  }
  return fields;
}
export function fromFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if ("stringValue" in v) out[k] = v.stringValue;
    else if ("booleanValue" in v) out[k] = v.booleanValue;
    else if ("integerValue" in v) out[k] = Number(v.integerValue);
    else if ("doubleValue" in v) out[k] = v.doubleValue;
    else if ("nullValue" in v) out[k] = null;
    else if ("mapValue" in v) out[k] = fromFields(v.mapValue.fields);
    else if ("timestampValue" in v) out[k] = v.timestampValue;
  }
  return out;
}

async function req(env, path, init = {}) {
  const res = await fetch(`${base(env)}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(env)}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore ${res.status} on agent machine`);
  return res.json();
}

export async function getDoc(env, path) {
  const d = await req(env, `/${path}`);
  return d ? { id: d.name.split("/").pop(), ...fromFields(d.fields) } : null;
}
export async function deleteDoc(env, path) {
  return req(env, `/${path}`, { method: "DELETE" });
}
export async function patchDoc(env, path, obj) {
  const mask = Object.keys(obj).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  return req(env, `/${path}?${mask}`, { method: "PATCH", body: JSON.stringify({ fields: toFields(obj) }) });
}
/** Queued jobs across all users (collection group), oldest first. */
export async function listQueuedJobs(env, limit = 20) {
  const body = { structuredQuery: {
    from: [{ collectionId: "jobs", allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: "state" }, op: "EQUAL", value: { stringValue: "queued" } } },
    orderBy: [{ field: { fieldPath: "createdAt" }, direction: "ASCENDING" }],
    limit,
  } };
  const rows = await req(env, `:runQuery`, { method: "POST", body: JSON.stringify(body) });
  return (rows ?? []).filter((r) => r.document).map((r) => ({
    id: r.document.name.split("/").pop(),
    path: r.document.name.split("/documents/")[1],
    ...fromFields(r.document.fields),
  }));
}
/** Plan write: machine-only (rules deny app writes to billing/plan). */
export async function writePlan(env, uid, decision) {
  return patchDoc(env, `users/${uid}/billing/plan`, {
    plan: decision.plan, state: decision.state, updatedAt: Date.now(), source: "whop-webhook-machine",
  });
}
