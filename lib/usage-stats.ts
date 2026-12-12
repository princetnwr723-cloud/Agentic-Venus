// Numbers for Settings → Usage. Everything is counted from the chats you already have (no extra tracking):
// "sent" = the messages YOU wrote, per local calendar day.
import type { Chat } from "./chats.ts";
import { threadsOf } from "./threads.ts";

export type UsageStats = {
  coworkers: number;
  conversations: number;
  messagesSent: number;
  repliesGot: number;
  today: number;
  streak: number;
  longestStreak: number;
  peak: { day: string; count: number } | null;
  last7: Array<{ day: string; label: string; count: number }>;
  /** one cell per day, oldest first, ending today: `weeks` columns of 7 */
  heat: Array<{ day: string; count: number }>;
};

const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const addDays = (base: Date, n: number) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };

export function usageStats(chats: Chat[], now = Date.now(), weeks = 20): UsageStats {
  const perDay = new Map<string, number>();
  let sent = 0, replies = 0, conversations = 0;
  for (const c of chats) {
    conversations += threadsOf(c).filter((t) => t.count > 0).length;
    for (const m of c.messages) {
      if (m.role === "user") {
        sent += 1;
        const k = dayKey(m.at);
        perDay.set(k, (perDay.get(k) ?? 0) + 1);
      } else replies += 1;
    }
  }
  const today = new Date(now);
  const get = (d: Date) => perDay.get(dayKey(d.getTime())) ?? 0;

  // current streak: back from today (a day that has not ended yet does not break it)
  let streak = 0;
  let cursor = get(today) > 0 ? today : addDays(today, -1);
  while (get(cursor) > 0) { streak += 1; cursor = addDays(cursor, -1); }

  // longest streak over every day we have
  const days = [...perDay.keys()].sort();
  let longest = 0, run = 0, prev: Date | null = null;
  for (const k of days) {
    const [y, mo, d] = k.split("-").map(Number);
    const cur = new Date(y, mo - 1, d);
    run = prev && dayKey(addDays(prev, 1).getTime()) === k ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = cur;
  }

  let peak: UsageStats["peak"] = null;
  for (const [day, count] of perDay) if (!peak || count > peak.count) peak = { day, count };

  const last7 = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6);
    return { day: dayKey(d.getTime()), label: d.toLocaleDateString(undefined, { weekday: "short" }), count: get(d) };
  });
  const total = weeks * 7;
  const heat = Array.from({ length: total }, (_, i) => { const d = addDays(today, i - (total - 1)); return { day: dayKey(d.getTime()), count: get(d) }; });

  return { coworkers: chats.length, conversations, messagesSent: sent, repliesGot: replies, today: get(today), streak, longestStreak: longest, peak, last7, heat };
}
