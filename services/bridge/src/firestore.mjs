// Firestore REST client for the bridge Worker (no Admin SDK — Workers can't
// run it). Auth: a Google service account. The bridge signs a short JWT
// (RS256, WebCrypto) and exchanges it for an OAuth access token, cached in
// module scope until it expires, so a warm Worker pays the signing cost
// roughly once an hour, not per request (10 ms CPU budget on Workers Free).
//
// Secrets (env only, never code): FIREBASE_PROJECT_ID,
// FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (PEM, \n-escaped is fine).
// This is the SAME service account the Next.js server uses today
// (lib/firebase-admin.ts) — Prince copies the three values into Worker
// secrets; they never pass through chat or git. See
// docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md.
//
// Writes made with this token bypass Firestore security rules (like the
// Admin SDK), which is exactly why only the bridge/agent hold it and the
// browser never sees it.

import { bytesToB64url } from "./verify.mjs";

const enc = new TextEncoder();
let tokenCache = { token: null, expiresAt: 0 };

const pemToPkcs8 = (pem) => {
  const b64 = pem.replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export async function googleAccessToken(env, fetchFn = fetch, now = Date.now()) {
  if (tokenCache.token && tokenCache.expiresAt > now + 60_000) return tokenCache.token;
  const iat = Math.floor(now / 1000);
  const header = bytesToB64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = bytesToB64url(enc.encode(JSON.stringify({
    iss: env.FIREBASE_CLIENT_EMAIL,
    sub: env.FIREBASE_CLIENT_EMAIL,
    aud: "https://oauth2.googleapis.com/token",
    iat, exp: iat + 3600,
    scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/identitytoolkit",
  })));
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToPkcs8(env.FIREBASE_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", key, enc.encode(`${header}.${claims}`),
  ));
  const assertion = `${header}.${claims}.${bytesToB64url(sig)}`;
  const res = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`google token exchange failed (${res.status})`);
  const body = await res.json();
  tokenCache = { token: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000 };
  return tokenCache.token;
}

/** Test hook. */
export const _resetTokenCache = () => { tokenCache = { token: null, expiresAt: 0 }; };

// ---- Firestore value codec (the subset our documents use) ----

export function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === "object") {
    return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFsValue(x)])) } };
  }
  return { stringValue: String(v) };
}

export function fromFsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return Date.parse(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(fromFsValue);
  if ("mapValue" in v) return fromFsFields(v.mapValue.fields ?? {});
  return null;
}

export const fromFsFields = (fields) =>
  Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [k, fromFsValue(v)]));

export const toFsFields = (obj) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toFsValue(v)]));

// ---- document operations ----

const docUrl = (env, path) =>
  `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;

async function fsFetch(env, fetchFn, url, init = {}) {
  const token = await googleAccessToken(env, fetchFn);
  return fetchFn(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

/** Read one document. Returns plain object or null when missing. */
export async function fsGet(env, path, fetchFn = fetch) {
  const res = await fsFetch(env, fetchFn, docUrl(env, path));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`firestore get ${path} failed (${res.status})`);
  const body = await res.json();
  return fromFsFields(body.fields ?? {});
}

/**
 * Create a document only if it does not exist (idempotency). Firestore REST:
 * POST to the collection with ?documentId= fails with 409 ALREADY_EXISTS.
 * Returns true when created, false when it already existed.
 */
export async function fsCreate(env, collectionPath, docId, data, fetchFn = fetch) {
  const res = await fsFetch(env, fetchFn,
    `${docUrl(env, collectionPath)}?documentId=${encodeURIComponent(docId)}`,
    { method: "POST", body: JSON.stringify({ fields: toFsFields(data) }) });
  if (res.status === 409) return false;
  if (!res.ok) throw new Error(`firestore create ${collectionPath}/${docId} failed (${res.status})`);
  return true;
}

/**
 * Patch only the named fields (updateMask) — never clobbers usage counters
 * or other fields another writer owns. Creates the document if missing.
 */
export async function fsPatch(env, path, data, fetchFn = fetch) {
  const mask = Object.keys(data).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fsFetch(env, fetchFn, `${docUrl(env, path)}?${mask}`,
    { method: "PATCH", body: JSON.stringify({ fields: toFsFields(data) }) });
  if (!res.ok) throw new Error(`firestore patch ${path} failed (${res.status})`);
  return fromFsFields((await res.json()).fields ?? {});
}

/**
 * Structured query on one collection: field == value, optional limit.
 * Used for: active-job count, due routines, device tokens. Keep result sets
 * small (limit) — this runs inside the Worker's CPU budget.
 */
export async function fsQueryEq(env, collectionPath, field, value, limit = 50, fetchFn = fetch) {
  const parent = collectionPath.split("/").slice(0, -1).join("/");
  const collectionId = collectionPath.split("/").at(-1);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents${parent ? `/${parent}` : ""}:runQuery`;
  const res = await fsFetch(env, fetchFn, url, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: toFsValue(value) } },
        limit,
      },
    }),
  });
  if (!res.ok) throw new Error(`firestore query ${collectionPath} failed (${res.status})`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => ({
    id: r.document.name.split("/").at(-1),
    ...fromFsFields(r.document.fields ?? {}),
  }));
}

/**
 * Collection-group query (all users' routines): field <= value, oldest first.
 * Requires the single-field index Firestore creates automatically for
 * collection-group queries only after it is enabled in the console — the
 * setup doc calls this out; until then cron dispatch returns a clear error
 * instead of silently doing nothing.
 */
export async function fsQueryGroupLte(env, collectionId, field, value, limit = 40, fetchFn = fetch) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
  const res = await fsFetch(env, fetchFn, url, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId, allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "LESS_THAN_OR_EQUAL", value: toFsValue(value) } },
        orderBy: [{ field: { fieldPath: field }, direction: "ASCENDING" }],
        limit,
      },
    }),
  });
  if (!res.ok) throw new Error(`firestore group query ${collectionId} failed (${res.status})`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => ({
    id: r.document.name.split("/").at(-1),
    // users/{uid}/routines/{id} -> uid is the segment after "users"
    uid: r.document.name.split("/documents/")[1]?.split("/")[1] ?? null,
    ...fromFsFields(r.document.fields ?? {}),
  }));
}

/** Collection-group query: field == value across all users (e.g. queued jobs). */
export async function fsQueryGroupEq(env, collectionId, field, value, limit = 40, fetchFn = fetch) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
  const res = await fsFetch(env, fetchFn, url, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId, allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: toFsValue(value) } },
        limit,
      },
    }),
  });
  if (!res.ok) throw new Error(`firestore group query ${collectionId} failed (${res.status})`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => ({
    id: r.document.name.split("/").at(-1),
    uid: r.document.name.split("/documents/")[1]?.split("/")[1] ?? null,
    ...fromFsFields(r.document.fields ?? {}),
  }));
}

/** List documents in one collection (small, capped). */
export async function fsList(env, collectionPath, limit = 20, fetchFn = fetch) {
  const res = await fsFetch(env, fetchFn, `${docUrl(env, collectionPath)}?pageSize=${limit}`);
  if (!res.ok) throw new Error(`firestore list ${collectionPath} failed (${res.status})`);
  const body = await res.json();
  return (body.documents ?? []).map((d) => ({
    id: d.name.split("/").at(-1),
    ...fromFsFields(d.fields ?? {}),
  }));
}

/**
 * Sign any RS256 JWT with the service account (used for the OAuth exchange
 * above and for Firebase custom tokens for the in-sandbox agent).
 */
export async function signServiceJwt(env, claims) {
  const header = bytesToB64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = bytesToB64url(enc.encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToPkcs8(env.FIREBASE_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", key, enc.encode(`${header}.${payload}`),
  ));
  return `${header}.${payload}.${bytesToB64url(sig)}`;
}

/**
 * Firebase custom token for the agent inside ONE user's sandbox. Claims pin
 * it to that user (agent_uid) — Firestore rules only let it touch that
 * user's jobs/chats, never billing/plan/vault. 1-hour expiry (Firebase max);
 * the agent refreshes through POST /agent/token with its per-sandbox secret.
 */
export async function mintAgentCustomToken(env, uid, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  return signServiceJwt(env, {
    iss: env.FIREBASE_CLIENT_EMAIL,
    sub: env.FIREBASE_CLIENT_EMAIL,
    aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
    iat, exp: iat + 3600,
    uid: `agent:${uid}`,
    claims: { agent_uid: uid },
  });
}

/** Read one document with its updateTime (for optimistic-concurrency patches). */
export async function fsGetDoc(env, path, fetchFn = fetch) {
  const res = await fsFetch(env, fetchFn, docUrl(env, path));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`firestore get ${path} failed (${res.status})`);
  const body = await res.json();
  return { data: fromFsFields(body.fields ?? {}), updateTime: body.updateTime ?? null };
}

/**
 * Patch only if the document still has `updateTime` (compare-and-swap).
 * Returns false on 412 (somebody else wrote first — caller retries).
 */
export async function fsPatchIf(env, path, data, updateTime, fetchFn = fetch) {
  const mask = Object.keys(data).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const pre = updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : "";
  const res = await fsFetch(env, fetchFn, `${docUrl(env, path)}?${mask}${pre}`,
    { method: "PATCH", body: JSON.stringify({ fields: toFsFields(data) }) });
  if (res.status === 412) return false;
  if (!res.ok) throw new Error(`firestore patch ${path} failed (${res.status})`);
  return true;
}

export async function fsDelete(env, path, fetchFn = fetch) {
  const res = await fsFetch(env, fetchFn, docUrl(env, path), { method: "DELETE" });
  return res.ok || res.status === 404;
}
