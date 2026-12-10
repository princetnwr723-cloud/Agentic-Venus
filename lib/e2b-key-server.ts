// Server only. Decides WHICH E2B key a person's cloud computer runs on.
//   - the owner and people on a PAID plan: the platform's key (the marker; lib/e2b-key.ts swaps in E2B_API_KEY from the environment)
//   - a Free account: only the E2B key the person saved themselves. No key saved = no cloud computer (the error says how to add one).
//   - a local computer key (desktop app / phone) always stays as it is.
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import { isLocalKey } from "@/lib/local-relay-core";
import { MANAGED_E2B_KEY, isOwnE2bKey } from "@/lib/e2b-key";
import { managedCloudAllowed } from "@/lib/billing-server";

/** `stored` = what the person's user document holds (already opened from the vault, or still a vault reference). */
export async function pickE2bKeyFor(uid: string, stored?: string | null): Promise<string> {
  const k = String(stored ?? "").trim();
  if (isLocalKey(k as unknown)) return k;
  if (await managedCloudAllowed(uid)) return MANAGED_E2B_KEY;
  return isOwnE2bKey(k) || k.startsWith("vault:") ? k : ""; // a vault reference is the person's own saved key: the request opens it
}

/** Reads the person's saved key and applies the same rule. For server code that only has the uid. */
export async function e2bKeyOfUser(uid: string): Promise<string> {
  let raw = "";
  try {
    const stored = ((await getAdminDb().collection("users").doc(uid).get()).data() as { e2bKey?: string } | undefined)?.e2bKey;
    raw = stored ? await resolveValue(uid, stored) : "";
  } catch { raw = ""; }
  return pickE2bKeyFor(uid, raw);
}
