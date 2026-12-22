import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  HEADER_COMPACT_QUERY,
  headerKeysForCompact,
  headerKeysForViewport,
  isCompactHeaderViewport,
} from "../../lib/header-compact-core.ts";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const SAVED = ["pc", "routines", "connectors"];

test("compact widths (phone + iPad) get ONE header button", () => {
  // phone
  assert.deepEqual(headerKeysForViewport({ width: 390 }, SAVED), ["pc"]);
  // iPad portrait / landscape / split view
  for (const width of [768, 820, 1024, 1180, 1279]) {
    assert.equal(isCompactHeaderViewport({ width }), true, `width ${width}`);
    assert.deepEqual(headerKeysForViewport({ width }, SAVED), ["pc"], `width ${width}`);
  }
  // iPad Pro 12.9" landscape is 1366 CSS px and touch-first
  assert.equal(isCompactHeaderViewport({ width: 1366, coarsePointer: true }), true);
  assert.equal(isCompactHeaderViewport({ width: 1366, hoverNone: true }), true);
  assert.deepEqual(headerKeysForViewport({ width: 1366, coarsePointer: true }, SAVED), ["pc"]);
  // a customised header collapses to the same single orb on iPad
  assert.deepEqual(headerKeysForViewport({ width: 1024 }, ["artifacts", "skills"]), ["pc"]);
});

test("PC keeps the saved header buttons exactly as chosen", () => {
  assert.equal(isCompactHeaderViewport({ width: 1280 }), false);
  assert.equal(isCompactHeaderViewport({ width: 1440 }), false);
  // 1366 with a mouse (fine pointer, can hover) is a PC, not an iPad
  assert.equal(isCompactHeaderViewport({ width: 1366 }), false);
  assert.deepEqual(headerKeysForViewport({ width: 1440 }, SAVED), SAVED);
  assert.deepEqual(headerKeysForViewport({ width: 1920 }, ["skills", "pc"]), ["skills", "pc"]);
  assert.deepEqual(headerKeysForCompact(false, SAVED), SAVED);
  assert.deepEqual(headerKeysForCompact(true, SAVED), ["pc"]);
  // the matchMedia query the hook uses says the same thing
  assert.match(HEADER_COMPACT_QUERY, /max-width: 1279px/);
  assert.match(HEADER_COMPACT_QUERY, /max-width: 1366px\) and \(pointer: coarse\)/);
});

test("compact header is ONLY the browser: no routines/connectors keys, ever", () => {
  // Prince, 22 Dec: the one button everywhere is only the browser
  // button; routines/connectors are NOT inside it (no menu at all).
  for (const saved of [SAVED, ["routines", "connectors"], ["artifacts", "skills"], []]) {
    assert.deepEqual(headerKeysForCompact(true, saved), ["pc"]);
    assert.ok(!headerKeysForCompact(true, saved).includes("routines"));
    assert.ok(!headerKeysForCompact(true, saved).includes("connectors"));
  }
  for (const width of [390, 768, 1024, 1279]) {
    assert.deepEqual(headerKeysForViewport({ width }, SAVED), ["pc"], `width ${width}`);
  }
  assert.deepEqual(headerKeysForViewport({ width: 1366, coarsePointer: true }, SAVED), ["pc"]);
  // the dead menu API is gone from the core module
  const core = read("lib/header-compact-core.ts");
  assert.ok(!core.includes("compactMenuKeys"), "compactMenuKeys removed");
  assert.ok(!core.includes("COMPACT_MENU_KEYS"), "COMPACT_MENU_KEYS removed");
});

test("ChatHeader: phone + iPad render the single browser orb, opening Browser directly", () => {
  const h = read("components/dashboard/ChatHeader.tsx");
  assert.match(h, /const isTablet = useIsTablet\(\);/);
  assert.match(h, /headerKeysForCompact\(isMobile \|\| isTablet, savedHeaderKeys\)/);
  // one render path for every viewport: headerKeys orbs, pc def = Globe + onPc
  assert.match(h, /headerKeys\.map/);
  assert.match(h, /\{ key: "pc", label: pcLabel, icon: <Globe size=\{22\} \/>, dot: hasComputer && !pcPaused \? "bg-emerald-400" : undefined, pressed: pcOpen, onClick: onPc \}/);
  // NO menu, NO chevron, nothing routines/connectors inside the button
  for (const dead of ["vw-header-menu", "vw-header-backdrop", "vw-orb-chev", "compactMenuKeys", "menuOpen", "ChevronDown", 'aria-haspopup="menu"', "Browser, routines and connectors"]) {
    assert.ok(!h.includes(dead), `dead menu code gone: ${dead}`);
  }
  // routines/connectors defs remain ONLY for PC saved buttons + venus:tool
  // (sidebar "Connect apps" / island profile), never rendered when compact
  assert.match(h, /\{ key: "routines", label: "Routines", icon: <Clock size=\{22\} \/>, dot: hasRoutines \? "bg-gold" : undefined, onClick: onRoutines \}/);
  assert.match(h, /\{ key: "connectors", label: "Connectors", icon: <Plug size=\{22\} \/>, dot: hasConnectors \? "bg-emerald-400" : undefined, onClick: onConnectors \}/);
  assert.match(h, /window\.addEventListener\("venus:tool", on\)/);
  // group members stay reachable: island cluster tap (onIdentity -> group
  // sheet in the dashboard page), so no extra header orb on tablet
  assert.match(h, /onClick=\{onIdentity\}[^>]*className="vw-island press"/);
  assert.match(h, /<GroupCluster members=\{groupMembers\}/);
  const page = read("app/dashboard/page.tsx");
  assert.match(page, /onIdentity=\{\(\) => \(activeGroup \? setGroupSheetOpen\(true\) : setIdentityOpen\(true\)\)\}/);
  // where routines/connectors live on iPad, outside the header:
  const sidebar = read("components/dashboard/Sidebar.tsx");
  assert.match(sidebar, /navigate\("\/connectors"\)[^>]*>\s*<Plug size=\{17\} \/> Connect apps/);
  const identity = read("components/dashboard/IdentityPanel.tsx");
  assert.match(identity, /\{ key: "connectors", label: "Connectors"/);
  assert.match(identity, /"Routines", "Schedule tasks it repeats"/);
});

test("hook is matchMedia-based and SSR-safe like useIsMobile", () => {
  const m = read("lib/mobile-ui.ts");
  assert.match(m, /export function useHeaderCompact\(\): boolean \{\s*return useMediaQuery\(HEADER_COMPACT_QUERY\);/);
  assert.match(m, /export function useIsTablet\(\): boolean \{[^}]*compact && !mobile/);
  assert.match(m, /window\.matchMedia\(query\)\.matches,\s*\(\) => false,/);
});

test("tablet CSS: island reserves room for two orbs, no menu CSS left", () => {
  const css = read("components/dashboard/workspace.css");
  assert.match(css, /@media \(min-width: 768px\) and \(max-width: 1279px\) \{ \.vw-island \{ max-width: min\(420px, calc\(100% - 160px\)\); \} \}/);
  assert.match(css, /max-width: 1366px\) and \(pointer: coarse\)/);
  assert.match(css, /\.vw-island-name \{ min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; \}/);
  for (const dead of [".vw-header-menu", ".vw-header-backdrop", ".vw-orb-chev", "vw-header-menu-in"]) {
    assert.ok(!css.includes(dead), `dead menu CSS gone: ${dead}`);
  }
});
