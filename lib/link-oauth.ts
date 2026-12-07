// Stripe Link Agent Wallet: the OAuth pieces that need no network and no database. PURE, tested with node --test.
// Source of truth: https://docs.stripe.com/agentic-commerce/agents/link-agent-wallet/oauth
//   - a hosted app needs a CONFIDENTIAL OAuth client (client_id + client_secret) that Stripe issues on request,
//   - the customer approves the connection on login.link.com, with PKCE (S256) and a random state,
//   - the access token lasts about 1 hour, the refresh token ROTATES on every refresh (save the new one at once).
import { createHash, randomBytes } from "node:crypto";

export const LINK_AUTH_URL = "https://login.link.com/auth";
export const LINK_TOKEN_URL = "https://login.link.com/auth/token";
export const LINK_REVOKE_URL = "https://login.link.com/auth/revoke";
/** Only what the agent uses: creating spend requests and reading the resulting payment credential. */
export const LINK_SCOPE = "payment_methods.agentic";

type Env = Record<string, string | undefined>;
export type LinkClient = { key: string; clientId: string; clientSecret: string; redirectUri: string };

/** null when the server owner has not finished the Stripe setup (see docs/agent-payments.md). */
export function linkClient(env: Env, appBase: string): LinkClient | null {
  const key = String(env.STRIPE_PUBLISHABLE_KEY ?? "").trim();
  const clientId = String(env.LINK_CLIENT_ID ?? "").trim();
  const clientSecret = String(env.LINK_CLIENT_SECRET ?? "").trim();
  const base = String(appBase ?? "").replace(/\/+$/, "");
  const redirectUri = String(env.LINK_REDIRECT_URI ?? "").trim() || (base ? base + "/api/link-wallet/callback" : "");
  // redirectUri may be empty here (a token refresh does not use it); the connect step checks it
  return key && clientId && clientSecret ? { key, clientId, clientSecret, redirectUri } : null;
}

/** The exact address to give Stripe in the application form (it is matched character for character). */
export const redirectUriFor = (env: Env, appBase: string): string =>
  String(env.LINK_REDIRECT_URI ?? "").trim() || (appBase ? String(appBase).replace(/\/+$/, "") + "/api/link-wallet/callback" : "");

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url"); // 64 URL-safe characters (the rule is 43 to 128)
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export const newState = (): string => randomBytes(24).toString("base64url");

const enc = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");

export function authorizeUrl(c: LinkClient, state: string, challenge: string): string {
  return LINK_AUTH_URL + "?" + enc({
    key: c.key, client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: LINK_SCOPE,
    state, code_challenge: challenge, code_challenge_method: "S256",
  });
}

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
export const exchangeBody = (c: LinkClient, code: string, verifier: string): string =>
  form({ grant_type: "authorization_code", client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri, code, code_verifier: verifier });
export const refreshBody = (c: LinkClient, refreshToken: string): string =>
  form({ grant_type: "refresh_token", client_id: c.clientId, client_secret: c.clientSecret, refresh_token: refreshToken });
export const revokeBody = (c: LinkClient, token: string): string =>
  form({ client_id: c.clientId, client_secret: c.clientSecret, token, token_type_hint: "refresh_token" });
/** Both token calls carry the Stripe publishable key as a Bearer header. */
export const tokenHeaders = (c: LinkClient): Record<string, string> => ({ Authorization: "Bearer " + c.key, "Content-Type": "application/x-www-form-urlencoded" });

export type LinkTokens = { access: string; refresh: string; expiresAt: number; scope: string };

/** The token endpoint's JSON -> what we store. null when it is not a usable grant for payments. */
export function parseTokens(j: unknown, now = Date.now()): LinkTokens | null {
  if (!j || typeof j !== "object") return null;
  const r = j as Record<string, unknown>;
  const access = typeof r.access_token === "string" ? r.access_token : "";
  const refresh = typeof r.refresh_token === "string" ? r.refresh_token : "";
  const scope = typeof r.scope === "string" ? r.scope : "";
  if (!access || !refresh) return null;
  // the customer may approve a subset: read what was really granted
  if (!scope.split(/[\s,]+/).includes(LINK_SCOPE)) return null;
  const secs = Number(r.expires_in);
  return { access, refresh, scope, expiresAt: now + (Number.isFinite(secs) && secs > 0 ? secs : 3600) * 1000 };
}

/** Refresh ahead of expiry instead of waiting for a 401. */
export const needsRefresh = (t: Pick<LinkTokens, "expiresAt">, now = Date.now(), skewMs = 5 * 60_000): boolean => t.expiresAt - now < skewMs;
