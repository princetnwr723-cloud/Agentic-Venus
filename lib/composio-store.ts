// Server-only. Which Composio apps may a chat use?
//   - "chat plugin":  chat.connectors["composio:<app>"] = "1"  -> only that chat's agent sees the app's tools.
//   - "universal":    users/{uid}/prefs/composio { universal: [apps] } -> every chat's agent of that owner sees them.
// resolveConnectorsSafe() (lib/tools/connectors.ts) merges both, so every code path that builds the agent's tool list gets them.
import { FieldPath } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { isSlug } from "@/lib/composio";

const prefRef = (uid: string) => getAdminDb().collection("users").doc(uid).collection("prefs").doc("composio");
const chatRef = (uid: string, chatId: string) => getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);

const memo = new Map<string, { at: number; v: string[] }>();

export async function universalApps(uid: string): Promise<string[]> {
  const hit = memo.get(uid);
  if (hit && Date.now() - hit.at < 15_000) return hit.v;
  const d = (await prefRef(uid).get()).data() as { universal?: unknown } | undefined;
  const v = Array.isArray(d?.universal) ? (d!.universal as unknown[]).filter(isSlug) : [];
  memo.set(uid, { at: Date.now(), v });
  return v;
}

export async function setUniversal(uid: string, app: string, on: boolean): Promise<string[]> {
  if (!isSlug(app)) throw new Error("Unknown app.");
  const cur = new Set(await universalApps(uid));
  if (on) cur.add(app); else cur.delete(app);
  const v = [...cur].sort();
  await prefRef(uid).set({ universal: v, at: Date.now() }, { merge: true });
  memo.set(uid, { at: Date.now(), v });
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
  await ref.update(new FieldPath("connectors", `composio:${app}`), on ? "1" : FieldValue.delete());
}
