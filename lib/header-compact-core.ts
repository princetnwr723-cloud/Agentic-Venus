// Which chat-header buttons a viewport gets. Pure logic, no DOM, so the
// tablet rule is testable without a browser (scripts/tests/header-tablet).
//
// Phone (<768px) already shows ONE clean Browser orb. iPad used to fall
// into the PC bucket and show three orbs (Browser / Routines /
// Connectors); Prince asked for one button there too, like everywhere
// else. So "compact" now covers phone + tablet + narrow windows:
//
//   width <= 1279                       -> compact (iPad portrait/landscape,
//                                          split view, narrow PC window)
//   width <= 1366 and coarse / no hover -> compact (iPad Pro 12.9" landscape
//                                          is 1366 CSS px, touch-first)
//   otherwise                           -> PC: the saved header buttons,
//                                          exactly as the user chose them
//
// Compact viewports render a single orb (["pc"]) and ONLY that orb:
// Prince, 22 Dec — the one button everywhere is only the browser
// button. Tapping it opens the Browser directly (onPc) on phone and
// iPad alike; there is no menu behind it and routines/connectors are
// NOT inside it. They stay reachable where they already live outside
// the header (sidebar "Connect apps", island profile -> Routines /
// Access -> Connectors via "venus:tool").

export const HEADER_COMPACT_MAX_WIDTH = 1279;
export const HEADER_TOUCH_MAX_WIDTH = 1366;

/** matchMedia query matching isCompactHeaderViewport exactly. */
export const HEADER_COMPACT_QUERY =
  `(max-width: ${HEADER_COMPACT_MAX_WIDTH}px), ` +
  `(max-width: ${HEADER_TOUCH_MAX_WIDTH}px) and (pointer: coarse), ` +
  `(max-width: ${HEADER_TOUCH_MAX_WIDTH}px) and (hover: none)`;

export type HeaderViewport = {
  width: number;
  /** primary pointer is coarse (finger / stylus, e.g. iPad) */
  coarsePointer?: boolean;
  /** device cannot hover (touch-only) */
  hoverNone?: boolean;
};

export function isCompactHeaderViewport({ width, coarsePointer = false, hoverNone = false }: HeaderViewport): boolean {
  if (!Number.isFinite(width) || width <= 0) return false;
  if (width <= HEADER_COMPACT_MAX_WIDTH) return true;
  return width <= HEADER_TOUCH_MAX_WIDTH && (coarsePointer || hoverNone);
}

/**
 * Header orb keys for a viewport: compact gets the single Browser orb,
 * PC keeps the saved buttons untouched.
 */
export function headerKeysForViewport(viewport: HeaderViewport, savedKeys: string[]): string[] {
  return isCompactHeaderViewport(viewport) ? ["pc"] : [...savedKeys];
}

/** Same rule when the caller already knows compact-ness (the React hook). */
export function headerKeysForCompact(compact: boolean, savedKeys: string[]): string[] {
  return compact ? ["pc"] : [...savedKeys];
}

