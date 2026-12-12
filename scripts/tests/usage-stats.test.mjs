import test from "node:test";
import assert from "node:assert/strict";
import { usageStats } from "../../lib/usage-stats.ts";

const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime();            // 11 Dec 2026, 15:00 local
const at = (daysAgo, h = 10) => new Date(2026, 11, 11 - daysAgo, h, 0, 0).getTime();
const u = (a, thread) => ({ role: "user", content: "q", at: a, ...(thread ? { thread } : {}) });
const bot = (a) => ({ role: "assistant", content: "a", at: a });

test("counts what you sent, replies, coworkers and conversations", () => {
  const chats = [
    { id: "1", messages: [u(at(0)), bot(at(0)), u(at(0, 11), "t1"), bot(at(0, 12), "t1")], threads: [{ id: "t1", title: "", at: 1 }] },
    { id: "2", messages: [u(at(1))] },
  ];
  const s = usageStats(chats, NOW);
  assert.equal(s.coworkers, 2);
  assert.equal(s.messagesSent, 3);
  assert.equal(s.repliesGot, 2);
  assert.equal(s.conversations, 3);       // chat 1: main + t1, chat 2: main
  assert.equal(s.today, 2);
});

test("streaks: today and the days before it count; a day that has not ended does not break it", () => {
  const days = (list) => [{ id: "x", messages: list.map((d) => u(at(d))) }];
  assert.equal(usageStats(days([0, 1, 2]), NOW).streak, 3);
  assert.equal(usageStats(days([1, 2]), NOW).streak, 2);       // nothing yet today
  assert.equal(usageStats(days([3, 4]), NOW).streak, 0);       // a whole day missed
  assert.equal(usageStats(days([0, 1, 2, 5, 6, 7, 8]), NOW).longestStreak, 4);
});

test("peak day, last 7 days and the heat map shape", () => {
  const chats = [{ id: "x", messages: [u(at(2)), u(at(2, 11)), u(at(2, 12)), u(at(0))] }];
  const s = usageStats(chats, NOW);
  assert.equal(s.peak.count, 3);
  assert.equal(s.last7.length, 7);
  assert.equal(s.last7[6].count, 1);
  assert.equal(s.last7[4].count, 3);
  assert.equal(s.heat.length, 140);
  assert.equal(s.heat[139].count, 1);
});

test("no chats: all zero, no peak", () => {
  const s = usageStats([], NOW);
  assert.equal(s.streak, 0); assert.equal(s.peak, null); assert.equal(s.messagesSent, 0);
});
