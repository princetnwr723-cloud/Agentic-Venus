// Signature verification for the bridge Worker. WebCrypto only — the same
// code runs in Cloudflare Workers and in node --test (Node 24 has WebCrypto).
// No secret ever lives in code: every key arrives via env (wrangler secret).
//
// CPU note (Workers Free = 10 ms CPU/request): HMAC verifies are sub-ms.
// Firebase ID-token verify is one RS256 verify against a CACHED JWKS key —
// also fast once warm. The expensive part of a request is network waits,
// which do not count as CPU. Keep it that way: verify + one Firestore write
// + start the sandbox in ctx.waitUntil. Nothing else belongs in the bridge.

const enc = new TextEncoder();

export const b64urlToBytes = (s) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const bytesToB64url = (bytes) => {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const timingSafeEqualStr = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

async function hmacSha256(keyBytes, text) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

// ---------------- Firebase ID token (RS256 via Google JWKS) ----------------

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwksCache = { keys: null, fetchedAt: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;

async function jwks(fetchFn) {
  if (jwksCache.keys && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetchFn(JWKS_URL);
  if (!res.ok) throw new Error("jwks fetch failed");
  const body = await res.json();
  jwksCache = { keys: body.keys ?? [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

/** Test hook: forget the cached JWKS. */
export const _resetJwksCache = () => { jwksCache = { keys: null, fetchedAt: 0 }; };

/**
 * Verify a Firebase Auth ID token the real way: RS256 signature against
 * Google's securetoken JWKS, iss/aud pinned to the project, exp/iat checked.
 * Returns { uid, email } or null. Never trust an unverified payload.
 */
export async function verifyFirebaseIdToken(token, projectId, fetchFn = fetch, now = Date.now()) {
  try {
    if (!token || !projectId) return null;
    const [h, p, sig] = String(token).split(".");
    if (!h || !p || !sig) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    if (header.alg !== "RS256" || !header.kid) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (payload.aud !== projectId) return null;
    if (!payload.sub || typeof payload.sub !== "string") return null;
    const nowSec = Math.floor(now / 1000);
    if (!(payload.exp > nowSec) || !(payload.iat <= nowSec + 300)) return null;
    const keys = await jwks(fetchFn);
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
    );
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5", key, b64urlToBytes(sig), enc.encode(`${h}.${p}`),
    );
    return ok ? { uid: payload.sub, email: payload.email ?? null } : null;
  } catch {
    return null;
  }
}

// ---------------- Whop webhook (Standard Webhooks shape) ----------------
// Mirrors lib/whop-core.ts exactly (checked against Whop docs 21 Dec 2026):
// headers webhook-id / webhook-timestamp / webhook-signature "v1,<base64>",
// signed string "{id}.{timestamp}.{raw body}", HMAC-SHA256 keyed with the
// UTF-8 bytes of the WHOLE "ws_..." secret. 5-minute replay window.

export async function verifyWhopSignature(rawBody, headers, secret, now = Date.now()) {
  if (!secret || secret.length < 8 || !headers.id || !headers.signature) return false;
  if (!/^\d+$/.test(headers.timestamp ?? "")) return false;
  if (Math.abs(now / 1000 - Number(headers.timestamp)) > 300) return false;
  const digest = await hmacSha256(enc.encode(secret), `${headers.id}.${headers.timestamp}.${rawBody}`);
  let bin = "";
  for (const b of digest) bin += String.fromCharCode(b);
  const want = btoa(bin);
  return headers.signature.split(/\s+/).filter(Boolean)
    .map((x) => (x.startsWith("v1,") ? x.slice(3) : x))
    .some((given) => timingSafeEqualStr(given, want));
}

// ---------------- Resend inbound webhook (Svix shape) ----------------
// Mirrors lib/resend-signature.ts: secret "whsec_<base64>", headers
// svix-id / svix-timestamp / svix-signature "v1,<base64>", same signed string.

export async function verifyResendSignature(rawBody, headers, secret, now = Date.now()) {
  try {
    if (!secret || !headers.id || !headers.signature) return false;
    const ts = Number(headers.timestamp);
    if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
    const keyBin = atob(secret.replace(/^whsec_/, ""));
    const keyBytes = Uint8Array.from(keyBin, (c) => c.charCodeAt(0));
    const digest = await hmacSha256(keyBytes, `${headers.id}.${headers.timestamp}.${rawBody}`);
    let bin = "";
    for (const b of digest) bin += String.fromCharCode(b);
    const want = btoa(bin);
    return headers.signature.split(/\s+/).filter(Boolean)
      .map((x) => (x.startsWith("v1,") ? x.slice(3) : x))
      .some((given) => timingSafeEqualStr(given, want));
  } catch {
    return false;
  }
}

// ---------------- shared-secret bearer (cron / internal calls) ----------------

export const bearerMatches = (authHeader, secret) => {
  if (!secret || !authHeader?.startsWith("Bearer ")) return false;
  return timingSafeEqualStr(authHeader.slice(7), secret);
};
