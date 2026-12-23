import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// Prince's Android bug: keyboard opened, message box hid behind it.
test("viewport asks Android Chrome to resize the page for the keyboard", () => {
  assert.match(read("../../app/layout.tsx"), /interactiveWidget: "resizes-content"/);
});

test("visual viewport size is published and the shell uses it", () => {
  const kv = read("../../components/KeyboardViewport.tsx");
  assert.match(kv, /visualViewport/);
  assert.match(kv, /--av-vvh/);
  assert.doesNotMatch(kv, /setProperty\("--av-vvtop"/); // 23 Dec: shifting shell top blurred the password box + shook
  assert.match(read("../../app/layout.tsx"), /<KeyboardViewport \/>/);
  const css = read("../../app/mobile.css");
  assert.match(css, /\.av-app-shell \{[^}]*height: var\(--av-vvh, 100dvh\)/s);
  assert.match(css, /\.av-app-shell \{[^}]*top: 0;/s);
  assert.match(read("../../app/dashboard/page.tsx"), /av-app-shell/);
});

test("Android app WebView resizes for the keyboard", () => {
  assert.match(read("../../mobile/scripts/prepare-android.mjs"), /windowSoftInputMode="adjustResize"/);
});
