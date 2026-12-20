import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("phone header: one Browser button only, like the website", () => {
  const h = read("components/dashboard/ChatHeader.tsx");
  // mobile forces the single browser ("pc") orb, whatever was saved
  assert.match(h, /const headerKeys = isMobile \? \["pc"\] : savedHeaderKeys;/);
  // it is the same orb, same place, toggling the same browser panel
  assert.match(h, /\{ key: "pc", label: pcLabel, icon: <Globe size=\{22\} \/>, dot: hasComputer && !pcPaused \? "bg-emerald-400" : undefined, pressed: pcOpen, onClick: onPc \}/);
  assert.match(h, /headerKeys\.map/);
  // routines / connectors are not lost: every tool still answers venus:tool
  assert.match(h, /\{ key: "routines", label: "Routines"/);
  assert.match(h, /\{ key: "connectors", label: "Connectors"/);
  assert.match(h, /window\.addEventListener\("venus:tool", on\)/);
});

test("tablet/PC header unchanged: saved buttons, default three", () => {
  const prefs = read("lib/header-prefs.ts");
  assert.match(prefs, /DEFAULT_HEADER = \["pc", "routines", "connectors"\]/);
  assert.match(prefs, /MAX_HEADER_BUTTONS = 3/);
  const h = read("components/dashboard/ChatHeader.tsx");
  assert.match(h, /const savedHeaderKeys = useHeaderButtons\(\);/);
});

test("phone island reserves room for two orbs only, name keeps the rest", () => {
  const css = read("components/dashboard/workspace.css");
  assert.match(css, /@media \(max-width: 767px\) \{ \.vw-island \{ max-width: calc\(100% - 140px\); \} \}/);
  assert.match(css, /@media \(max-width: 430px\) \{ \.vw-island \{ max-width: calc\(100% - 128px\);/);
  assert.ok(!css.includes("calc(100% - 236px)"), "old three-orb reserve is gone");
});
