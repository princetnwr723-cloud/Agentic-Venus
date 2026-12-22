// Browser/PWA notifications with the buddy avatar.
//
// Permission is NEVER requested just because the app opened (on iOS that prompt
// is wasted or impossible outside the installed app, and browsers penalise
// sites that ask cold). The flow is:
//   - app open: register the service worker (offline shell + updates) and, only
//     if permission was already granted earlier, silently re-subscribe/save.
//   - user taps "Turn on notifications" (Settings, or the one-time gentle
//     prompt): requestPermission, subscribe, save.
// The VAPID public key comes from GET /api/web-push (the server auto-provisions
// the pair); NEXT_PUBLIC_VAPID_PUBLIC_KEY, if set, is only an optional override.
// Every API call carries the signed-in user's ID token explicitly.

export type PushUser = { getIdToken: () => Promise<string> };
export type WebPushStatus = "on" | "off" | "blocked" | "unsupported";

export const webPushSupported = (): boolean =>
  typeof window !== "undefined"
  && "serviceWorker" in navigator
  && "PushManager" in window
  && "Notification" in window;

/** iPhone/iPad Safari (incl. iPadOS reporting as Mac with touch). */
export const isIOS = (): boolean =>
  typeof navigator !== "undefined"
  && (/iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

/** Running as the installed home-screen app, not a browser tab. */
export const isStandaloneApp = (): boolean =>
  typeof window !== "undefined"
  && (window.matchMedia?.("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** iOS only allows web push from the installed app (16.4+): in a Safari tab
 *  PushManager does not exist, so the honest hint is "Add to Home Screen". */
export const needsHomeScreenForPush = (): boolean => isIOS() && !isStandaloneApp();

async function authHeaders(user: PushUser): Promise<Record<string, string>> {
  return { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` };
}

let swRegistration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers /sw.js once (offline shell, push, updates). Safe on every open:
 *  it asks for no permission. A waiting new worker is told to take over; the
 *  page is not force-reloaded, so an open chat is never yanked away — the new
 *  worker serves the next navigation and cleans old caches on activate. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return Promise.resolve(null);
  swRegistration ??= (async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const promote = (w: ServiceWorker | null) => w?.postMessage({ type: "SKIP_WAITING" });
      if (reg.waiting) promote(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) promote(w);
        });
      });
      void reg.update().catch(() => {});
      return reg;
    } catch {
      return null;
    }
  })();
  return swRegistration;
}

async function fetchPublicKey(user: PushUser): Promise<string | null> {
  // The API key wins: it is guaranteed to pair with the private key the server
  // signs with. NEXT_PUBLIC_VAPID_PUBLIC_KEY is only a fallback if the API is
  // unreachable (a stale public-only env var would otherwise orphan the sub).
  try {
    const res = await fetch("/api/web-push", { headers: await authHeaders(user) });
    if (res.ok) {
      const d = (await res.json().catch(() => ({}))) as { publicKey?: unknown };
      if (typeof d.publicKey === "string" && d.publicKey) return d.publicKey;
    }
  } catch { /* fall through to the env fallback */ }
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

const keyBytes = (key: string): Uint8Array => {
  const pad = "=".repeat((4 - (key.length % 4)) % 4);
  const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

async function saveSubscription(user: PushUser, sub: PushSubscription): Promise<boolean> {
  const res = await fetch("/api/web-push", {
    method: "POST",
    headers: await authHeaders(user),
    body: JSON.stringify(sub.toJSON()),
  }).catch(() => null);
  return Boolean(res?.ok);
}

/** Where this device stands, for the Settings card. "on" means permission
 *  granted AND a live subscription exists on this browser. */
export async function webPushStatus(): Promise<WebPushStatus> {
  if (!webPushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  try {
    const reg = await registerServiceWorker();
    return (await reg?.pushManager.getSubscription()) ? "on" : "off";
  } catch {
    return "off";
  }
}

/**
 * Subscribe this browser and save the subscription for the signed-in user.
 * With `requestPermission: false` (app open) it only completes when permission
 * was already granted — it never prompts. Only an explicit user tap passes true.
 */
export async function enableWebPush(
  user: PushUser,
  opts: { requestPermission?: boolean } = {},
): Promise<boolean> {
  try {
    if (!webPushSupported()) return false;
    if (Notification.permission === "default") {
      if (!opts.requestPermission) return false;
      if ((await Notification.requestPermission()) !== "granted") return false;
    }
    if (Notification.permission !== "granted") return false;
    const [reg, key] = await Promise.all([registerServiceWorker(), fetchPublicKey(user)]);
    if (!reg || !key) return false;
    const appKey = keyBytes(key);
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
    sub = sub ?? (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appKey as BufferSource,
    }));
    return saveSubscription(user, sub);
  } catch {
    return false;
  }
}

/** Turn off on this device: drop the server copy, then unsubscribe locally. */
export async function disableWebPush(user: PushUser): Promise<boolean> {
  try {
    const reg = await registerServiceWorker();
    const sub = await reg?.pushManager.getSubscription().catch(() => null);
    if (sub) {
      await fetch("/api/web-push", {
        method: "DELETE",
        headers: await authHeaders(user),
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => null);
      await sub.unsubscribe().catch(() => {});
    }
    await clearAppBadge();
    return true;
  } catch {
    return false;
  }
}

/** Home-screen badge (installed app): set on push by the worker, cleared when
 *  the person is back in the app. No-op where the Badging API is missing. */
export async function clearAppBadge(): Promise<void> {
  try {
    await (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.();
  } catch { /* badge is a nicety, never an error */ }
}

/**
 * The worker re-subscribes itself on pushsubscriptionchange but cannot save the
 * new endpoint (it holds no auth token), so it posts the subscription here and
 * the signed-in page saves it. If no page is open, the next app open silently
 * re-subscribes and saves instead — and the server prunes the dead endpoint.
 */
export function listenForSubscriptionChanges(user: PushUser): () => void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return () => {};
  const onMessage = (e: MessageEvent) => {
    const d = e.data as { type?: string; subscription?: PushSubscriptionJSON } | null;
    if (d?.type !== "av:push-subscription-changed" || !d.subscription?.endpoint) return;
    void (async () => {
      const res = await fetch("/api/web-push", {
        method: "POST",
        headers: await authHeaders(user),
        body: JSON.stringify(d.subscription),
      }).catch(() => null);
      if (!res?.ok) void enableWebPush(user); // fall back to a fresh silent subscribe
    })();
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () => navigator.serviceWorker.removeEventListener("message", onMessage);
}
