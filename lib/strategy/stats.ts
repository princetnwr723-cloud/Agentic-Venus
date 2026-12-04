// Learns, per route, how often it worked and how long it took on THIS install (browser storage, never throws).
// The numbers feed planLadders(): a route that keeps failing or is slow moves down, a fast and reliable one moves up.
import { rungOfTool, type RungStats } from "./ladder.ts";

const KEY = "venus.route-stats.v1";
const store = (): Storage | null => { try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; } };

export function loadRouteStats(): RungStats {
  try {
    const raw = store()?.getItem(KEY);
    const j = raw ? (JSON.parse(raw) as RungStats) : {};
    return j && typeof j === "object" ? j : {};
  } catch { return {}; }
}

/** Pure update (testable): one more run of a route. Old counts fade so the numbers follow recent behaviour. */
export function bump(stats: RungStats, id: string, ok: boolean, ms: number): RungStats {
  const cur = stats[id] ?? { ok: 0, fail: 0, runs: 0 };
  let okN = cur.ok + (ok ? 1 : 0), failN = cur.fail + (ok ? 0 : 1);
  if (okN + failN > 60) { okN = Math.round(okN / 2); failN = Math.round(failN / 2); }
  const runs = (cur.runs ?? 0) + 1;
  const ms2 = ok && ms > 0 ? (cur.ms ? Math.round(cur.ms * 0.7 + ms * 0.3) : Math.round(ms)) : cur.ms;
  return { ...stats, [id]: { ok: okN, fail: failN, runs, ...(ms2 ? { ms: ms2 } : {}) } };
}

/** Call after every tool run in the chat loop. Tools that are not routes are ignored. */
export function recordTool(name: string, ok: boolean, ms: number): void {
  const id = rungOfTool(name);
  const s = store();
  if (!id || !s) return;
  try { s.setItem(KEY, JSON.stringify(bump(loadRouteStats(), id, ok, ms))); } catch { /* storage full or blocked: learning is optional */ }
}
