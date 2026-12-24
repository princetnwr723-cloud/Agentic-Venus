// PWA real-app + notifications: manifest/iOS meta, auto-provisioned VAPID,
// permission-at-the-right-moment client flow, and the service worker itself
// (its handlers are executed in a VM against fakes, not just grepped).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { generateVapidKeys, isValidVapidPair, vapidPublicView } from "../../lib/vapid-core.ts";
import { pwaBounce } from "../../lib/app-home.ts";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

// ---------------------------------------------------------------- VAPID keys
test("vapid: generated pairs have the exact Web Push shape and derive correctly", () => {
  for (let i = 0; i < 25; i++) {
    const k = generateVapidKeys();
    assert.equal(Buffer.from(k.publicKey, "base64url").length, 65);
    assert.equal(Buffer.from(k.publicKey, "base64url")[0], 0x04);
    assert.equal(Buffer.from(k.privateKey, "base64url").length, 32);
    assert.ok(isValidVapidPair(k.publicKey, k.privateKey));
  }
});

test("vapid: mismatched, truncated or non-string pairs are rejected", () => {
  const a = generateVapidKeys();
  const b = generateVapidKeys();
  assert.equal(isValidVapidPair(a.publicKey, b.privateKey), false);
  assert.equal(isValidVapidPair(a.publicKey.slice(0, 40), a.privateKey), false);
  assert.equal(isValidVapidPair(a.publicKey, ""), false);
  assert.equal(isValidVapidPair(null, a.privateKey), false);
  assert.equal(isValidVapidPair(a.publicKey, undefined), false);
});

test("vapid: only the public key ever leaves the server", () => {
  const k = generateVapidKeys();
  const view = vapidPublicView(k);
  assert.deepEqual(Object.keys(view), ["publicKey"]);
  assert.equal(view.publicKey, k.publicKey);
  assert.ok(!JSON.stringify(view).includes(k.privateKey));

  const route = read("app/api/web-push/route.ts");
  assert.match(route, /export async function GET/);
  assert.match(route, /vapidPublicView\(await getVapidKeys\(\)\)/);
  assert.match(route, /await verifyUser\(req\)/); // signed-in only
  assert.ok(!route.includes("privateKey"), "route must never touch the private key");

  const server = read("lib/web-push-server.ts");
  assert.match(server, /collection\("ops"\)\.doc\("vapid"\)/); // auto-provisioned store
  assert.match(server, /runTransaction/); // first-use race cannot mint two pairs
  assert.match(server, /generateVapidKeys\(\)/);
  assert.match(server, /process\.env\.VAPID_PUBLIC_KEY/); // env override still wins
  assert.ok(!/console\.(log|info|warn|error)/.test(server), "keys are never logged");

  const rules = read("firestore.rules");
  assert.match(rules, /match \/ops\/\{document=\*\*\} \{ allow read, write: if false; \}/);
});

// ------------------------------------------------------------- manifest / iOS
test("manifest: AgenticVenus, standalone, straight to dashboard, full icon set", () => {
  const m = read("app/manifest.ts");
  assert.match(m, /name: SITE_NAME/);
  assert.match(m, /short_name: SITE_NAME/);
  assert.match(read("lib/seo.ts"), /SITE_NAME = "AgenticVenus"/);
  assert.match(m, /start_url: "\/dashboard"/);
  assert.match(m, /id: "\/dashboard"/);
  assert.match(m, /scope: "\/"/);
  assert.match(m, /display: "standalone"/);
  assert.match(m, /theme_color: "#0a0a0b"/);
  assert.match(m, /background_color: "#0a0a0b"/);
  assert.match(m, /icon-192\.png", sizes: "192x192"/);
  assert.match(m, /icon-512\.png", sizes: "512x512"/);
  assert.match(m, /icon-maskable-512\.png"[^}]*purpose: "maskable"/);
  assert.match(m, /apple-touch-icon\.png", sizes: "180x180"/);
});

test("apple-touch-icon.png really is 180x180", () => {
  const png = fs.readFileSync(new URL("../../public/apple-touch-icon.png", import.meta.url));
  assert.equal(png.readUInt32BE(16), 180); // IHDR width
  assert.equal(png.readUInt32BE(20), 180); // IHDR height
});

test("layout: iOS home-screen meta, manifest link, viewport-fit cover", () => {
  const l = read("app/layout.tsx");
  assert.match(l, /manifest: "\/manifest\.webmanifest"/);
  assert.match(l, /appleWebApp: \{/);
  assert.match(l, /capable: true/);
  assert.match(l, /statusBarStyle: "black-translucent"/);
  assert.match(l, /apple: \[\{ url: "\/apple-touch-icon\.png", sizes: "180x180"/);
  assert.match(l, /viewportFit: "cover"/);
  assert.match(l, /themeColor: "#0a0a0b"/);
});

test("installed PWA never shows the landing page", () => {
  assert.equal(pwaBounce("/", true), "/dashboard");
  assert.equal(pwaBounce("/", false), "/login");
  assert.equal(pwaBounce("/pricing", true), "/dashboard");
  assert.equal(pwaBounce("/login", false), null); // signed out: login stays
  assert.equal(pwaBounce("/login", true), "/dashboard");
  assert.equal(pwaBounce("/dashboard", true), null);
  assert.equal(pwaBounce("/dashboard?chat=abc", true), null);
  const home = read("lib/app-home.ts");
  assert.match(home, /return "\/login";/); // signInPath: plain login everywhere on web/PWA
  const bridge = read("components/NativeBridge.tsx");
  assert.match(bridge, /pwaBounce\(path, !!user\)/);
});

// ------------------------------------------------------------ client flow
test("client: subscription save carries the auth header, key comes from the API", () => {
  const c = read("lib/web-notifications.ts");
  assert.match(c, /Authorization: `Bearer \$\{await user\.getIdToken\(\)\}`/);
  assert.match(c, /fetch\("\/api\/web-push", \{ headers: await authHeaders\(user\) \}\)/); // GET public key
  assert.match(c, /method: "POST",\s*\n\s*headers: await authHeaders\(user\)/); // POST subscription
  assert.match(c, /NEXT_PUBLIC_VAPID_PUBLIC_KEY/); // optional override only
  assert.match(c, /pushManager\.subscribe\(\{\s*\n\s*userVisibleOnly: true/);
});

test("client: permission is requested only on an explicit tap, never on open", () => {
  const c = read("lib/web-notifications.ts");
  const guard = c.indexOf("if (!opts.requestPermission) return false;");
  const ask = c.indexOf("Notification.requestPermission()");
  assert.ok(guard > -1 && ask > guard, "requestPermission must sit behind the opt-in guard");

  const bridge = read("components/NativeBridge.tsx");
  assert.ok(!bridge.includes("Notification.requestPermission"), "NativeBridge must never prompt on open");
  assert.ok(!bridge.includes("requestPermission: true"), "NativeBridge must never prompt on open");
  assert.match(bridge, /enableWebPush\(user\)/); // silent re-subscribe only
  assert.match(bridge, /registerServiceWorker\(\)/);

  const settings = read("components/settings/sections2.tsx");
  assert.match(settings, /Turn on notifications/);
  assert.match(settings, /enableWebPush\(user, \{ requestPermission: true \}\)/);
  assert.match(settings, /Add AgenticVenus to your Home Screen first/); // iOS hint
  assert.match(settings, /iOS 16\.4 or newer/);
  for (const s of ['push === "on"', 'push === "off"', 'push === "blocked"', 'push === "unsupported"']) {
    assert.ok(settings.includes(s), `settings shows status ${s}`);
  }

  const prompt = read("components/pwa/NotificationPrompt.tsx");
  assert.match(prompt, /SETTLE_MS = 60_000/); // after settling, not on open
  assert.match(prompt, /av:notify-prompt-dismissed/); // dismiss persists
  assert.match(prompt, /enableWebPush\(user, \{ requestPermission: true \}\)/);
  assert.match(prompt, /Add to Home Screen/);
});

test("server sending: buddy name/avatar/chat deep link ride the web push", () => {
  const push = read("lib/push-server.ts");
  assert.match(push, /buildNotification\(\{ text, chatId, site: SITE_URL, buddyName: buddy\.name, buddyColor: buddy\.color/);
  assert.match(push, /webPushToOwner\(uid, n\)/);
  const server = read("lib/web-push-server.ts");
  assert.match(server, /title: n\.title, body: n\.body, avatarUrl: n\.avatarUrl, badgeUrl: n\.badgeUrl/);
  assert.match(server, /url: n\.url, chatId: n\.data\.chatId, buddyName: n\.data\.buddyName/);
});

// ------------------------------------------------------------ service worker
function loadWorker(overrides = {}) {
  const handlers = {};
  const calls = { notifications: [], badges: [], deleted: [], claimed: 0, skipped: 0, posted: [], navigated: [], focused: 0, opened: [] };
  const shellCache = {
    added: [],
    async add(u) { this.added.push(u); },
    async put() {},
    async match(u) { return u === "/offline.html" ? { offline: true } : undefined; },
  };
  const sandbox = {
    console, URL, Response, Promise, JSON,
    location: { origin: "https://www.agenticvnus.xyz" },
    navigator: {
      setAppBadge: async (n) => { calls.badges.push(n); },
      clearAppBadge: async () => { calls.badges.push(0); },
    },
    caches: {
      open: async () => shellCache,
      keys: async () => ["av-shell-v1", "av-shell-v2", "av-static-v2", "av-shell-v3", "av-static-v3", "other"],
      delete: async (n) => { calls.deleted.push(n); return true; },
    },
    clients: {
      claim: async () => { calls.claimed++; },
      matchAll: async () => overrides.clients ?? [],
      openWindow: async (u) => { calls.opened.push(u); },
    },
    registration: {
      showNotification: async (title, opts) => { calls.notifications.push({ title, opts }); },
      pushManager: {
        subscribe: async (opts) => {
          calls.resubscribedWith = opts;
          return { toJSON: () => ({ endpoint: "https://push.example/new", keys: { p256dh: "a", auth: "b" } }) };
        },
      },
    },
    fetch: overrides.fetch ?? (async () => { throw new Error("offline"); }),
    skipWaiting: () => { calls.skipped++; },
    addEventListener: (name, fn) => { handlers[name] = fn; },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("public/sw.js"), sandbox);
  const fire = async (name, event = {}) => {
    let waited;
    handlers[name]({ waitUntil: (p) => { waited = p; }, ...event });
    await waited;
  };
  return { handlers, calls, shellCache, fire };
}

test("sw: install precaches the shell; activate deletes old caches and claims", async () => {
  const w = loadWorker();
  await w.fire("install");
  for (const u of ["/offline.html", "/logo.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png"]) {
    assert.ok(w.shellCache.added.includes(u), `precaches ${u}`);
  }
  await w.fire("activate");
  assert.deepEqual(w.calls.deleted.sort(), ["av-shell-v1", "av-shell-v2", "av-static-v2", "other"]);
  assert.equal(w.calls.claimed, 1);
  await w.fire("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(w.calls.skipped, 1);
});

test("sw: push shows buddy avatar/title/deep link and sets the app badge", async () => {
  const w = loadWorker();
  await w.fire("push", {
    data: { json: () => ({ title: "Inbox Manager", body: "3 invoices", avatarUrl: "https://x/avatar.png", badgeUrl: "https://x/logo.png", url: "/dashboard?chat=abc", chatId: "abc" }) },
  });
  assert.equal(w.calls.notifications.length, 1);
  const n = w.calls.notifications[0];
  assert.equal(n.title, "Inbox Manager");
  assert.equal(n.opts.icon, "https://x/avatar.png");
  assert.equal(n.opts.badge, "https://x/logo.png");
  assert.equal(n.opts.tag, "venus-abc");
  assert.equal(n.opts.data.url, "/dashboard?chat=abc");
  assert.deepEqual(w.calls.badges, [1]);
});

test("sw: notification click focuses the app and navigates to the right chat", async () => {
  const client = {
    url: "https://www.agenticvnus.xyz/dashboard",
    navigate: async (u) => { w.calls.navigated.push(u); },
    focus: async () => { w.calls.focused++; },
  };
  const w = loadWorker({ clients: [client] });
  await w.fire("notificationclick", {
    notification: { close() {}, data: { url: "/dashboard?chat=xyz" } },
  });
  assert.deepEqual(w.calls.navigated, ["https://www.agenticvnus.xyz/dashboard?chat=xyz"]);
  assert.equal(w.calls.focused, 1);
  assert.deepEqual(w.calls.badges, [0]); // badge cleared on open
  assert.deepEqual(w.calls.opened, []);
});

test("sw: offline navigation falls back to the offline page; /api never cached", async () => {
  const w = loadWorker();
  let result;
  w.handlers.fetch({
    request: { method: "GET", mode: "navigate", url: "https://www.agenticvnus.xyz/dashboard" },
    respondWith: (p) => { result = p; },
  });
  assert.deepEqual(await result, { offline: true });

  let apiTouched = false;
  w.handlers.fetch({
    request: { method: "GET", mode: "cors", url: "https://www.agenticvnus.xyz/api/web-push" },
    respondWith: () => { apiTouched = true; },
  });
  assert.equal(apiTouched, false);
});

test("sw: pushsubscriptionchange re-subscribes and hands the endpoint to the page", async () => {
  const page = { postMessage: (m) => w.calls.posted.push(m) };
  const w = loadWorker({ clients: [page] });
  await w.fire("pushsubscriptionchange", {
    oldSubscription: { options: { applicationServerKey: new ArrayBuffer(65) } },
    newSubscription: null,
  });
  assert.equal(w.calls.resubscribedWith.userVisibleOnly, true);
  assert.equal(w.calls.posted.length, 1);
  assert.equal(w.calls.posted[0].type, "av:push-subscription-changed");
  assert.equal(w.calls.posted[0].subscription.endpoint, "https://push.example/new");
});
