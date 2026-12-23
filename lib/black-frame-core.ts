// Black live-view guard. The noVNC iframe can LOAD successfully and still
// paint pure black inside (display asleep, compositor not painting, stream
// stalled after resume) — an onLoad check can never see that. So the picture
// itself is sampled: black for more than ~2s switches to screenshot polling
// (never a black box), wakes the display, reconnects the stream, and only
// returns to live when a real picture is confirmed. Pure + tested.

export type FrameVerdict = "picture" | "black" | "unknown";

/** Sample RGBA pixels (canvas ImageData.data or any stride-4 buffer). */
export function frameVerdict(pixels: ArrayLike<number>, opts: { darkBelow?: number; blackRatio?: number } = {}): FrameVerdict {
  const darkBelow = opts.darkBelow ?? 18; // per-channel brightness considered black
  const blackRatio = opts.blackRatio ?? 0.985;
  const total = Math.floor(pixels.length / 4);
  if (total < 16) return "unknown";
  let black = 0;
  let sampled = 0;
  const step = Math.max(1, Math.floor(total / 4000)); // sample at most ~4000 pixels
  for (let i = 0; i < total; i += step) {
    const o = i * 4;
    sampled++;
    if (pixels[o] <= darkBelow && pixels[o + 1] <= darkBelow && pixels[o + 2] <= darkBelow) black++;
  }
  return sampled && black / sampled >= blackRatio ? "black" : "picture";
}

export type LiveViewState = "loading" | "live" | "fallback" | "unavailable";
export type LiveViewEvent =
  | { type: "frame-loaded"; at: number }
  | { type: "probe"; verdict: FrameVerdict; at: number }
  | { type: "retry"; at: number };

export type LiveViewMachine = { state: LiveViewState; blackSince: number | null; reconnects: number };

export const BLACK_TOLERANCE_MS = 2000;
export const MAX_RECONNECTS = 3;

export const initialLiveView = (): LiveViewMachine => ({ state: "loading", blackSince: null, reconnects: 0 });

/**
 * loading -> live on first real picture.
 * live/loading + black past tolerance -> fallback (screenshot polling +
 * reconnect the stream). fallback + picture -> live. fallback + black after
 * MAX_RECONNECTS -> unavailable (honest status + retry button, never black).
 */
export function liveViewStep(m: LiveViewMachine, e: LiveViewEvent): LiveViewMachine {
  if (e.type === "retry") return { state: "loading", blackSince: null, reconnects: 0 };
  if (e.type === "frame-loaded") return m.state === "loading" ? { ...m, state: "live" } : m;
  // probe
  if (e.verdict === "picture") return { state: "live", blackSince: null, reconnects: 0 };
  if (e.verdict === "unknown") return m;
  const blackSince = m.blackSince ?? e.at;
  if (e.at - blackSince < BLACK_TOLERANCE_MS) return { ...m, blackSince };
  if (m.state !== "fallback" && m.state !== "unavailable") {
    return { state: "fallback", blackSince, reconnects: m.reconnects + 1 };
  }
  if (m.reconnects >= MAX_RECONNECTS && e.at - blackSince > BLACK_TOLERANCE_MS * 4) {
    return { state: "unavailable", blackSince, reconnects: m.reconnects };
  }
  return { ...m, blackSince };
}

/** Cover-fit scale: fill the whole box (no letterbox waste on tablet). */
export function coverScale(boxW: number, boxH: number, screenW: number, screenH: number): number {
  if (boxW <= 0 || boxH <= 0 || screenW <= 0 || screenH <= 0) return 1;
  return Math.max(boxW / screenW, boxH / screenH);
}
