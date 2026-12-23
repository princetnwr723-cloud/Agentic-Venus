// Prince's tablet photo, 21 Dec 2026: a group command opened the browser panel
// and crushed the chat into a ~90px one-letter-per-line column, member tabs and
// the status row overlapped. Root cause: split view started at 1024px and the
// panel width was a % of an unsized wrapper. These tests pin the fix.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const pc = src("components/dashboard/PcPanel.tsx");
const page = src("app/dashboard/page.tsx");
const css = src("components/dashboard/workspace.css");
const art = src("components/artifacts/ArtifactViewer.tsx");

test("browser panel overlays below 1280px, splits only at xl", () => {
  assert.match(pc, /max-xl:fixed max-xl:inset-x-0 max-xl:top-0/); // full overlay below xl, height follows visible area (keyboard)
  assert.match(pc, /max-xl:h-\[var\(--av-vvh,100dvh\)\]/);
  assert.match(pc, /xl:w-\[var\(--pc-w\)\]/);
  assert.doesNotMatch(pc, /max-lg:fixed/);
  assert.doesNotMatch(pc, /min\(46%, calc\(100% - 460px\)\)/); // indefinite-% width that crushed chat
});

test("split width is vw-based and always leaves chat >= 460px beside the 356px sidebar", () => {
  for (const w of [1280, 1366, 1440, 1680, 1920]) {
    const panel = Math.max(420, Math.min(0.42 * w, w - 816));
    const chat = w - 356 - panel;
    assert.ok(chat >= 460, `at ${w}px chat=${chat}`);
    assert.ok(panel >= 420, `at ${w}px panel=${panel}`);
  }
  assert.match(pc, /clamp\(420px, 42vw, calc\(100vw - 816px\)\)/);
});

test("overlay has a clear back-to-chat button", () => {
  assert.match(pc, /aria-label="Back to chat"/);
  assert.match(pc, /xl:hidden/);
});

test("member browser tabs live inside the panel, never in page flow", () => {
  assert.match(page, /headerSlot=\{activeGroup \? \(/);
  assert.match(pc, /\{headerSlot\}/);
  assert.match(css, /\.grp-browser-tabs \{[^}]*flex-wrap: nowrap/);
  assert.match(css, /\.grp-browser-tab \{[^}]*flex: 0 0 auto; max-width: 240px/);
  assert.match(css, /\.grp-browser-tab-name \{[^}]*text-overflow: ellipsis/);
});

test("working pill is in panel chrome, not over the page", () => {
  assert.doesNotMatch(pc, /pointer-events-none absolute left-3 top-3/);
  assert.match(pc, /is working/);
});

test("artifact dock uses the same overlay-below-1280 rule", () => {
  assert.match(art, /xl:static/);
  assert.doesNotMatch(art, /md:w-\[clamp\(420px,48vw,860px\)\]/);
});

test("chat text squeeze guard present", () => {
  assert.match(css, /\.vw-scroll p[^{]*\{ overflow-wrap: break-word; \}/);
});
