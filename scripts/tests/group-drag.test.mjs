// Drag-a-buddy pointer sequences (21 Dec 2026 night): simulated exactly as
// PC mouse, touch hold, grip drag, scroll, cancel and drop happen on device.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DRAG_HOLD_MS, dragCancel, dragMove, dragTick, dragUp, startDragSession,
} from "../../lib/group-drag-core.ts";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

test("PC: click-drag activates after 6px, moves, drops; plain click is a tap", () => {
  const s = startDragSession({ pointerType: "mouse", fromGrip: false, x: 100, y: 100, now: 0 });
  assert.equal(dragMove(s, 103, 102, 16).type, "none");
  assert.equal(dragMove(s, 112, 100, 32).type, "activate");
  assert.equal(dragMove(s, 100, 220, 48).type, "move");
  assert.deepEqual(dragUp(s, 100, 220), { type: "drop", x: 100, y: 220 });
  const c = startDragSession({ pointerType: "mouse", fromGrip: false, x: 100, y: 100, now: 0 });
  assert.equal(dragUp(c, 101, 100).type, "tap");
});

test("touch: hold lifts, then drag and drop; early release is a tap", () => {
  const s = startDragSession({ pointerType: "touch", fromGrip: false, x: 80, y: 200, now: 1000 });
  assert.equal(dragMove(s, 84, 206, 1100).type, "none"); // small drift tolerated
  assert.equal(dragTick(s, 1000 + DRAG_HOLD_MS - 1).type, "none");
  assert.equal(dragTick(s, 1000 + DRAG_HOLD_MS).type, "activate");
  assert.equal(dragMove(s, 80, 330, 1500).type, "move");
  assert.equal(dragUp(s, 80, 330).type, "drop");
  const t = startDragSession({ pointerType: "touch", fromGrip: false, x: 80, y: 200, now: 0 });
  assert.equal(dragUp(t, 80, 200).type, "tap");
});

test("touch: drifting before the hold hands the gesture back to scrolling", () => {
  const s = startDragSession({ pointerType: "touch", fromGrip: false, x: 80, y: 200, now: 0 });
  const a = dragMove(s, 82, 240, 120);
  assert.deepEqual(a, { type: "cancel", reason: "scroll" });
  assert.equal(dragUp(s, 82, 300).type, "none"); // never drops after scroll takeover
});

test("grip: touch and mouse drag immediately, no hold needed", () => {
  for (const pointerType of ["touch", "mouse", "pen"]) {
    const s = startDragSession({ pointerType, fromGrip: true, x: 300, y: 200, now: 0 });
    assert.equal(dragMove(s, 300, 206, 30).type, "activate", pointerType);
    assert.equal(dragUp(s, 300, 320).type, "drop", pointerType);
  }
});

test("cancel paths: Esc and OS takeover never drop", () => {
  const s = startDragSession({ pointerType: "mouse", fromGrip: false, x: 0, y: 0, now: 0 });
  dragMove(s, 40, 0, 16);
  assert.deepEqual(dragCancel(s, "escape"), { type: "cancel", reason: "escape" });
  assert.equal(dragUp(s, 40, 90).type, "none");
  const t = startDragSession({ pointerType: "touch", fromGrip: true, x: 0, y: 0, now: 0 });
  dragMove(t, 0, 40, 16);
  assert.deepEqual(dragCancel(t, "os"), { type: "cancel", reason: "os" });
});

test("wiring: scroll brake, no native image drag, drop read from refs", () => {
  const sidebar = src("components/dashboard/Sidebar.tsx");
  const css = src("components/dashboard/workspace.css");
  assert.match(css, /\.grp-grip \{[^}]*touch-action: none/);
  assert.match(css, /-webkit-user-drag: none/);
  assert.match(sidebar, /addEventListener\("touchmove", touchMove, \{ passive: false \}\)/);
  assert.match(sidebar, /addEventListener\("dragstart", noNativeDrag\)/);
  assert.match(sidebar, /onContextMenu=\{\(e\) => e\.preventDefault\(\)\}/);
  assert.match(sidebar, /setPointerCapture/);
  assert.match(sidebar, /data-grip/);
  // the old killer: side effect inside a state updater
  assert.doesNotMatch(sidebar, /setDrag\(\(cur\) => \{[^}]*onMergeChats/);
  // listeners are all removed in cleanup
  for (const ev of ["pointermove", "pointerup", "pointercancel", "keydown", "touchmove", "dragstart"]) {
    assert.match(sidebar, new RegExp(`removeEventListener\\("${ev}"`), ev);
  }
});
