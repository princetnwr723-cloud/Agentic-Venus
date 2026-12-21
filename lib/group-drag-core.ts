// Drag-a-buddy-onto-a-buddy gesture rules (Prince, 21 Dec 2026 night).
// Pure state machine, no DOM: Sidebar feeds it real pointer events, tests
// feed it simulated sequences. It exists because the first version failed on
// every device: touch scrolling stole the gesture (touch-action: pan-y ->
// pointercancel), the buddy picture started a native image drag on PC, and
// the drop was read inside a React state updater. The rules here are the
// foolproof contract; Sidebar only renders what this returns.

export const DRAG_HOLD_MS = 300; // touch: press-and-hold lifts the buddy
export const DRAG_MOUSE_PX = 6; // mouse: move this far = dragging (click still opens)
export const DRAG_GRIP_PX = 4; // grip handle: drags almost immediately, touch or mouse
export const DRAG_DRIFT_PX = 16; // touch: drifting this far before the hold = it is a scroll

export type DragAction =
  | { type: "none" }
  | { type: "activate"; x: number; y: number }
  | { type: "move"; x: number; y: number }
  | { type: "drop"; x: number; y: number }
  | { type: "cancel"; reason: "scroll" | "escape" | "os" | "released-early" }
  | { type: "tap" };

export type DragSession = {
  pointerType: string;
  fromGrip: boolean;
  startX: number;
  startY: number;
  startAt: number;
  x: number;
  y: number;
  active: boolean;
  done: boolean;
};

export function startDragSession(opts: {
  pointerType: string;
  fromGrip: boolean;
  x: number;
  y: number;
  now: number;
}): DragSession {
  return {
    pointerType: opts.pointerType || "mouse",
    fromGrip: Boolean(opts.fromGrip),
    startX: opts.x,
    startY: opts.y,
    startAt: opts.now,
    x: opts.x,
    y: opts.y,
    active: false,
    done: false,
  };
}

const dist = (s: DragSession, x: number, y: number) => Math.hypot(x - s.startX, y - s.startY);

/** Timer tick while the finger is down: touch hold lifts the buddy. */
export function dragTick(s: DragSession, now: number): DragAction {
  if (s.done || s.active) return { type: "none" };
  if (s.pointerType === "mouse" || s.fromGrip) return { type: "none" };
  if (now - s.startAt >= DRAG_HOLD_MS) {
    s.active = true;
    return { type: "activate", x: s.x, y: s.y };
  }
  return { type: "none" };
}

export function dragMove(s: DragSession, x: number, y: number, now: number): DragAction {
  if (s.done) return { type: "none" };
  s.x = x;
  s.y = y;
  if (s.active) return { type: "move", x, y };
  const d = dist(s, x, y);
  if (s.fromGrip) {
    if (d > DRAG_GRIP_PX) {
      s.active = true;
      return { type: "activate", x, y };
    }
    return { type: "none" };
  }
  if (s.pointerType === "mouse") {
    if (d > DRAG_MOUSE_PX) {
      s.active = true;
      return { type: "activate", x, y };
    }
    return { type: "none" };
  }
  // touch on the row itself: hold first. Drifting before the hold means the
  // user is scrolling the list — hand the gesture back, never fight it.
  if (now - s.startAt >= DRAG_HOLD_MS) {
    s.active = true;
    return { type: "activate", x, y };
  }
  if (d > DRAG_DRIFT_PX) {
    s.done = true;
    return { type: "cancel", reason: "scroll" };
  }
  return { type: "none" };
}

export function dragUp(s: DragSession, x: number, y: number): DragAction {
  if (s.done) return { type: "none" };
  s.done = true;
  s.x = x;
  s.y = y;
  return s.active ? { type: "drop", x, y } : { type: "tap" };
}

export function dragCancel(s: DragSession, reason: "escape" | "os"): DragAction {
  if (s.done) return { type: "none" };
  s.done = true;
  return s.active ? { type: "cancel", reason } : { type: "cancel", reason: "released-early" };
}
