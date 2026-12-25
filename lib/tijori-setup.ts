// Server-only. One-time tijori setup gate (Prince, 25 Dec 2026):
// "keys save hone ke baad ye page gayab hona chahie, koi nahi dekh sake,
//  baad me Firestore se key add aur badal denge, gayab hona jaruri hai."
//
// State lives in Firestore ops/tijoriSetup (server-only doc, rules deny all
// browser access): { complete: boolean, enabled: boolean, completedAt, ownerUid }
// - Setup finished  -> complete=true, enabled=false -> /tijori is a real 404
//   for everyone, Prince included. No tab, no page, nothing to find.
// - Re-enable       -> Prince edits ops/tijoriSetup in the Firestore console
//   and sets enabled=true (or complete=false). Only someone with Firebase
//   console access can do that. Page shows again until he bands it again.
import { getAdminDb } from "@/lib/firebase-admin";
import { OWNER_KEYS } from "@/lib/tijori-keys";

const REQUIRED = OWNER_KEYS.filter((k) => k.required).map((k) => k.name);

export async function tijoriPageGone(): Promise<boolean> {
  try {
    const snap = await getAdminDb().doc("ops/tijoriSetup").get();
    if (!snap.exists) return false;
    const d = snap.data() ?? {};
    return d.complete === true && d.enabled !== true;
  } catch {
    return false; // setup phase / admin env missing: page must stay reachable
  }
}

/** Verify the owner's sealed vault really holds every required key name
 *  (names only — values stay sealed), then band the page. */
export async function markTijoriComplete(uid: string): Promise<{ ok: boolean; missing: string[] }> {
  const db = getAdminDb();
  const snap = await db.doc(`users/${uid}/tijori/owner`).get();
  const secrets = (snap.exists ? (snap.data()?.secrets ?? {}) : {}) as Record<string, unknown>;
  const missing = REQUIRED.filter((n) => !(n in secrets));
  if (missing.length) return { ok: false, missing };
  await db.doc("ops/tijoriSetup").set(
    { complete: true, enabled: false, completedAt: new Date().toISOString(), ownerUid: uid },
    { merge: true },
  );
  return { ok: true, missing: [] };
}
