// Always-on agent state, pure logic. The work itself already runs server-side
// (server runs in Firestore slices, browser jobs inside the cloud computer,
// missions/routines on the scheduler). This file is the honest bookkeeping around
// it: what state to show when the owner comes back, when a turn interrupted by
// closing the app should resume, when to push, and Stop meaning stop at once.
//
// Boundary, stated plainly: a chat turn that never reached the server (the app was
// closed in the first second, before the start call landed) cannot run while the
// app is closed — there is nothing on the server to run. It is persisted here and
// resumed automatically on reopen with the same request id, so it is never lost
// and never doubled. Everything that reached the server keeps running.

export type AlwaysOnState = "working" | "waiting_for_you" | "done" | "stopped" | "problem" | "idle";

export const STATE_LABEL: Record<AlwaysOnState, string> = {
  working: "Working — you can close the app, it keeps going",
  waiting_for_you: "Waiting for you",
  done: "Done",
  stopped: "Stopped",
  problem: "Stopped with a problem",
  idle: "",
};

/** Server run / browser job / mission status -> the one honest state the owner sees. */
export function mapRunState(input: {
  status?: string | null;
  pending?: unknown;
  stopRequested?: boolean;
}): AlwaysOnState {
  const s = String(input.status ?? "").toLowerCase();
  if (input.stopRequested && (s === "running" || s === "queued" || s === "paused")) return "stopped";
  if (s === "paused" || s === "needs_approval" || s === "waiting_call" || input.pending) {
    if (s === "done" || s === "stopped" || s === "error") return mapRunState({ status: s });
    return "waiting_for_you";
  }
  if (s === "running" || s === "queued" || s === "setup" || s === "started" || s === "budget") return "working";
  if (s === "done" || s === "finished" || s === "ok") return "done";
  if (s === "stopped" || s === "cancelled" || s === "canceled") return "stopped";
  if (s === "error" || s === "failed") return "problem";
  return "idle";
}

export function isLiveState(s: AlwaysOnState): boolean {
  return s === "working" || s === "waiting_for_you";
}

/** One plain progress line: state, step budget and elapsed time. No fake percentages. */
export function progressLine(input: {
  state: AlwaysOnState;
  step?: number;
  maxSteps?: number;
  startedAt?: number;
  now?: number;
  label?: string;
}): string {
  const parts: string[] = [];
  if (input.label) parts.push(input.label);
  else if (STATE_LABEL[input.state]) parts.push(STATE_LABEL[input.state]);
  if (typeof input.step === "number" && input.step > 0) {
    parts.push(input.maxSteps ? `step ${input.step} of ${input.maxSteps}` : `step ${input.step}`);
  }
  if (typeof input.startedAt === "number") {
    const ms = Math.max(0, (input.now ?? Date.now()) - input.startedAt);
    const s = Math.floor(ms / 1000);
    parts.push(s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
  }
  return parts.join(" · ");
}

/* ------------------------------------------------------- interrupted turns */

export const PENDING_TURN_KEY = "venus.pendingTurn.v2";
export const PENDING_TURN_TTL_MS = 24 * 3600_000; // closing the app overnight still resumes

export type PendingTurn = { chatId: string; text: string; at: number; requestId: string };

export function serializePendingTurn(t: PendingTurn): string {
  return JSON.stringify({ chatId: t.chatId, text: String(t.text).slice(0, 4000), at: t.at, requestId: t.requestId });
}

export function parsePendingTurn(raw: string | null | undefined, now = Date.now()): PendingTurn | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingTurn>;
    if (!p.chatId || !p.text || !p.requestId || typeof p.at !== "number") return null;
    if (now - p.at > PENDING_TURN_TTL_MS || p.at > now + 60_000) return null;
    return { chatId: String(p.chatId), text: String(p.text), at: p.at, requestId: String(p.requestId) };
  } catch { return null; }
}

export type ResumeDecision =
  | { action: "resume_server"; reason: string }
  | { action: "already_running"; reason: string }
  | { action: "already_answered"; reason: string }
  | { action: "drop"; reason: string };

/**
 * On reopen: what to do with a turn that was in flight when the app closed?
 * - a server run / browser job is already live for it: show its progress, start nothing
 * - the answer already arrived: drop the marker
 * - otherwise hand it to the server now, with the SAME request id (idempotent)
 */
export function resumeDecision(input: {
  pending: PendingTurn | null;
  lastMessageRole?: string;
  lastMessageAt?: number;
  serverRunActive?: boolean;
  browserJobRunning?: boolean;
}): ResumeDecision {
  const p = input.pending;
  if (!p) return { action: "drop", reason: "nothing was in flight" };
  if (input.serverRunActive || input.browserJobRunning) {
    return { action: "already_running", reason: "the work kept running on the server while you were away" };
  }
  if (input.lastMessageRole === "assistant" && (input.lastMessageAt ?? 0) >= p.at - 10_000) {
    return { action: "already_answered", reason: "the answer already arrived" };
  }
  if (input.lastMessageRole !== "user" || (input.lastMessageAt ?? 0) < p.at - 10_000) {
    return { action: "drop", reason: "the conversation has moved on" };
  }
  return { action: "resume_server", reason: "resumed on the server — it picks up where it left off" };
}

/* ------------------------------------------------------------ push + stop */

/** Push once when work finishes or starts needing the owner; never for every step. */
export function notifyDecision(prev: AlwaysOnState, next: AlwaysOnState): "done" | "needs_you" | "problem" | null {
  if (prev === next) return null;
  if (next === "done" && isLiveState(prev)) return "done";
  if (next === "waiting_for_you" && prev !== "waiting_for_you") return "needs_you";
  if (next === "problem" && isLiveState(prev)) return "problem";
  return null;
}

/**
 * Stop is immediate on screen even while the server is still winding the current
 * step down: the bar says Stopped and no new step lines are accepted after it.
 * (The iPad bug: Stop was tapped and the steps bar kept moving.)
 */
export type StopGate = { stoppedAt: number | null };
export const newStopGate = (): StopGate => ({ stoppedAt: null });
export function pressStop(gate: StopGate, now = Date.now()): StopGate {
  return gate.stoppedAt ? gate : { stoppedAt: now };
}
export function acceptStepLine(gate: StopGate, lineAt = Date.now()): boolean {
  return !gate.stoppedAt || lineAt <= gate.stoppedAt;
}
export function stopLabel(gate: StopGate): string {
  return gate.stoppedAt ? "Stopped" : "";
}

/** A browser job nobody is watching: heartbeat older than this -> the server watcher owns it. */
export const HEARTBEAT_STALE_MS = 90_000;
export function heartbeatStale(hb: number | undefined | null, now = Date.now()): boolean {
  return !hb || now - hb > HEARTBEAT_STALE_MS;
}

/** Persisted progress record written on the job doc, so any device can show it on return. */
export type ProgressRecord = {
  state: AlwaysOnState;
  step: number;
  maxSteps: number;
  label: string;
  updatedAt: number;
  startedAt: number;
};

export function progressRecord(input: {
  status?: string | null;
  pending?: unknown;
  step?: number;
  maxSteps?: number;
  startedAt?: number;
  now?: number;
  label?: string;
}): ProgressRecord {
  const now = input.now ?? Date.now();
  const state = mapRunState({ status: input.status, pending: input.pending });
  return {
    state,
    step: Math.max(0, Math.floor(input.step ?? 0)),
    maxSteps: Math.max(0, Math.floor(input.maxSteps ?? 0)),
    label: progressLine({ state, step: input.step, maxSteps: input.maxSteps, startedAt: input.startedAt, now, label: input.label }),
    updatedAt: now,
    startedAt: input.startedAt ?? now,
  };
}
