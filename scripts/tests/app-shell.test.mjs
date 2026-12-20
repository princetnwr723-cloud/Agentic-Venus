import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeBounce, WEBSITE_ONLY_PATHS } from "../../lib/app-home.ts";
import { decideBack, registerBackHandler, runBackHandlers } from "../../lib/back-stack.ts";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// Prince: Android app me website landing page aa gaya.
test("app never shows the landing page", () => {
  for (const p of WEBSITE_ONLY_PATHS) {
    assert.equal(nativeBounce(p, true), "/m", p);
    assert.equal(nativeBounce(p, false), "/app-login", p);
  }
  assert.equal(nativeBounce("/m", true), null);
  assert.equal(nativeBounce("/dashboard", true), null);
  assert.equal(nativeBounce("/app-login", true), "/m");
  assert.equal(nativeBounce("/connectors", true), null);
  const bridge = read("../../components/NativeBridge.tsx");
  assert.match(bridge, /nativeBounce\(path, !!user\)/);
  const cap = read("../../mobile/capacitor.config.js");
  assert.match(cap, /\/app-login\?app=1/);
});

test("no auth redirect sends the app to the website home", () => {
  for (const f of ["app/dashboard/page.tsx", "app/connectors/page.tsx", "components/surfaces/SurfaceShell.tsx"]) {
    const src = read("../../" + f);
    assert.doesNotMatch(src, /router\.(replace|push)\("\/"\)/, f);
    assert.match(src, /signInPath\(\)/, f);
  }
});

// Prince: back karne par app website undo jaisa back hota hai.
test("back closes sheet/drawer first, then previous screen, then leaves", () => {
  assert.deepEqual(decideBack({ overlayOpen: true, history: ["/m"], signedIn: true }), { kind: "close-overlay" });
  assert.deepEqual(
    decideBack({ overlayOpen: false, history: ["/m", "/connectors"], signedIn: true }),
    { kind: "go", path: "/m" },
  );
  assert.deepEqual(decideBack({ overlayOpen: false, history: ["/m"], signedIn: true }), { kind: "leave-app" });
  // signed-in back never lands on landing/login history
  assert.deepEqual(
    decideBack({ overlayOpen: false, history: ["/", "/app-login", "/m"], signedIn: true }),
    { kind: "leave-app" },
  );
  assert.deepEqual(
    decideBack({ overlayOpen: false, history: ["/settings"], signedIn: true }),
    { kind: "go", path: "/m" },
  );
});

test("back handler stack closes topmost first", () => {
  const closed = [];
  const off1 = registerBackHandler(() => closed.push("drawer"));
  const off2 = registerBackHandler(() => closed.push("sheet"));
  assert.equal(runBackHandlers(), true);
  assert.deepEqual(closed, ["sheet"]);
  off2();
  assert.equal(runBackHandlers(), true);
  assert.deepEqual(closed, ["sheet", "drawer"]);
  off1();
  assert.equal(runBackHandlers(), false);
});

test("native back listener replaces WebView history behaviour", () => {
  const native = read("../../lib/native.ts");
  assert.match(native, /addListener\("backButton"/);
  assert.match(native, /minimizeApp/);
  const bridge = read("../../components/NativeBridge.tsx");
  assert.match(bridge, /initNativeBack/);
  assert.match(bridge, /runBackHandlers\(\)/);
});

// Prince tablet: model sheet ke neeche templates ghus rahe, drawer se sheet aadha kata.
test("model sheet portals to body above templates and drawer", () => {
  const sheet = read("../../components/ui/GlassSheet.tsx");
  assert.match(sheet, /createPortal\(/);
  assert.match(sheet, /document\.body/);
  assert.match(sheet, /z-\[120\]/);
  assert.match(sheet, /registerBackHandler\(onClose\)/);
  const sidebar = read("../../components/dashboard/Sidebar.tsx");
  assert.match(sidebar, /registerBackHandler\(closeDrawer\)/);
});
