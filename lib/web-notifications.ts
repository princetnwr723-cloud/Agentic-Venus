// Browser/PWA notifications with the buddy avatar. Inert until
// NEXT_PUBLIC_VAPID_PUBLIC_KEY is set and the user grants permission.
export async function enableWebPush(): Promise<boolean> {
  try {
    const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!key || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return false;
    if (Notification.permission === "default") {
      if ((await Notification.requestPermission()) !== "granted") return false;
    }
    if (Notification.permission !== "granted") return false;
    const reg = await navigator.serviceWorker.register("/sw.js");
    const pad = "=".repeat((4 - (key.length % 4)) % 4);
    const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const appKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    // A subscription made with an older VAPID key can never receive pushes signed with the new
    // one: replace it instead of silently keeping a dead subscription.
    const existingKey = sub?.options?.applicationServerKey
      ? Array.from(new Uint8Array(sub.options.applicationServerKey as ArrayBuffer))
      : null;
    if (sub && existingKey && (existingKey.length !== appKey.length || existingKey.some((b, i) => b !== appKey[i]))) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    sub = sub ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey }));
    const res = await fetch("/api/web-push", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    }).catch(() => null);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}
