// CPU-saving rules (23 Dec 2026): the server is only woken when there is real
// work. Notifications are push-only (sent the moment they are needed), routine
// wake-ups are timed to the exact due moment via Firestore, and every safety
// refresh is slow + visible-only. Agent reply speed is untouched.

/** Next delay for a safety refresh: grows while nothing changes, capped. */
export function backoffDelayMs(attempt: number, baseMs = 5_000, capMs = 30_000): number {
  const n = Math.max(1, Math.floor(attempt) || 1);
  return Math.min(baseMs * n, capMs);
}

/** A background refresh may run only while the owner can actually see it. */
export function mayPoll(visibilityState: string): boolean {
  return visibilityState === "visible";
}

/** Milliseconds until the next enabled routine is due; null when none is armed. */
export function nextRoutineDelayMs(
  routines: { enabled?: boolean; nextRunAt?: number }[],
  now: number,
): number | null {
  let next = Infinity;
  for (const r of routines) {
    if (!r.enabled || !r.nextRunAt) continue;
    if (r.nextRunAt <= now) return 0; // overdue: wake once, now
    next = Math.min(next, r.nextRunAt);
  }
  return next === Infinity ? null : next - now;
}
