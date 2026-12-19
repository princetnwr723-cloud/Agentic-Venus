/**
 * Real-feeling vibration for hold / reaction / swipe.
 * Native app: Capacitor Haptics impact when the plugin is present.
 * Android web: navigator.vibrate with a short, firm pattern.
 * iOS Safari has no vibrate API at all, so there the caller pairs this with
 * a visual pop (the bubble scales) — that is the best the web allows there.
 */
export type HapticKind = "hold" | "reaction" | "swipe";

export const HAPTIC_PATTERNS: Record<HapticKind, number[]> = {
  hold: [20], // one firm buzz the moment the hold menu opens, like a real phone
  reaction: [10], // light tick when an emoji lands
  swipe: [12], // tick when swipe-to-reply triggers
};

export function haptic(kind: HapticKind): void {
  try {
    const cap = (window as unknown as { Capacitor?: { Plugins?: { Haptics?: { impact?: (o: { style: string }) => void } } } }).Capacitor;
    const impact = cap?.Plugins?.Haptics?.impact;
    if (impact) { impact({ style: kind === "hold" ? "MEDIUM" : "LIGHT" }); return; }
  } catch { /* fall through to vibrate */ }
  try { navigator.vibrate?.(HAPTIC_PATTERNS[kind]); } catch { /* no haptics on this device */ }
}
