// AgenticVenus service worker: real installed-app behaviour.
//  - Offline shell: logo/icons/offline page precached; navigations are
//    network-first, falling back to the last cached dashboard shell, then to
//    the offline page. /api/ is never cached.
//  - Updates: versioned caches, old ones deleted on activate; a waiting new
//    worker takes over when the page posts SKIP_WAITING (no forced reload).
//  - Push: buddy avatar as icon, logo as badge, tap opens that chat, and the
//    home-screen badge is set where the Badging API exists.
const VERSION = "v3";
const SHELL_CACHE = "av-shell-" + VERSION;
const STATIC_CACHE = "av-static-" + VERSION;
const SHELL_URLS = [
  "/offline.html",
  "/logo.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  // Cache each shell asset on its own so one missing file cannot fail the
  // whole install (and with it, push).
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(SHELL_URLS.map((u) => cache.add(u).catch(() => {})))
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((n) => n !== SHELL_CACHE && n !== STATIC_CACHE).map((n) => caches.delete(n))
      ))
      .then(() => clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // live data: network only, never cached

  if (req.mode === "navigate") {
    // Network-first: a fresh dashboard whenever there is signal. Offline, the
    // last dashboard shell that loaded (its data comes from Firestore, which
    // has its own offline cache), else the branded offline page.
    const network = fetch(req)
        .then((res) => {
          if (res.ok && url.pathname === "/dashboard") {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put("/dashboard", copy)).catch(() => {});
          }
          return res;
        });
    // Installed app must open instantly: if the network takes >1.2s, serve
    // the cached shell now (fresh copy still lands in cache for next open).
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const cached = url.pathname === "/dashboard" ? await cache.match("/dashboard") : null;
      if (!cached) {
        return network.catch(async () =>
          (await cache.match("/dashboard")) || (await cache.match("/offline.html"))
          || new Response("You are offline. Reconnect and reopen AgenticVenus.", {
            status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
          }));
      }
      return Promise.race([
        network.catch(() => cached),
        new Promise((resolve) => setTimeout(() => resolve(cached), 1200)),
      ]);
    })());
    return;
  }

  const isStatic = url.pathname.startsWith("/_next/static/")
    || /\.(?:png|jpe?g|webp|svg|ico|woff2?)$/.test(url.pathname);
  if (isStatic) {
    const hashed = url.pathname.startsWith("/_next/static/");
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        // Hashed build assets never change: cache-first, zero network/CPU
        // on repeat opens (was a background fetch for every chunk/image).
        if (hit && hashed) return hit;
        const fresh = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        }).catch(() => hit);
        return hit || fresh;
      })
    );
  }
});

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : "" }; }
  const title = d.title || d.buddyName || "AgenticVenus";
  const jobs = [
    self.registration.showNotification(title, {
      body: d.body || "New update",
      icon: d.avatarUrl || "/logo.png",
      badge: d.badgeUrl || "/logo.png",
      tag: d.chatId ? "venus-" + d.chatId : "venus",
      renotify: true,
      data: { url: d.url || "/dashboard", chatId: d.chatId || "" },
    }),
  ];
  // Home-screen badge on the installed app (cleared when the app is opened).
  if (navigator.setAppBadge) jobs.push(navigator.setAppBadge(1).catch(() => {}));
  event.waitUntil(Promise.all(jobs));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/dashboard";
  const target = new URL(url, self.location.origin).href;
  event.waitUntil((async () => {
    if (navigator.clearAppBadge) await navigator.clearAppBadge().catch(() => {});
    const list = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) {
      if (new URL(c.url).origin !== self.location.origin) continue;
      // Already in the app: go straight to that chat in the same window.
      if ("navigate" in c) { try { await c.navigate(target); } catch { /* focus below still helps */ } }
      if ("focus" in c) return c.focus();
    }
    return clients.openWindow(target);
  })());
});

// The push service rotated the subscription: re-subscribe with the same key so
// pushes keep flowing, then hand the new endpoint to an open page to save with
// the user's auth token (the worker holds none). With no page open, the next
// app open silently re-subscribes and saves; the server prunes the dead one.
self.addEventListener("pushsubscriptionchange", (event) => {
  const key = event.oldSubscription && event.oldSubscription.options
    ? event.oldSubscription.options.applicationServerKey
    : null;
  event.waitUntil((async () => {
    try {
      const sub = event.newSubscription
        || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (!sub) return;
      const list = await clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of list) c.postMessage({ type: "av:push-subscription-changed", subscription: sub.toJSON() });
    } catch { /* next app open repairs it silently */ }
  })());
});
