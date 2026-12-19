// Cloud-computer speed: the pure part. Frame buffering (latest frame wins), unchanged-frame
// detection, adaptive frame rate / settle time, the batch-action planner (with its safety
// allow-list), the redirect queue (latest instruction wins) and latency statistics.
// No network, no filesystem, no timers here (tested with node --test). The runner inside the
// E2B desktop (lib/pc-runner-script.ts) carries small inline copies of the hash, batch and
// redirect rules because it runs as a standalone script; keep the two in step.

export type SpeedMode = "fast" | "balanced";
export type SpeedProfile = { mode: SpeedMode; fps: number; settleMs: number };

/** Base profiles. Fast is the runner default: 5 fps capture, 300ms settle after a screen action. */
export const SPEED_PROFILES: Record<SpeedMode, SpeedProfile> = {
  fast: { mode: "fast", fps: 5, settleMs: 300 },
  balanced: { mode: "balanced", fps: 2, settleMs: 600 },
};

export function speedProfile(mode: unknown): SpeedProfile {
  return mode === "balanced" ? { ...SPEED_PROFILES.balanced } : { ...SPEED_PROFILES.fast };
}

/**
 * Adaptive rate: while the screen keeps changing, run at the profile rate. When frames stop
 * changing there is nothing new to look at, so drop the frame rate (and settle a little
 * longer) instead of burning captures and vision uploads on an identical picture.
 */
export function adaptiveSpeed(input: { mode?: unknown; unchangedStreak?: number } = {}): SpeedProfile {
  const base = speedProfile(input.mode);
  const streak = Math.max(0, Math.floor(Number(input.unchangedStreak) || 0));
  if (streak >= 6) return { mode: base.mode, fps: 1, settleMs: Math.max(base.settleMs, 600) };
  if (streak >= 3) return { mode: base.mode, fps: Math.min(base.fps, 2), settleMs: Math.max(base.settleMs, 450) };
  return base;
}

// ---------------------------------------------------------------- latest frame wins
/**
 * A one-slot frame buffer for live view / capture pipelines: a producer may push frames
 * faster than the consumer reads them, and only the newest frame matters. A frame that is
 * replaced before anyone took it is counted as dropped (stale), never queued.
 */
export class LatestFrameBuffer<T> {
  private frame: T | null = null;
  private frameAt = 0;
  dropped = 0;
  pushed = 0;
  taken = 0;

  push(frame: T, at: number = Date.now()): void {
    if (this.frame !== null) this.dropped++;
    this.frame = frame;
    this.frameAt = at;
    this.pushed++;
  }

  /** Take the latest frame (and clear the slot), or null when nothing is waiting. */
  take(): { frame: T; at: number } | null {
    if (this.frame === null) return null;
    const out = { frame: this.frame, at: this.frameAt };
    this.frame = null;
    this.taken++;
    return out;
  }

  peek(): T | null {
    return this.frame;
  }

  get pending(): boolean {
    return this.frame !== null;
  }

  clear(): void {
    this.frame = null;
  }
}

// ---------------------------------------------------------------- unchanged frames
/**
 * FNV-1a over the encoded frame bytes, with the byte length mixed in. Two captures of an
 * identical screen encode to identical JPEG bytes, so an equal hash means "do not upload
 * this picture to the vision model again". Accepts raw bytes or a base64/string payload.
 */
export function frameHash(data: Uint8Array | string): string {
  let h = 0x811c9dc5;
  const mix = (b: number) => {
    h ^= b & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  if (typeof data === "string") {
    for (let i = 0; i < data.length; i++) mix(data.charCodeAt(i));
    return "s" + data.length + "-" + h.toString(16);
  }
  for (let i = 0; i < data.length; i++) mix(data[i]);
  return "b" + data.length + "-" + h.toString(16);
}

export function isUnchanged(previousHash: string | null | undefined, nextHash: string | null | undefined): boolean {
  return Boolean(previousHash) && Boolean(nextHash) && previousHash === nextHash;
}

/** Tracks consecutive unchanged frames so callers can back off, then force a fresh look. */
export class UnchangedTracker {
  private lastHash = "";
  streak = 0;

  /** Returns true when this frame is identical to the previous one. */
  observe(hash: string): boolean {
    const same = isUnchanged(this.lastHash, hash);
    this.streak = same ? this.streak + 1 : 0;
    this.lastHash = hash || "";
    return same;
  }

  reset(): void {
    this.lastHash = "";
    this.streak = 0;
  }
}

// ---------------------------------------------------------------- batch planner
export const BATCH_MAX = 6;
/** The only action types allowed inside a batch: predictable, reversible screen steps. */
export const BATCH_ALLOWED = ["click", "double_click", "right_click", "type", "key", "scroll", "wait"] as const;
export type BatchActionType = (typeof BATCH_ALLOWED)[number];
export type BatchAction = { type: BatchActionType; [k: string]: unknown };

const BATCH_ALIASES: Record<string, BatchActionType> = {
  click: "click",
  double: "double_click",
  double_click: "double_click",
  right: "right_click",
  right_click: "right_click",
  type: "type",
  key: "key",
  scroll: "scroll",
  wait: "wait",
};

/** Action types that must never ride inside a batch: approvals, tools, shell, payments, logins. */
export const BATCH_FORBIDDEN = [
  "ask_user", "need_login", "login_with", "fill_card", "tool", "shell", "shell_check",
  "ensure", "browse", "page_text", "save_file", "open_url", "launch", "note", "done", "batch",
] as const;

export type BatchPlan = { ok: true; actions: BatchAction[] } | { ok: false; error: string; actions: [] };

const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/**
 * Validate a model-proposed batch before anything executes. All-or-nothing: one forbidden
 * or malformed step rejects the whole batch, so a batch can never smuggle an approval,
 * tool call, shell command, card fill or login past the per-action safety gates.
 */
export function planBatch(input: unknown): BatchPlan {
  const list = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { actions?: unknown }).actions)
      ? (input as { actions: unknown[] }).actions
      : null;
  if (!list) return { ok: false, error: "batch needs an actions array", actions: [] };
  if (!list.length) return { ok: false, error: "batch is empty", actions: [] };
  if (list.length > BATCH_MAX) return { ok: false, error: "batch has " + list.length + " actions, max is " + BATCH_MAX, actions: [] };

  const actions: BatchAction[] = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== "object") return { ok: false, error: "batch step " + (i + 1) + " is not an object", actions: [] };
    const a = raw as Record<string, unknown>;
    const named = String(a.type || "");
    const type = BATCH_ALIASES[named];
    if (!type) {
      return {
        ok: false,
        error: "batch step " + (i + 1) + " (" + (named || "no type") + ") is not allowed in a batch; only " + BATCH_ALLOWED.join("/") + " may be batched",
        actions: [],
      };
    }
    if ((type === "click" || type === "double_click" || type === "right_click" || type === "scroll") && (!finite(a.x) || !finite(a.y))) {
      return { ok: false, error: "batch step " + (i + 1) + " (" + type + ") needs numeric x and y", actions: [] };
    }
    if (type === "type" && typeof a.text !== "string") {
      return { ok: false, error: "batch step " + (i + 1) + " (type) needs text", actions: [] };
    }
    if (type === "key" && !String(a.keys || "").trim()) {
      return { ok: false, error: "batch step " + (i + 1) + " (key) needs keys", actions: [] };
    }
    const clean: BatchAction = { ...a, type };
    if (type === "type") clean.text = String(a.text).slice(0, 2000);
    if (type === "scroll") {
      clean.direction = a.direction === "up" ? "up" : "down";
      clean.amount = Math.min(Math.max(Number(a.amount) || 3, 1), 15);
    }
    if (type === "wait") clean.seconds = Math.min(Math.max(Number(a.seconds) || 1, 0), 5);
    actions.push(clean);
  }
  return { ok: true, actions };
}

// ---------------------------------------------------------------- redirect queue
/**
 * Mid-task redirects from the user. Latest instruction wins: a newer redirect replaces an
 * unconsumed older one (counted as superseded) instead of queueing behind it, because the
 * user is correcting course, not adding a second task.
 */
export class RedirectQueue {
  private current: { text: string; at: number } | null = null;
  superseded = 0;
  received = 0;

  /** Returns false for empty/blank instructions (ignored, current redirect kept). */
  push(text: unknown, at: number = Date.now()): boolean {
    const clean = String(text ?? "").trim().slice(0, 2000);
    if (!clean) return false;
    if (this.current) this.superseded++;
    this.current = { text: clean, at };
    this.received++;
    return true;
  }

  take(): { text: string; at: number } | null {
    const out = this.current;
    this.current = null;
    return out;
  }

  peek(): string {
    return this.current ? this.current.text : "";
  }

  get pending(): boolean {
    return this.current !== null;
  }

  clear(): void {
    this.current = null;
  }
}

// ---------------------------------------------------------------- latency stats
export type SpeedSample = { captureMs?: number; modelMs?: number; stepMs?: number; unchanged?: boolean };
export type SpeedSummary = {
  steps: number;
  unchanged: number;
  unchangedRate: number;
  avgCaptureMs: number;
  avgModelMs: number;
  avgStepMs: number;
  last: Required<SpeedSample> | null;
};

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);
const ms = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** Running per-step latency: capture, model round-trip and whole-step time, plus unchanged rate. */
export class LatencyStats {
  private samples: Required<SpeedSample>[] = [];

  record(sample: SpeedSample): Required<SpeedSample> {
    const s: Required<SpeedSample> = {
      captureMs: ms(sample.captureMs),
      modelMs: ms(sample.modelMs),
      stepMs: ms(sample.stepMs),
      unchanged: Boolean(sample.unchanged),
    };
    this.samples.push(s);
    return s;
  }

  summary(): SpeedSummary {
    const xs = this.samples;
    const unchanged = xs.filter((s) => s.unchanged).length;
    return {
      steps: xs.length,
      unchanged,
      unchangedRate: xs.length ? unchanged / xs.length : 0,
      avgCaptureMs: avg(xs.map((s) => s.captureMs)),
      avgModelMs: avg(xs.map((s) => s.modelMs)),
      avgStepMs: avg(xs.map((s) => s.stepMs)),
      last: xs.length ? { ...xs[xs.length - 1] } : null,
    };
  }

  reset(): void {
    this.samples = [];
  }
}

/** One-shot averages over a list of samples (same maths as LatencyStats). */
export function latencyAverages(samples: SpeedSample[]): SpeedSummary {
  const stats = new LatencyStats();
  for (const s of samples || []) stats.record(s);
  return stats.summary();
}
