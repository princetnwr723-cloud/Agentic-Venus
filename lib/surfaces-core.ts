// Pure helpers for the Library / Planning / Usage / Workflows / Home surfaces.
// No Firebase, no React: everything here is counted from data the app already has
// (chats, routines, run traces). Nothing is invented — empty input gives empty output.
import { nextRun, type Schedule } from "./schedule.ts";
import type { Routine } from "./routines-core.ts";

// Same rule as routines-core.effectiveSchedule (inlined so this file stays importable by Node tests):
// old routines only have everyMinutes and read as an "every" schedule anchored at their next run.
const effectiveSchedule = (r: Pick<Routine, "schedule" | "everyMinutes" | "nextRunAt">, now: number): Schedule =>
  r.schedule ?? { kind: "every", minutes: Math.max(5, Math.round(r.everyMinutes) || 1440), anchor: r.nextRunAt || now };

export type RoutineLike = Pick<Routine, "schedule" | "everyMinutes" | "nextRunAt" | "enabled">;

/** Every time a routine will fire inside [from, to). Disabled routines fire never. Capped so an
 *  "every 5 minutes" routine cannot flood a month view. */
export function occurrencesInRange(r: RoutineLike, from: number, to: number, cap = 200): number[] {
  if (!r.enabled || to <= from) return [];
  const s = effectiveSchedule(r, from);
  const out: number[] = [];
  let t = from - 1;
  while (out.length < cap) {
    const x = nextRun(s, t);
    if (x === null || x >= to) break;
    if (x >= from) out.push(x);
    t = x;
  }
  return out;
}

export type ChatLike = {
  id: string;
  agentName?: string;
  messages?: Array<{ role: string; at: number }>;
};
export type TraceLike = {
  chatId: string;
  startedAt: number;
  status?: string;
  usage?: Record<string, { inChars: number; outChars: number }>;
};

export type BotUsage = {
  chatId: string;
  name: string;
  sent: number;      // messages the owner wrote in the window
  replies: number;   // agent replies in the window
  runs: number;      // recorded agent runs (traces) in the window
  cost: number;      // estimated USD for those runs (estimate, never a bill)
  lastAt: number;
};

/** Per-coworker usage inside [from, to). `costOf` prices one trace's usage (lib/trace estimateCost). */
export function usageByBot(
  chats: ChatLike[],
  traces: TraceLike[],
  from: number,
  to: number,
  costOf: (usage: TraceLike["usage"]) => number,
): BotUsage[] {
  const rows = new Map<string, BotUsage>();
  const row = (chatId: string, name: string) => {
    let r = rows.get(chatId);
    if (!r) { r = { chatId, name, sent: 0, replies: 0, runs: 0, cost: 0, lastAt: 0 }; rows.set(chatId, r); }
    return r;
  };
  for (const c of chats) {
    const r = row(c.id, c.agentName || "Agent");
    for (const m of c.messages ?? []) {
      const at = Number(m.at) || 0;
      if (at < from || at >= to) continue;
      if (m.role === "user") r.sent += 1; else r.replies += 1;
      if (at > r.lastAt) r.lastAt = at;
    }
  }
  for (const t of traces) {
    if (t.startedAt < from || t.startedAt >= to) continue;
    const r = row(t.chatId, chats.find((c) => c.id === t.chatId)?.agentName || "Agent");
    r.runs += 1;
    r.cost += costOf(t.usage);
    if (t.startedAt > r.lastAt) r.lastAt = t.startedAt;
  }
  return [...rows.values()].sort((a, b) => b.sent + b.replies - (a.sent + a.replies) || b.lastAt - a.lastAt);
}

const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** One cell per local day for the last `days` days (oldest first, today last): owner messages + run cost. */
export function usageByDay(
  chats: ChatLike[],
  traces: TraceLike[],
  days: number,
  now: number,
  costOf: (usage: TraceLike["usage"]) => number,
): Array<{ day: number; sent: number; replies: number; runs: number; cost: number }> {
  const today = dayStart(now);
  const cells = Array.from({ length: days }, (_, i) => {
    const d = new Date(today); d.setDate(d.getDate() - (days - 1 - i));
    return { day: d.getTime(), sent: 0, replies: 0, runs: 0, cost: 0 };
  });
  const idx = new Map(cells.map((c, i) => [c.day, i]));
  const put = (at: number) => idx.get(dayStart(at));
  for (const c of chats) for (const m of c.messages ?? []) {
    const i = put(Number(m.at) || 0);
    if (i === undefined) continue;
    if (m.role === "user") cells[i].sent += 1; else cells[i].replies += 1;
  }
  for (const t of traces) {
    const i = put(t.startedAt);
    if (i === undefined) continue;
    cells[i].runs += 1;
    cells[i].cost += costOf(t.usage);
  }
  return cells;
}

export const humanBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

export const money = (usd: number) => (usd <= 0 ? "$0" : usd < 0.01 ? "<$0.01" : `$${usd.toFixed(usd < 1 ? 3 : 2)}`);
