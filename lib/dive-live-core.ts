// Venus Dive live-screen core (pure, testable). The screen is watched as a
// continuous stream; only the newest frame is ever sent, and only when it
// changed meaningfully (or right before an action / on a redirect). Frames
// are never stored — this module only decides, it keeps no image data beyond
// the small grayscale sample the caller hands it for one comparison.

export type GraySample = { data: ArrayLike<number>; width: number; height: number };
export type ChangeBox = { x: number; y: number; w: number; h: number }; // 0..1000 space

export type FrameChange = {
  changed: boolean;
  /** Fraction of sampled pixels that changed (0..1). */
  ratio: number;
  /** Bounding box of the change in 0..1000 coordinates, or null. */
  box: ChangeBox | null;
};

/** Compare two same-size grayscale samples. Meaningful change = ratio >= threshold. */
export function frameChange(prev: GraySample | null, next: GraySample, threshold = 0.002, delta = 18): FrameChange {
  if (!prev || prev.width !== next.width || prev.height !== next.height || !next.width || !next.height) {
    return { changed: true, ratio: 1, box: null };
  }
  let changedPx = 0;
  let minX = next.width, minY = next.height, maxX = -1, maxY = -1;
  for (let y = 0; y < next.height; y++) {
    for (let x = 0; x < next.width; x++) {
      const i = y * next.width + x;
      if (Math.abs((prev.data[i] ?? 0) - (next.data[i] ?? 0)) > delta) {
        changedPx++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const ratio = changedPx / (next.width * next.height);
  const box = maxX < 0 ? null : {
    x: Math.round((minX / next.width) * 1000),
    y: Math.round((minY / next.height) * 1000),
    w: Math.max(1, Math.round(((maxX - minX + 1) / next.width) * 1000)),
    h: Math.max(1, Math.round(((maxY - minY + 1) / next.height) * 1000)),
  };
  return { changed: ratio >= threshold, ratio, box };
}

/**
 * Should this frame go to the model? Send the latest frame only on a
 * meaningful change, when forced (redirect / just before an action /
 * verification look after acting), or when nothing has been sent yet.
 * Unchanged frames are dropped — that is what keeps vision calls (and the
 * token pool) down while the stream keeps watching.
 */
export function shouldSendFrame(o: {
  change: FrameChange; force?: boolean; sentBefore?: boolean; msSinceLastSend?: number; heartbeatMs?: number;
}): boolean {
  if (o.force) return true;
  if (!o.sentBefore) return true;
  if (o.change.changed) return true;
  // A still screen is also an answer after acting, but not every frame:
  // one verification look per heartbeat at most.
  return (o.msSinceLastSend ?? 0) >= (o.heartbeatMs ?? 4000);
}

/**
 * Changed-region crop (0..1000) with padding, when the change is localised
 * enough that a crop is actually smaller than the full frame. Null = send
 * the full frame (change everywhere, or no box).
 */
export function cropForChange(box: ChangeBox | null, pad = 60): ChangeBox | null {
  if (!box) return null;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const w = Math.min(1000 - x, box.w + pad * 2);
  const h = Math.min(1000 - y, box.h + pad * 2);
  if (w * h >= 0.8 * 1000 * 1000) return null; // basically the whole screen
  return { x, y, w, h };
}

// ---------------- screen element map ----------------
// A text map of what is on screen (accessibility tree where the desktop
// bridge provides one, OCR/text extraction otherwise) lets the model aim at
// named elements and skip vision calls for text-only checks. This module
// normalises whatever the bridge/OCR hook returns; it never invents elements.
export type ScreenElement = { label: string; role?: string; x: number; y: number; w?: number; h?: number };

export function normaliseElementMap(raw: unknown, max = 60): ScreenElement[] {
  if (!Array.isArray(raw)) return [];
  const out: ScreenElement[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const label = String(e.label ?? e.name ?? e.text ?? "").trim().slice(0, 120);
    const x = Number(e.x), y = Number(e.y);
    if (!label || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < 0 || x > 1000 || y < 0 || y > 1000) continue;
    out.push({
      label,
      ...(typeof e.role === "string" && e.role ? { role: e.role.slice(0, 40) } : {}),
      x: Math.round(x), y: Math.round(y),
      ...(Number.isFinite(Number(e.w)) ? { w: Math.round(Number(e.w)) } : {}),
      ...(Number.isFinite(Number(e.h)) ? { h: Math.round(Number(e.h)) } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

/** Compact prompt lines for the element map (empty string when there is none). */
export function elementMapPrompt(elements: ScreenElement[]): string {
  if (!elements.length) return "";
  const lines = elements.slice(0, 40).map((e) => `- "${e.label}"${e.role ? ` (${e.role})` : ""} at ${e.x},${e.y}`);
  return `Screen elements (from the accessibility/text map — aim clicks at these coordinates):\n${lines.join("\n")}`;
}

/** Honest measured telemetry for the pill: real fps + real response ms, never a target. */
export function measuredFps(captureTimes: number[], now: number, windowMs = 3000): number {
  const recent = captureTimes.filter((t) => now - t <= windowMs);
  if (recent.length < 2) return 0;
  const span = Math.max(1, now - recent[0]);
  return Math.round(((recent.length - 1) / span) * 10000) / 10;
}
