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

/** true when the text is a real E2B key a person saved (not the marker, not a vault reference, not empty). */
export function isOwnE2bKey(v?: string | null): boolean {
  const k = strip(String(v ?? ""));
  return Boolean(k) && k !== MANAGED_E2B_KEY && k !== "undefined" && k !== "null" && !k.startsWith("vault:") && !isLocalKey(k as unknown);
}

/**
 * The key E2B is actually called with.
 *  - a local computer key (desktop app / phone) stays as it is: that computer is not on E2B;
 *  - a real key the person saved (Free plan) is used as it is: it is THEIR E2B account;
 *  - the marker means the server key from the environment: only requests of a paid plan or the owner still carry it,
 *    because lib/request.ts removes it for everybody else. Anything else (empty, a vault reference) gives no key at all.
 */
export function resolveE2bKey(input?: string | null): string {
  const k = strip(String(input ?? ""));
  if (isLocalKey(k as unknown)) return k;
  if (isOwnE2bKey(k)) return k;
  return k === MANAGED_E2B_KEY ? platformE2bKey() : ""; // an empty / unknown value never turns into the platform key
}

/**
 * For code that read the key out of a user's Firestore document (no plan check: see pickE2bKeyFor in lib/e2b-key-server.ts, which every
 * server path that starts a computer for a person must use). A local key and a vault reference are kept, a real key is kept, the rest is the marker.
 */
export function pickE2bKey(stored?: string | null): string {
  const k = strip(String(stored ?? ""));
  return isLocalKey(k as unknown) || k.startsWith("vault:") || isOwnE2bKey(k) ? k : MANAGED_E2B_KEY;
}

export const E2B_NOT_CONFIGURED = "No cloud computer key. On the Free plan, add your own E2B API key in Settings → API keys → Computer (get one free at e2b.dev). Paid plans include the cloud computer, no key needed.";
