// Is the owner around? The app (the dashboard page while it is open, a message sent in the chat) and the chat channels (Telegram, WhatsApp, Slack ...)
// call touchPresence. The meeting bot reads it to decide whether to ask "talk or only notes?" or to talk for an owner who is away.
import { getAdminDb } from "@/lib/firebase-admin";

const last = new Map<string, number>();
const ref = (uid: string) => getAdminDb().collection("users").doc(uid).collection("meetingSettings").doc("presence");

/** At most one write every 30 seconds per owner, so calling it on every request is cheap. Never throws. */
export async function touchPresence(uid: string, now = Date.now()): Promise<void> {
  if (!uid || now - (last.get(uid) ?? 0) < 30_000) return;
  last.set(uid, now);
  if (last.size > 500) last.clear();
  try { await ref(uid).set({ at: now }, { merge: true }); } catch { /* presence is a help, never a reason to fail a request */ }
}
/** When the owner was last seen (milliseconds), or 0. */
export async function lastSeenAt(uid: string): Promise<number> {
  try { return Number(((await ref(uid).get()).data() as { at?: number } | undefined)?.at) || 0; } catch { return 0; }
}
