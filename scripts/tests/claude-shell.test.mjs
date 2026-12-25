import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

// Prince, 25 Dec: PC + Android feel like a real app (Claude-like). Nobody
// should be able to tell there is web inside; instant chat on open.

test("PC opens straight into chat or its own login, never the landing/panel", () => {
  const main = read("desktop/main.js");
  assert.match(main, /CHAT_URL = APP_URL \+ "\/dashboard"/);
  assert.match(main, /LOGIN_URL = APP_URL \+ "\/app-login"/);
  assert.match(main, /if \(sess\.signedIn\) await afterLogin\(null\)/);
  assert.match(main, /else openMain\(LOGIN_URL\)/);
  assert.doesNotMatch(main, /openMain\(APP_URL\)/);
  assert.doesNotMatch(main, /afterLogin\(null\)\.catch\(\(\) => \{\}\); openPanel/);
  const dl = read("app/desktop-login/page.tsx");
  assert.match(dl, /replace\("\/dashboard"\)/);
  assert.doesNotMatch(dl, /replace\("\/"\)/);
});

test("PC first paint is the small orange buddy, once; reopening never reloads", () => {
  const main = read("desktop/main.js");
  assert.match(main, /renderer", "loader\.html"/);
  assert.match(main, /win\.on\("close", \(e\) => \{ if \(!quitting\)/);
  assert.match(main, /No reload, no loader again/);
  assert.match(main, /Menu\.setApplicationMenu\(null\)/);
  assert.match(main, /page-title-updated/);
  const loader = read("desktop/renderer/loader.html");
  assert.match(loader, /width:56px;height:56px/);
  assert.doesNotMatch(loader, /https?:\/\//);
});

test("PC notifications/voice allowed for the app origin only", () => {
  const main = read("desktop/main.js");
  assert.match(main, /APP_PERMISSIONS = new Set\(\["notifications", "media"/);
  assert.match(main, /isApp\(wc\.getURL\(\)\) && APP_PERMISSIONS\.has\(perm\)/);
});

test("web loader is small and first-only", () => {
  assert.match(read("components/BuddyLoader.tsx"), /width: 56px; height: 56px/);
  const loading = read("app/loading.tsx");
  assert.match(loading, /shownThisSession/);
  assert.match(loading, /typeof window !== "undefined"/);
});

test("Android splash/keyboard plugins are real and splash hides after paint", () => {
  const pkg = JSON.parse(read("mobile/package.json"));
  assert.ok(pkg.dependencies["@capacitor/splash-screen"]);
  assert.ok(pkg.dependencies["@capacitor/keyboard"]);
  assert.match(read("lib/native.ts"), /export async function hideSplash/);
  assert.match(read("components/NativeBridge.tsx"), /hideSplash\(\)/);
  assert.match(read("mobile/www/index.html"), /SplashScreen\.hide/);
  assert.match(read("mobile/www/index.html"), /app-login\?app=1/);
});

test("notification tap routes in-app, never a full reload", () => {
  const native = read("lib/native.ts");
  assert.doesNotMatch(native, /window\.location\.assign/);
  assert.match(native, /venus:push-url/);
  assert.match(read("components/NativeBridge.tsx"), /router\.push\(url\)/);
});

test("Android home is English-only and paints cached chats instantly", () => {
  const m = read("app/m/page.tsx");
  assert.doesNotMatch(m, /LanguageSwitcher/);
  assert.match(m, /readChatsCache\(user\.uid\)/);
  assert.match(m, /writeChatsCache\(user\.uid, l\)/);
});

test("login card comes first in chat, even in an empty chat; back closes profile", () => {
  const dash = read("app/dashboard/page.tsx");
  const cardAt = dash.indexOf("secure login card IN THE CHAT FIRST");
  const pillAt = dash.indexOf("only the small dark dots pill");
  assert.ok(cardAt > 0 && pillAt > cardAt, "login card before dots pill/docks");
  assert.match(dash, /A login card still comes first in the chat, even with no messages yet/);
  assert.match(read("components/dashboard/IdentityPanel.tsx"), /registerBackHandler\(onClose\)/);
});

test("trial onboarding says the model/key is the user's, cards stay minimal", () => {
  const gate = read("components/dashboard/TrialGate.tsx");
  assert.match(gate, /connect your own Claude or ChatGPT plan, or your own API key/);
  assert.match(gate, /\$1 for 3 days, then \$29\/mo/);
  assert.match(read("components/dashboard/FirstKeyGate.tsx"), /The model is always yours/);
});
