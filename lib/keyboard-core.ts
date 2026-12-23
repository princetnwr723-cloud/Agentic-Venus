/**
 * Tap-to-type rescue for iPad/iPhone (23 Dec 2026: "keyboard not coming
 * anywhere on iPad" — chat, login card, signup, search, settings).
 *
 * Two iOS behaviours conspire against web inputs:
 * 1. A box focused by code (autoFocus, .focus() after a menu opens) gets a
 *    caret but NO keyboard. Worse, tapping that already-focused box does not
 *    raise the keyboard either — the user is stuck until they tap away and
 *    back. The cure inside the tap handler: blur, then focus again.
 * 2. A tap can be swallowed before focus lands (gesture handlers, sheets,
 *    user-select:none ancestors). If the tapped box is not focused when the
 *    click arrives, focus it there — still inside the user's tap, which is
 *    what iOS requires before it will show the keyboard.
 *
 * Pure decision logic; components/KeyboardViewport.tsx wires it to the DOM.
 */

export type TapFocusInput = {
  /** input/textarea/select/contenteditable that can take typed text. */
  isTextField: boolean;
  disabledOrReadOnly: boolean;
  /** document.activeElement is already this box. */
  alreadyFocused: boolean;
  /** It was focused by code, not by the user's own tap on it. */
  programmaticFocus: boolean;
  /** Finger device (iPad/iPhone/Android). Desktop clicks never need this. */
  coarsePointer: boolean;
};

export type TapFocusAction = "none" | "focus" | "refocus";

export function tapFocusAction(i: TapFocusInput): TapFocusAction {
  if (!i.isTextField || i.disabledOrReadOnly || !i.coarsePointer) return "none";
  if (!i.alreadyFocused) return "focus"; // tap was swallowed: focus inside the tap
  if (i.programmaticFocus) return "refocus"; // caret but no keyboard: blur + focus raises it
  return "none"; // user tapped it themselves and it focused: keyboard is coming
}

/** Input types that never take typed text (no keyboard to rescue). */
const NON_TEXT_TYPES = new Set([
  "checkbox", "radio", "file", "button", "submit", "reset", "image",
  "range", "color", "hidden",
]);

export function isTextFieldTag(tagName: string, type: string, contentEditable: boolean): boolean {
  if (contentEditable) return true;
  if (tagName === "TEXTAREA" || tagName === "SELECT") return true;
  if (tagName === "INPUT") return !NON_TEXT_TYPES.has((type || "text").toLowerCase());
  return false;
}
