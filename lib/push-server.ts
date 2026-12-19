// Server-only. Android app push (Firebase Cloud Messaging) and the list of the owner's phones.
import { createHash } from "crypto";
import { getMessaging } from "firebase-admin/messaging";
import { getAdminDb } from "@/lib/firebase-admin";
import { buildNotification, type NotificationKind } from "@/lib/notification-core";
import { SITE_URL } from "@/lib/seo";

export type Device = { token: string; platform: "android" | "ios"; name: string; appVersion: string; lastSeen: number };

const MAX_DEVICES = 5;
const devicesOf = (uid: string) => getAdminDb().collection("users").doc(uid).collection("devices");
const idOf = (token: string) => createHash("sha256").update(token).digest("hex").slice(0, 40);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Saves a phone. A token belongs to ONE account: if another account had it, it is moved (so a logged-out phone stops getting the old account's alerts). */
export async function registerDevice(uid: string, token: string, name: string, appVersion: string, platform: "android" | "ios" = "android") {
  const db = getAdminDb();
  const id = idOf(token);
  const map = db.collection("pushTokens").doc(id);
  const prev = (await map.get()).data() as { uid?: string } | undefined;
  if (prev?.uid && prev.uid !== uid) await devicesOf(prev.uid).doc(id).delete().catch(() => {});

  const dev: Device = {
    token, platform, name: clip(name || "Android", 80), appVersion: clip(appVersion || "", 20), lastSeen: Date.now(),
  };
  await devicesOf(uid).doc(id).set(dev);
  await map.set({ uid, at: Date.now() });

  const all = await devicesOf(uid).get();
  if (all.size > MAX_DEVICES) {
    const oldest = all.docs
      .map((d) => ({ d, t: Number((d.data() as Partial<Device>).lastSeen ?? 0) }))
      .sort((a, b) => a.t - b.t)
      .slice(0, all.size - MAX_DEVICES);
    for (const o of oldest) {
      await o.d.ref.delete().catch(() => {});
      await db.collection("pushTokens").doc(o.d.id).delete().catch(() => {});
    }
  }
  return id;
}

export async function removeDevice(uid: string, token: string) {
  const id = idOf(token);
  await devicesOf(uid).doc(id).delete().catch(() => {});
  await getAdminDb().collection("pushTokens").doc(id).delete().catch(() => {});
}

/** Removes one phone by the id the settings list shows (the list never contains tokens). Only the owner's own phone can be removed. */
export async function removeDeviceById(uid: string, id: string) {
  if (!/^[a-f0-9]{40}$/.test(id)) throw new Error("Bad id.");
  await devicesOf(uid).doc(id).delete().catch(() => {});
  const map = getAdminDb().collection("pushTokens").doc(id);
  const m = (await map.get()).data() as { uid?: string } | undefined;
  if (m?.uid === uid) await map.delete().catch(() => {});
}

/** For a settings screen: never returns the tokens. */
export async function listDevices(uid: string) {
  const s = await devicesOf(uid).get();
  return s.docs.map((d) => {
    const v = d.data() as Partial<Device>;
    return { id: d.id, name: v.name ?? "Android", appVersion: v.appVersion ?? "", lastSeen: v.lastSeen ?? 0 };
  });
}

/** The chat's buddy identity, so the notification looks like a message from that coworker. */
async function buddyOf(uid: string, chatId: string): Promise<{ name: string; color: string }> {
  try {
    const d = (await getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId).get()).data() as
      { agentName?: string; agentColor?: string; main?: boolean } | undefined;
    return { name: d?.agentName?.trim() || (d?.main ? "Main" : ""), color: String(d?.agentColor ?? "") };
  } catch { return { name: "", color: "" }; }
}

/**
 * Sends a push to every phone of the owner, as the chat's buddy: buddy name as title,
 * buddy avatar as the picture, AgenticVenus logo as badge, tap opens that chat.
 * Android gets a data message so VenusMessagingService can draw the rich
 * (MessagingStyle, round buddy large-icon) notification; iOS gets an APNs alert with
 * mutable-content so the notification service extension can attach the avatar.
 * Returns how many were delivered to FCM. Bad tokens are removed.
 */
export async function pushToOwner(uid: string, chatId: string, text: string, link?: string, kind?: NotificationKind): Promise<number> {
  const docs = (await devicesOf(uid).get()).docs.filter((d) => Boolean((d.data() as Partial<Device>).token));
  const buddy = await buddyOf(uid, chatId);
  const n = buildNotification({ text, chatId, site: SITE_URL, buddyName: buddy.name, buddyColor: buddy.color, kind, link });
  const webOk = await import("@/lib/web-push-server").then((m) => m.webPushToOwner(uid, n)).catch(() => 0);
  if (!docs.length) return webOk;

  getAdminDb(); // makes sure the admin app exists
  const res = await getMessaging().sendEach(
    docs.map((d) => {
      const dev = d.data() as Device;
      if (dev.platform === "ios") {
        return {
          token: dev.token,
          notification: { title: n.title, body: n.body, imageUrl: n.avatarUrl },
          data: n.data,
          apns: {
            headers: { "apns-priority": "10" },
            payload: { aps: {
              alert: { title: n.title, body: n.body },
              sound: "default", badge: 1,
              "mutable-content": 1,
              "thread-id": chatId,
              category: "VENUS_MESSAGE",
            } },
            fcmOptions: { imageUrl: n.avatarUrl },
          },
        };
      }
      return {
        token: dev.token,
        data: n.data,
        android: { priority: "high" as const, ttl: 6 * 3600 * 1000 },
      };
    })
  );

  let ok = 0;
  await Promise.all(
    res.responses.map(async (r, i) => {
      if (r.success) { ok++; return; }
      const code = r.error?.code ?? "";
      if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) {
        await docs[i].ref.delete().catch(() => {});
        await getAdminDb().collection("pushTokens").doc(docs[i].id).delete().catch(() => {});
      }
    })
  );
  return ok + webOk;
}
