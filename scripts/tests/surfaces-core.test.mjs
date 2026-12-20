import test from "node:test";
import assert from "node:assert/strict";
import { occurrencesInRange, usageByBot, usageByDay, humanBytes, money } from "../../lib/surfaces-core.ts";

const DAY = 86400000;
const t0 = new Date(2026, 11, 14, 0, 0, 0).getTime(); // local midnight

test("occurrences: daily cron fires once a day inside the range", () => {
  const r = { enabled: true, everyMinutes: 1440, nextRunAt: t0, schedule: { kind: "cron", expr: "0 9 * * *", tz: "Asia/Kolkata" } };
  const out = occurrencesInRange(r, t0, t0 + 7 * DAY);
  assert.equal(out.length, 7);
  assert.ok(out.every((at, i) => i === 0 || at > out[i - 1]));
});

test("occurrences: disabled routine never fires, empty range is empty", () => {
  const r = { enabled: false, everyMinutes: 60, nextRunAt: t0, schedule: { kind: "every", minutes: 60, anchor: t0 } };
  assert.deepEqual(occurrencesInRange(r, t0, t0 + DAY), []);
  assert.deepEqual(occurrencesInRange({ ...r, enabled: true }, t0 + DAY, t0), []);
});

test("occurrences: legacy everyMinutes routine and the cap", () => {
  const legacy = { enabled: true, everyMinutes: 1440, nextRunAt: t0 + 3600000 };
  assert.equal(occurrencesInRange(legacy, t0, t0 + 3 * DAY).length, 3);
  const fast = { enabled: true, everyMinutes: 5, nextRunAt: t0, schedule: { kind: "every", minutes: 5, anchor: t0 } };
  assert.equal(occurrencesInRange(fast, t0, t0 + 30 * DAY, 50).length, 50);
});

const chats = [
  { id: "a", agentName: "Alpha", messages: [
    { role: "user", at: t0 + 1000 }, { role: "assistant", at: t0 + 2000 },
    { role: "user", at: t0 - DAY }, // outside window
  ] },
  { id: "b", agentName: "Beta", messages: [] },
];
const traces = [{ chatId: "a", startedAt: t0 + 3000, usage: { m: { inChars: 400, outChars: 400 } } }];
const costOf = () => 0.5;

test("usageByBot counts only the window and prices traces", () => {
  const rows = usageByBot(chats, traces, t0, t0 + DAY, costOf);
  const a = rows.find((r) => r.chatId === "a");
  assert.deepEqual([a.sent, a.replies, a.runs, a.cost], [1, 1, 1, 0.5]);
  const b = rows.find((r) => r.chatId === "b");
  assert.deepEqual([b.sent, b.replies, b.runs, b.cost], [0, 0, 0, 0]);
});

test("usageByBot: no data means no invented numbers", () => {
  assert.deepEqual(usageByBot([], [], t0, t0 + DAY, costOf), []);
});

test("usageByDay: 30 cells ending today, counts land on the right day", () => {
  const now = t0 + 12 * 3600000;
  const cells = usageByDay(chats, traces, 30, now, costOf);
  assert.equal(cells.length, 30);
  const today = cells[29];
  assert.deepEqual([today.sent, today.replies, today.runs, today.cost], [1, 1, 1, 0.5]);
  assert.equal(cells[28].sent, 1); // yesterday's message
  assert.equal(cells.reduce((n, c) => n + c.sent, 0), 2);
});

test("formatting helpers", () => {
  assert.equal(humanBytes(512), "512 B");
  assert.equal(humanBytes(2048), "2.0 KB");
  assert.equal(money(0), "$0");
  assert.equal(money(0.001), "<$0.01");
  assert.equal(money(1.5), "$1.50");
});
