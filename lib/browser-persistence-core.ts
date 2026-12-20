// Pure rules for the persistent cloud browser: when to pause, what a start should cost,
// and the English status labels the panel shows. No I/O here; lib/e2b-server.ts does the work.

export const DEFAULT_IDLE_PAUSE_MINUTES = 5;

export function idlePauseMinutes(envValue: string | undefined): number {
  const n = Number(envValue);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_IDLE_PAUSE_MINUTES;
  return Math.min(240, Math.max(2, Math.round(n)));
}

/** A paused browser is free; credits run only while it is awake. */
export function browserStatusLabel(state: "none" | "awake" | "paused"): string {
  if (state === "paused") return "Paused · saved · no credits used";
  if (state === "awake") return "Awake · credits in use";
  return "Browser (not opened yet)";
}

/**
 * Credit maths at E2B list rates ($0.000014/vCPU-second + $0.0000045/GiB-second).
 * Default browser: 2 vCPU + 2 GiB. Returns the cost of the awake seconds only;
 * paused time is always $0, which is the whole point of pause/resume.
 */
export function awakeCostUsd(awakeSeconds: number, vCpu = 2, gib = 2): number {
  const perSecond = vCpu * 0.000014 + gib * 0.0000045;
  return Math.max(0, awakeSeconds) * perSecond;
}

/** Expected start: first-ever creation vs waking the saved browser. */
export function expectedStartSeconds(kind: "first" | "resume" | "awake", templateConfigured: boolean): { min: number; max: number; note: string } {
  if (kind === "awake") return { min: 0, max: 1, note: "Already awake: work starts at once." };
  if (kind === "resume") return { min: 1, max: 4, note: "Waking the saved browser: tabs and logins are still there." };
  return templateConfigured
    ? { min: 2, max: 8, note: "First start from the prebuilt browser template." }
    : { min: 60, max: 180, note: "First start without the template installs Chrome once. Build the template to remove this." };
}

/** Never kill on idle: pause keeps memory, files, tabs and logins; kill loses them. */
export function idleAction(idleMs: number, idlePauseMs: number, jobRunning: boolean): "keep-awake" | "pause" {
  if (jobRunning) return "keep-awake";
  return idleMs >= idlePauseMs ? "pause" : "keep-awake";
}
