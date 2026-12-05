// The E2B key lives ONLY on the server (E2B_API_KEY in .env.local / Vercel env). Nobody pastes it any more:
// every user and every agent tool gets the cloud computer straight away.
// Pure helpers, no imports besides the local-relay constants, so the browser and the tests can load it too.
import { isLocalKey } from "@/lib/local-relay-core";

/** What the browser and the internal calls pass where an E2B key used to go. It is NOT a secret: the server swaps in the real key. */
export const MANAGED_E2B_KEY = "venus-managed";

const strip = (v: string) => v.trim().replace(/^['"]|['"]$/g, "");

/** The server's own E2B key ("" when it is not set). Server only: the browser never has process.env.E2B_API_KEY. */
export function platformE2bKey(): string {
  return strip(String(process.env.E2B_API_KEY ?? ""));
}

/**
 * The key E2B is actually called with.
 *  - a local computer key (desktop app / phone) stays as it is: that computer is not on E2B;
 *  - otherwise the server key from the environment wins;
 *  - an old per-user key is only a fallback when the server has none (so nothing breaks before E2B_API_KEY is set).
 */
export function resolveE2bKey(input?: string | null): string {
  const k = strip(String(input ?? ""));
  if (isLocalKey(k as unknown)) return k;
  const env = platformE2bKey();
  if (env) return env;
  if (!k || k === MANAGED_E2B_KEY || k === "undefined" || k === "null" || k.startsWith("vault:")) return "";
  return k;
}

/** For code that read the key out of a user's Firestore document: a local computer key is kept, everything else is the managed key. */
export function pickE2bKey(stored?: string | null): string {
  const k = strip(String(stored ?? ""));
  // a vault reference stays opaque here: the server opens it when it reads the request body (readBody), and a local key survives that
  return isLocalKey(k as unknown) || k.startsWith("vault:") ? k : MANAGED_E2B_KEY;
}

export const E2B_NOT_CONFIGURED = "The browser sandbox is not set up on this server yet: the owner must add E2B_API_KEY to the server environment (.env.local / Vercel).";
