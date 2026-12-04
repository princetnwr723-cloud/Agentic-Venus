// Server-only. "Sign in with ChatGPT" (plan usage), following OpenAI's published reference:
//   https://developers.openai.com/siwc/token-sharing-open-source
//
// What it does: the user signs in with their ChatGPT account and allows AgenticVenus to send Responses API requests that are
// billed to THEIR ChatGPT plan. Tokens are stored encrypted in the vault (never in the browser) and refreshed on the server.
//
// IMPORTANT (read before turning it on):
//  * OpenAI offers this for open-source / locally hosted apps. A paid or remotely hosted app needs OpenAI's approval first
//    (interest form: https://openai.com/form/sign-in-with-chatgpt-interest/). That is why it is OFF unless
//    CHATGPT_SIGNIN_ENABLED=1 is set on the server.
//  * OpenAI only accepts a loopback redirect (http://127.0.0.1:<port>/auth/callback). A website cannot receive that redirect,
//    so the browser flow ends on a page that "cannot be reached"; the user copies that address and pastes it back into
//    AgenticVenus (completeSignIn). The desktop app can later catch the redirect itself and call completeSignIn for the user.
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify as rsaVerify } from "crypto";
import { getAdminDb } from "@/lib/firebase-admin";
import { audit } from "@/lib/audit";
import { vaultDelete, vaultGet, vaultPut } from "@/lib/vault";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE_URL = `${ISSUER}/api/accounts/authorize`;
const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
const RESOURCE = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
const APP_NAME = "AgenticVenus";
const NEW_CLIENT = "dynamic_agent_client";
const PENDING_TTL_MS = 15 * 60_000;
const REFRESH_SKEW_MS = 120_000;

export const CHATGPT_SECRET = "provider.chatgpt";
export const chatgptEnabled = () => process.env.CHATGPT_SIGNIN_ENABLED === "1";
export const CHATGPT_NOT_ENABLED = "Sign in with ChatGPT is not enabled on this server (set CHATGPT_SIGNIN_ENABLED=1).";

type Cfg = { hostId?: string; clientId?: string; sub?: string; email?: string; connectedAt?: number };
type Pending = { state: string; nonce: string; verifier: string; clientId: string; hostId: string; at: number };
type Tokens = { clientId: string; access: string; refresh: string; idToken?: string; exp: number; sub: string; email?: string };

const userRef = (uid: string) => getAdminDb().collection("users").doc(uid);
const cfgRef = (uid: string) => userRef(uid).collection("chatgpt").doc("config");
const pendingRef = (uid: string) => userRef(uid).collection("chatgpt").doc("pending");
const b64url = (b: Buffer) => b.toString("base64url");
const sameStr = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const enc = (s: string) => encodeURIComponent(s);

async function readCfg(uid: string): Promise<Cfg> {
  return ((await cfgRef(uid).get()).data() as Cfg | undefined) ?? {};
}

// ---------------------------------------------------------------- status
export async function chatgptStatus(uid: string) {
  const cfg = await readCfg(uid);
  let connected = false;
  try { connected = Boolean(await vaultGet(uid, CHATGPT_SECRET)); } catch { connected = false; }
  return { enabled: chatgptEnabled(), connected, email: connected ? cfg.email ?? null : null, redirectUri: REDIRECT_URI };
}

// ---------------------------------------------------------------- step 1: build the sign-in address
export async function startSignIn(uid: string): Promise<{ url: string; newRegistration: boolean }> {
  if (!chatgptEnabled()) throw new Error(CHATGPT_NOT_ENABLED);
  const cfg = await readCfg(uid);
  const hostId = cfg.hostId || `urn:uuid:${randomUUID()}`; // chosen once, kept for good, before the first sign-in
  const newRegistration = !cfg.clientId;
  const clientId = cfg.clientId || NEW_CLIENT;
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));

  if (!cfg.hostId) await cfgRef(uid).set({ hostId }, { merge: true });
  await pendingRef(uid).set({ state, nonce, verifier, clientId, hostId, at: Date.now() } satisfies Pending);

  const q: Array<[string, string]> = [["client_id", clientId]];
  if (newRegistration) q.push(["agent_name_hint", APP_NAME], ["ext_agent_host_id", hostId]);
  else if (cfg.email) q.push(["login_hint", cfg.email]);
  q.push(
    ["response_type", "code"], ["redirect_uri", REDIRECT_URI], ["scope", SCOPE], ["resource", RESOURCE],
    ["state", state], ["nonce", nonce], ["code_challenge", challenge], ["code_challenge_method", "S256"],
  );
  return { url: `${AUTHORIZE_URL}?${q.map(([k, v]) => `${k}=${enc(v)}`).join("&")}`, newRegistration };
}

// ---------------------------------------------------------------- ID token checks
function decodeJwt(jwt: string): { header: Record<string, any>; payload: Record<string, any>; signed: string; sig: Buffer } {
  const p = jwt.split(".");
  if (p.length !== 3) throw new Error("ChatGPT sent an unreadable ID token.");
  const json = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  return { header: json(p[0]), payload: json(p[1]), signed: `${p[0]}.${p[1]}`, sig: Buffer.from(p[2], "base64url") };
}

async function getJson(url: string) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Could not reach ${new URL(url).host} (${res.status}).`);
  return res.json();
}

async function verifyIdToken(idToken: string, clientId: string, nonce: string) {
  const { header, payload, signed, sig } = decodeJwt(idToken);
  if (header.alg !== "RS256") throw new Error("ChatGPT ID token uses an unsupported signature type.");
  const disco = await getJson(`${ISSUER}/.well-known/openid-configuration`);
  const jwksUri = typeof disco?.jwks_uri === "string" && disco.jwks_uri.startsWith(`${ISSUER}/`) ? disco.jwks_uri : `${ISSUER}/.well-known/jwks.json`;
  const jwks = await getJson(jwksUri);
  const jwk = (Array.isArray(jwks?.keys) ? jwks.keys : []).find((k: any) => k.kid === header.kid && (!k.kty || k.kty === "RSA"));
  if (!jwk) throw new Error("ChatGPT ID token was signed with an unknown key.");
  const ok = rsaVerify("RSA-SHA256", Buffer.from(signed), createPublicKey({ key: jwk, format: "jwk" }), sig);
  if (!ok) throw new Error("ChatGPT ID token signature is not valid.");
  if (payload.iss !== ISSUER) throw new Error("ChatGPT ID token has the wrong issuer.");
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(clientId)) throw new Error("ChatGPT ID token is for a different app.");
  if (!Number.isFinite(payload.exp) || payload.exp * 1000 < Date.now() - 60_000) throw new Error("ChatGPT ID token has expired.");
  if (typeof payload.nonce !== "string" || !sameStr(payload.nonce, nonce)) throw new Error("ChatGPT ID token nonce does not match.");
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("ChatGPT ID token has no account id.");
  return { sub: payload.sub as string, email: typeof payload.email === "string" ? (payload.email as string) : undefined };
}

async function tokenRequest(form: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
    cache: "no-store",
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(data?.error ?? "");
    const err = new Error(data?.error_description || code || `ChatGPT sign-in failed (${res.status}).`) as Error & { code?: string };
    err.code = code;
    throw err;
  }
  return data as { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string };
}

// ---------------------------------------------------------------- step 2: the user pastes the address the browser ended on
export async function completeSignIn(uid: string, pasted: string): Promise<{ email: string | null }> {
  if (!chatgptEnabled()) throw new Error(CHATGPT_NOT_ENABLED);
  const text = String(pasted || "").trim();
  if (!text || text.length > 4000) throw new Error("Paste the full address from the page that did not load.");

  const query = (text.includes("?") ? text.slice(text.indexOf("?") + 1) : text).split("#")[0];
  const raw = new Map<string, string>();
  for (const part of query.split("&")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    let v = part.slice(i + 1);
    try { v = decodeURIComponent(v); } catch { /* keep as typed */ }
    raw.set(part.slice(0, i), v);
  }
  const params = { get: (k: string) => raw.get(k) ?? null };
  if (params.get("error")) throw new Error(`ChatGPT said: ${params.get("error_description") || params.get("error")}`);
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) throw new Error("That address has no sign-in code. Copy the whole address from the address bar after you approve.");

  const snap = await pendingRef(uid).get();
  const pending = snap.data() as Pending | undefined;
  if (!pending) throw new Error("No sign-in is waiting. A sign-in code works only once, so if an earlier try failed (or you pressed Finish twice) press “Sign in with ChatGPT” again and use the new page.");
  if (Date.now() - pending.at > PENDING_TTL_MS) { await pendingRef(uid).delete().catch(() => {}); throw new Error("That sign-in took too long. Please start again."); }
  if (!sameStr(state, pending.state)) throw new Error("This address belongs to a different sign-in attempt. Please start again.");

  // a new registration returns the issued client id on the callback; it must be saved and used from now on
  let clientId = pending.clientId;
  if (clientId === NEW_CLIENT) {
    const issued = params.get("client_id");
    if (!issued || issued === NEW_CLIENT) throw new Error("ChatGPT did not finish registering AgenticVenus. Please try again.");
    clientId = issued;
  }

  let tok;
  try {
    tok = await tokenRequest({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: pending.verifier, redirect_uri: REDIRECT_URI, resource: RESOURCE });
  } catch (e) {
    await pendingRef(uid).delete().catch(() => {}); // the code is single use: start over
    const secs = Math.round((Date.now() - pending.at) / 1000);
    const why = e instanceof Error ? e.message : "unknown error";
    console.error("[chatgpt] code exchange failed", { code: (e as { code?: string }).code, why, secs, newRegistration: pending.clientId === NEW_CLIENT, clientIdPrefix: clientId.slice(0, 8) });
    if ((e as { code?: string }).code === "invalid_grant") throw new Error(`ChatGPT refused the sign-in code (invalid_grant: ${why}). It was ${secs}s after you pressed Sign in. [diag: callback had ${Array.from(raw.keys()).join(",")}; code ${code.length} chars; client ${clientId.slice(0, 8)}…; ${pending.clientId === NEW_CLIENT ? "new registration" : "returning"}]`);
    throw new Error(`ChatGPT refused the sign-in code: ${why}`);
  }
  await pendingRef(uid).delete().catch(() => {});

  const granted = String(tok.scope ?? "").split(/[\s,]+/);
  if (!granted.includes(PLAN_SCOPE)) throw new Error(`ChatGPT did not allow plan usage for this account (granted: ${granted.filter(Boolean).join(" ") || "nothing"}). Approve every permission on the consent page. Some plans may not be eligible.`);
  const missing = ["access_token", "refresh_token", "id_token"].filter((k) => !(tok as Record<string, unknown>)[k]);
  if (missing.length) throw new Error(`ChatGPT did not return: ${missing.join(", ")}. Please start again.`);

  let who: { sub: string; email?: string };
  try { who = await verifyIdToken(tok.id_token!, clientId, pending.nonce); }
  catch (e) { throw new Error(`Could not verify the ChatGPT account: ${e instanceof Error ? e.message : "unknown error"}`); }
  const cfg = await readCfg(uid);
  if (cfg.sub && cfg.sub !== who.sub) throw new Error("This is a different ChatGPT account from the one connected before. Disconnect first, then sign in again.");

  const tokens: Tokens = {
    clientId, access: tok.access_token!, refresh: tok.refresh_token!, idToken: tok.id_token,
    exp: Date.now() + Math.max(60, Number(tok.expires_in) || 3600) * 1000, sub: who.sub, email: who.email,
  };
  const ph = await vaultPut(uid, CHATGPT_SECRET, JSON.stringify(tokens), false);
  await userRef(uid).set({ apiKeys: { chatgpt: ph } }, { merge: true });
  await cfgRef(uid).set({ clientId, sub: who.sub, email: who.email ?? null, hostId: pending.hostId, connectedAt: Date.now() }, { merge: true });
  await audit(uid, { kind: "chatgpt_connected", text: "Signed in with ChatGPT" });
  return { email: who.email ?? null };
}

// ---------------------------------------------------------------- tokens for requests (refreshed when close to expiry)
const inflight = new Map<string, Promise<string>>();

async function readTokens(uid: string): Promise<Tokens> {
  const raw = await vaultGet(uid, CHATGPT_SECRET);
  if (!raw) throw new Error("ChatGPT is not connected. Use “Sign in with ChatGPT” in Settings.");
  try { return JSON.parse(raw) as Tokens; }
  catch { throw new Error("The saved ChatGPT sign-in is damaged. Please sign in with ChatGPT again."); }
}

async function refreshNow(uid: string): Promise<string> {
  const t = await readTokens(uid); // re-read: another request may already have refreshed (refresh tokens rotate, only the latest one works)
  if (t.exp - Date.now() > REFRESH_SKEW_MS) return t.access;
  let r;
  try {
    r = await tokenRequest({ grant_type: "refresh_token", client_id: t.clientId, refresh_token: t.refresh, resource: RESOURCE });
  } catch (e) {
    if ((e as { code?: string }).code === "invalid_grant") throw new Error("Your ChatGPT sign-in has expired. Please sign in with ChatGPT again in Settings.");
    throw e;
  }
  if (!r.access_token) throw new Error("ChatGPT did not return a new access token.");
  const next: Tokens = {
    ...t, access: r.access_token, refresh: r.refresh_token || t.refresh, idToken: r.id_token || t.idToken,
    exp: Date.now() + Math.max(60, Number(r.expires_in) || 3600) * 1000,
  };
  await vaultPut(uid, CHATGPT_SECRET, JSON.stringify(next), false);
  return next.access;
}

/** A valid access token for this user's ChatGPT plan. Used by the vault when a "vault:provider.chatgpt" reference is opened. */
export async function chatgptAccessToken(uid: string): Promise<string> {
  const t = await readTokens(uid);
  if (t.exp - Date.now() > REFRESH_SKEW_MS) return t.access;
  let p = inflight.get(uid);
  if (!p) { p = refreshNow(uid).finally(() => inflight.delete(uid)); inflight.set(uid, p); }
  return p;
}

// ---------------------------------------------------------------- sign out
export async function disconnectChatgpt(uid: string) {
  await vaultDelete(uid, CHATGPT_SECRET);
  const { FieldValue } = await import("firebase-admin/firestore");
  await userRef(uid).update({ "apiKeys.chatgpt": FieldValue.delete() }).catch(() => {});
  // keep the host id (it must stay the same for this deployment); forget the account so another one can be connected
  await cfgRef(uid).set({ clientId: FieldValue.delete(), sub: FieldValue.delete(), email: FieldValue.delete(), connectedAt: FieldValue.delete() }, { merge: true }).catch(() => {});
  await pendingRef(uid).delete().catch(() => {});
  await audit(uid, { kind: "chatgpt_disconnected", text: "ChatGPT sign-in removed" });
}
