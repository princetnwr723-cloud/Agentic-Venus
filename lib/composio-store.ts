// Server-only. Which Composio apps may a chat use?
//   - "chat plugin":  chat.connectors["composio:<app>"] = "1"  -> only that chat's agent sees the app's tools.
//   - "universal":    users/{uid}/prefs/composio { universal: [apps] } -> every chat's agent of that owner sees them.
// resolveConnectorsSafe() (lib/tools/connectors.ts) merges both AND every app the owner is
// actually signed in to, so a brand-new chat/coworker knows and can use the connected tools
// from its first message. Turning an app OFF is remembered (prefs "disabled" for all chats,
// chat connector "composio-off:<app>" for one chat) so the auto-merge never undoes the owner.
import { FieldPath } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { isSlug } from "@/lib/composio";

const prefRef = (uid: string) => getAdminDb().collection("users").doc(uid).collection("prefs").doc("composio");
const chatRef = (uid: string, chatId: string) => getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);

const memo = new Map<string, { at: number; v: string[]; off: string[] }>();

async function prefs(uid: string): Promise<{ v: string[]; off: string[] }> {
  const hit = memo.get(uid);
  if (hit && Date.now() - hit.at < 15_000) return hit;
  const d = (await prefRef(uid).get()).data() as { universal?: unknown; disabled?: unknown } | undefined;
  const v = Array.isArray(d?.universal) ? (d!.universal as unknown[]).filter(isSlug) : [];
  const off = Array.isArray(d?.disabled) ? (d!.disabled as unknown[]).filter(isSlug) : [];
  const out = { at: Date.now(), v, off };
  memo.set(uid, out);
  return out;
}

export async function universalApps(uid: string): Promise<string[]> {
  return (await prefs(uid)).v;
}

/** Apps the owner explicitly turned off for all chats: signed-in auto-merge must not bring them back. */
export async function disabledApps(uid: string): Promise<string[]> {
  return (await prefs(uid)).off;
}

export async function setUniversal(uid: string, app: string, on: boolean): Promise<string[]> {
  if (!isSlug(app)) throw new Error("Unknown app.");
  const { v: curV, off: curOff } = await prefs(uid);
  const cur = new Set(curV), off = new Set(curOff);
  if (on) { cur.add(app); off.delete(app); } else { cur.delete(app); off.add(app); }
  const v = [...cur].sort(), disabled = [...off].sort();
  await prefRef(uid).set({ universal: v, disabled, at: Date.now() }, { merge: true });
  memo.set(uid, { at: Date.now(), v, off: disabled });
  return v;
}

export async function chatApps(uid: string, chatId: string): Promise<string[]> {
  const d = (await chatRef(uid, chatId).get()).data() as { connectors?: Record<string, unknown> } | undefined;
  return Object.keys(d?.connectors ?? {}).filter((k) => k.startsWith("composio:") && isSlug(k.slice(9))).map((k) => k.slice(9));
}

export async function setChatApp(uid: string, chatId: string, app: string, on: boolean): Promise<void> {
  if (!isSlug(app)) throw new Error("Unknown app.");
  const ref = chatRef(uid, chatId);
  if (!(await ref.get()).exists) throw new Error("Chat not found.");
  const { FieldValue } = await import("firebase-admin/firestore");
  // off is remembered per chat too, so a signed-in app the owner removed from THIS chat stays out
  await ref.update(
    new FieldPath("connectors", `composio:${app}`), on ? "1" : FieldValue.delete(),
    new FieldPath("connectors", `composio-off:${app}`), on ? FieldValue.delete() : "1",
  );
}
