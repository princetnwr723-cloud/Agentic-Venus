/** Pure gesture logic for chat messages: swipe-to-reply + long-press menu (Muse style). */

export const SWIPE_REPLY_THRESHOLD = 56; // px of horizontal drag that triggers reply
export const SWIPE_MAX = 88; // px the bubble may travel
export const LONG_PRESS_MS = 480;
export const LONG_PRESS_SLOP = 10; // px of movement that cancels a long-press

/** Bubble offset for a drag: only rightward, rubber-banded past the threshold. */
export function swipeOffset(dx: number): number {
  if (dx <= 0) return 0;
  if (dx <= SWIPE_REPLY_THRESHOLD) return dx;
  return Math.min(SWIPE_MAX, SWIPE_REPLY_THRESHOLD + (dx - SWIPE_REPLY_THRESHOLD) * 0.35);
}

export function swipeTriggersReply(dx: number): boolean {
  return dx >= SWIPE_REPLY_THRESHOLD;
}

/** Horizontal intent: clearly sideways, so vertical scrolling is never stolen. */
export function isHorizontalDrag(dx: number, dy: number): boolean {
  return dx > 12 && dx > Math.abs(dy) * 1.4;
}

export function longPressCancelled(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > LONG_PRESS_SLOP;
}

export type MenuActionId = "reply" | "copy" | "select" | "share" | "edit" | "retry" | "routine" | "good" | "bad";

/** Reaction bar shown above the lifted message on long-press, Muse style. */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"] as const;
export const MORE_REACTIONS = ["😍", "👏", "💯", "🤔", "👀", "🚀", "✅", "⭐", "😎", "🥳", "💪", "🙌"] as const;

/** Tap the same emoji again to remove the reaction; a different one replaces it. */
export function toggleReaction(current: string | undefined, picked: string): string | undefined {
  return current === picked ? undefined : picked;
}

/** Which actions the hold-menu shows for a message. Functionality is kept, only moved off the bubble. */
export function menuActions(opts: {
  role: "user" | "assistant";
  canReply: boolean;
  canRetry: boolean;
  canEdit: boolean;
  canRoutine: boolean;
  canFeedback: boolean;
}): MenuActionId[] {
  const out: MenuActionId[] = [];
  if (opts.canReply) out.push("reply");
  out.push("copy", "select", "share");
  if (opts.role === "user" && opts.canEdit) out.push("edit");
  if (opts.canRetry) out.push("retry");
  if (opts.role === "user" && opts.canRoutine) out.push("routine");
  if (opts.role === "assistant" && opts.canFeedback) out.push("good", "bad");
  return out;
}

/** Short preview used as the reply quote. */
export function replyPreview(text: string): string {
  return text.trim().replace(/\s+/g, " ").slice(0, 1200);
}

/**
 * Hold-menu layout, clamped to the viewport on both axes so the whole group
 * (emoji bar + lifted message + menu) always fits on a phone, never clipped
 * and never on the opposite side from the message. Heights are caps: the
 * lifted message and the menu scroll inside them when the content is tall.
 */
export function holdMenuLayout(viewportW: number, viewportH: number, mine: boolean) {
  const pad = 16; // breathing room from every screen edge
  const columnW = Math.max(260, Math.min(440, viewportW - pad * 2));
  // 8 reactions + the "+" button must fit inside the column on a 390px phone
  const emojiBtn = Math.max(28, Math.min(44, Math.floor((columnW - 52) / 8))); // 8 buttons + "+" + padding <= column
  const emojiBarW = emojiBtn * 8 + 36 + 16; // buttons + "+" + bar padding
  const menuW = Math.min(300, columnW);
  const columnLeft = (viewportW - columnW) / 2;
  const menuLeft = columnLeft + (mine ? columnW - menuW : 0); // anchored to the message's own side
  const emojiBarH = 60;
  const gaps = 24; // two 12px gaps between bar / message / menu
  const room = Math.max(300, viewportH - pad * 2 - emojiBarH - gaps);
  const liftedMaxH = Math.round(Math.min(260, Math.max(72, room * 0.34)));
  const menuMaxH = Math.round(room - liftedMaxH);
  return {
    pad, columnW, columnLeft, emojiBtn, emojiBarW, menuW, menuLeft,
    align: mine ? ("end" as const) : ("start" as const),
    emojiBarH, liftedMaxH, menuMaxH,
    totalMaxH: pad * 2 + emojiBarH + gaps + liftedMaxH + menuMaxH,
  };
}
