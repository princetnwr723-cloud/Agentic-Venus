// Server-only. Stripe Link Agent Wallet for AgenticVenus: connect an owner's Link account, keep the tokens safe, hand a fresh
// access token to a running task. The OAuth maths and URLs live in lib/link-oauth.ts (pure, tested).
// The tokens are encrypted in the vault (AES-256-GCM, bound to the user). The browser never sees them. The sandbox only ever
// gets a short-lived ACCESS token for one purchase, never the refresh token or the client secret.
import { getAdminDb } from "@/lib/firebase-admin";
import { vaultDelete, vaultGet, vaultPut } from "@/lib/vault";
import {
  authorizeUrl, exchangeBody, linkClient, LINK_REVOKE_URL, LINK_TOKEN_URL, needsRefresh, newState, parseTokens, pkce,
  redirectUriFor, refreshBody, revokeBody, tokenHeaders, type LinkClient, type LinkTokens,
} from "@/lib/link-oauth";
import { linkAvailableIn, normCountry } from "@/lib/pay-providers";

export const LINK_ENTRY_ID = "linkwallet"; // the one vPassword entry that stands for the Link wallet
const TOKENS = "link.tokens";
const STATE_TTL_MS = 10 * 60_000;

export class LinkError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const userDoc = (uid: string) => getAdminDb().collection("users").doc(uid);
const stateDoc = (uid: string) => userDoc(uid).collection("linkwallet").doc("state");
const oauthStates = () => getAdminDb().collection("linkwallet_states"); // server only (firestore.rules denies everything not listed)

/** The public address of this app: NEXT_PUBLIC_APP_URL, else Vercel's own, else the address of this request. */
export function appBase(req?: Request): string {
  const e = process.env;
  return (e.NEXT_PUBLIC_APP_URL || (e.VERCEL_URL ? `https://${e.VERCEL_URL}` : req ? new URL(req.url).origin : "")).replace(/\/+$/, "");
}

export type LinkStatus = {
  configured: boolean; redirectUri: string; country: string; linkAvailable: boolean; connected: boolean; connectedAt: number | null;
};

export async function linkStatus(uid: string, base: string): Promise<LinkStatus> {
  const s = (await stateDoc(uid).get()).data() ?? {};
  const country = normCountry(s.country);
  return {
    configured: Boolean(linkClient(process.env, base)),
    redirectUri: redirectUriFor(process.env, base),
    country, linkAvailable: linkAvailableIn(country),
    connected: s.connected === true && Boolean(await vaultGet(uid, TOKENS).catch(() => null)),
    connectedAt: typeof s.connectedAt === "number" ? s.connectedAt : null,
  };
}

export async function setCountry(uid: string, country: unknown): Promise<string> {
  const c = normCountry(country);
  if (!c) throw new LinkError("Pick a country from the list.");
  await stateDoc(uid).set({ country: c }, { merge: true });
  return c;
}

const need = (base: string): LinkClient => {
  const c = linkClient(process.env, base);
  if (!c) throw new LinkError("The Link wallet is not set up on this server yet. The server owner must add LINK_CLIENT_ID, LINK_CLIENT_SECRET and STRIPE_PUBLISHABLE_KEY (see docs/agent-payments.md).", 503);
  return c;
};

async function postForm(url: string, c: LinkClient, body: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", headers: tokenHeaders(c), body, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new LinkError(String(j.error_description || j.error || `Link answered ${res.status}.`).slice(0, 200), res.status === 400 || res.status === 401 ? 401 : 502);
  return j;
}

/** Step 1: the address to send the owner to. The state and the PKCE verifier stay on the server. */
export async function startAuth(uid: string, base: string): Promise<string> {
  const c = need(base);
  if (!c.redirectUri) throw new LinkError("Set NEXT_PUBLIC_APP_URL (or LINK_REDIRECT_URI) on the server so Link knows where to send you back.", 503);
  const country = normCountry((await stateDoc(uid).get()).data()?.country);
  if (!linkAvailableIn(country)) throw new LinkError("Link wallet is not offered in your country yet. Use a saved card instead: it works everywhere.", 403);
  const { verifier, challenge } = pkce();
  const state = newState();
  await oauthStates().doc(state).set({ uid, verifier, base, createdAt: Date.now() });
  return authorizeUrl(c, state, challenge);
}

/** Step 2 (the redirect back from Link). The state is single-use and proves which user started it. */
export async function finishAuth(state: string, code: string): Promise<{ uid: string; base: string }> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(state) || !code) throw new LinkError("The connect link is not valid. Start again from vPassword.");
  const ref = oauthStates().doc(state);
  const snap = await ref.get();
  if (!snap.exists) throw new LinkError("This connect link was already used or is unknown. Start again from vPassword.");
  const d = snap.data() as { uid: string; verifier: string; base: string; createdAt: number };
  await ref.delete();
  if (Date.now() - d.createdAt > STATE_TTL_MS) throw new LinkError("The connect link expired. Start again from vPassword.");
  const c = need(d.base);
  const t = parseTokens(await postForm(LINK_TOKEN_URL, c, exchangeBody(c, code, d.verifier)));
  if (!t) throw new LinkError("Link did not give payment access. Connect again and approve it.");
  await vaultPut(d.uid, TOKENS, JSON.stringify(t));
  await stateDoc(d.uid).set({ connected: true, connectedAt: Date.now(), scope: t.scope }, { merge: true });
  await userDoc(d.uid).collection("vpass").doc(LINK_ENTRY_ID).set({
    id: LINK_ENTRY_ID, kind: "card", provider: "link", label: "Link wallet (one-time cards)", site: "", anySite: true,
    hint: "Stripe Link · a new one-time card for each purchase", brand: "Link", allowed: "all", createdAt: Date.now(), uses: 0, spent: 0, daySpent: 0,
  }, { merge: true });
  return { uid: d.uid, base: d.base };
}

/** The owner said no (or was not eligible): forget the pending connect so it cannot be used later. */
export async function dropState(state: string): Promise<void> {
  if (/^[A-Za-z0-9_-]{20,80}$/.test(state)) await oauthStates().doc(state).delete().catch(() => {});
}

// A refresh token rotates: two refreshes at once would invalidate each other. One at a time per user on this server instance.
const inflight = new Map<string, Promise<string>>();

/** A valid access token for this owner (refreshed first when it is about to expire). Throws a readable error when not connected. */
export function getAccessToken(uid: string, minLifeMs = 20 * 60_000): Promise<string> {
  const hit = inflight.get(uid);
  if (hit) return hit;
  const p = (async () => {
    const raw = await vaultGet(uid, TOKENS);
    if (!raw) throw new LinkError("The Link wallet is not connected. Open vPassword and connect it first.", 409);
    const t = JSON.parse(raw) as LinkTokens;
    if (!needsRefresh(t, Date.now(), minLifeMs)) return t.access;
    const c = need(appBase());
    try {
      const n = parseTokens(await postForm(LINK_TOKEN_URL, c, refreshBody(c, t.refresh)));
      if (!n) throw new LinkError("Link did not renew the access.", 401);
      await vaultPut(uid, TOKENS, JSON.stringify(n)); // the NEW refresh token is saved before anything else happens
      return n.access;
    } catch (e) {
      if (e instanceof LinkError && e.status === 401) {
        await stateDoc(uid).set({ connected: false }, { merge: true }).catch(() => {});
        throw new LinkError("The Link connection ended. Connect the Link wallet again in vPassword.", 409);
      }
      throw e;
    }
  })().finally(() => inflight.delete(uid));
  inflight.set(uid, p);
  return p;
}

/** Revoke at Link (best effort), forget the tokens, remove the vPassword entry. */
export async function disconnectLink(uid: string): Promise<void> {
  const raw = await vaultGet(uid, TOKENS).catch(() => null);
  const c = linkClient(process.env, appBase());
  if (raw && c) {
    try { await postForm(LINK_REVOKE_URL, c, revokeBody(c, (JSON.parse(raw) as LinkTokens).refresh)); } catch { /* the grant may already be gone */ }
  }
  await vaultDelete(uid, TOKENS);
  await stateDoc(uid).set({ connected: false }, { merge: true });
  await userDoc(uid).collection("vpass").doc(LINK_ENTRY_ID).delete().catch(() => {});
}
