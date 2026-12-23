// Server-only. The trial-only gate (Prince, 23 Dec 2026): no free agent usage.
//
// Every surface that RUNS work calls assertPaidAccess(uid) before it starts:
// chat, agent runs (startRun), groups, Venus Dive, cloud computer, own-PC
// agents, routines, missions, channels, voice, browser, terminal, tools,
// MCP, plan-engine runs, media, site publish, research, brief, watchers.
// Reading (history, files, settings, export, billing, checkout) never calls
// this, so an account without a plan keeps everything it already has.
//
// The owner is never blocked. A running $1/$5 trial counts as paid (its
// accessUntil is the trial end; conversion extends it). The check FAILS
// CLOSED: if the billing record cannot be read, work does not start and the
// person sees one calm "try again" line instead of a raw error.
import { getAdminDb } from "@/lib/firebase-admin";
import { isOwner } from "@/lib/owner";
import { RequestError } from "@/lib/request";
import { TRIAL_ONLY_MESSAGE, runDecision, type PlanDocLike } from "@/lib/trial-only-core";

// A yes/no per user is remembered for 15 seconds (same as managedCloudAllowed),
// so chat + startRun + tools in one task do not re-read Firestore each time.
// A plan activation clears it at once (clearPaidAccessCache from billing).
const TTL_MS = 15_000;
const known = new Map<string, { ok: boolean; at: number }>();

export function clearPaidAccessCache(uid?: string): void {
  if (uid) known.delete(uid);
  else known.clear();
}

async function decision(uid: string): Promise<boolean> {
  const hit = known.get(uid);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ok;
  const doc = (await getAdminDb()
    .collection("users").doc(uid).collection("billing").doc("plan").get())
    .data() as PlanDocLike;
  const ok = runDecision({ doc }).allowed;
  if (known.size > 500) known.clear();
  known.set(uid, { ok, at: Date.now() });
  return ok;
}

/** true = owner, paid plan or running trial. Never throws (a failed read is false). */
export async function hasRunAccess(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    if (await isOwner(uid)) return true;
    return await decision(uid);
  } catch {
    return false;
  }
}

/**
 * Refuse new agent work for an account with no plan/trial (402, calm copy the
 * UI turns into the upgrade sheet). Owner, paid and trial pass untouched.
 */
export async function assertPaidAccess(uid: string): Promise<void> {
  if (!uid) throw new RequestError(TRIAL_ONLY_MESSAGE, 402);
  if (await isOwner(uid)) return;
  let ok: boolean;
  try {
    ok = await decision(uid);
  } catch {
    throw new RequestError(
      "Billing is temporarily unavailable, so this could not be started. Please try again in a moment.",
      503
    );
  }
  if (!ok) throw new RequestError(TRIAL_ONLY_MESSAGE, 402);
}
