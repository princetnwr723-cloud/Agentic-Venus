// Morning brief + self-wake (pure part): schedule, sections, words, model-answer parsing, wake chain limits.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BRIEF as D, MAX_ACTIVE_WAKES, MAX_WAKE_DEPTH, activeWakes, briefDue, briefPrompt, buildBrief, checkWakeAllowed, cleanBrief,
  clampWakeMinutes, isEmptyBrief, looksGrounded, minWakeGap, nextBriefAt, parseBriefReply, parseClock, parseWakeName, renderBrief,
  tzOffsetMin, wakeInstructions, wakeName,
} from "../../lib/brief-core.ts";

const HOUR = 3600_000;
const NOW = Date.UTC(2026, 10, 18, 4, 30); // Wednesday 18 Nov 2026, 10:00 in India
const S = { ...D, enabled: true, tz: "Asia/Kolkata", hour: 8, minute: 0 };
const ist = (h, mi = 0, d = 18) => Date.UTC(2026, 10, d, h, mi) - 330 * 60_000;

test("cleanBrief: bad input becomes safe defaults, values are clamped", () => {
  const c = cleanBrief({ enabled: true, hour: 99, minute: -4, tz: "Mars/Base", sources: ["gmail", "bogus"], maxItems: 100, lang: "xx" });
  assert.equal(c.enabled, true);
  assert.equal(c.hour, 23);
  assert.equal(c.minute, 0);
  assert.equal(c.tz, "UTC");
  assert.deepEqual(c.sources, ["gmail"]);
  assert.equal(c.maxItems, 12);
  assert.equal(c.lang, "en", "English by default");
  assert.equal(cleanBrief(null).enabled, false);
  assert.equal(cleanBrief({ lang: "en" }).lang, "en");
  assert.equal(cleanBrief({}).lang, "en");
  assert.equal(cleanBrief({ lang: "hinglish" }).lang, "hinglish", "explicit Hinglish is kept");
  assert.equal(D.lang, "en");
});

test("parseClock: understands the ways people write a time", () => {
  assert.deepEqual(parseClock("8"), { hour: 8, minute: 0 });
  assert.deepEqual(parseClock("8:30"), { hour: 8, minute: 30 });
  assert.deepEqual(parseClock("7.45 pm"), { hour: 19, minute: 45 });
  assert.deepEqual(parseClock("12am"), { hour: 0, minute: 0 });
  assert.deepEqual(parseClock("12 pm"), { hour: 12, minute: 0 });
  assert.deepEqual(parseClock("9 baje"), { hour: 9, minute: 0 });
  assert.equal(parseClock("25:00"), null);
  assert.equal(parseClock("morning"), null);
});

test("briefDue: sends once a day, after the hour, never too late, skips weekends when asked", () => {
  assert.equal(briefDue(S, ist(7, 59)).due, false);
  assert.equal(briefDue(S, ist(7, 59)).why, "not yet");
  assert.equal(briefDue(S, ist(8, 0)).due, true);
  assert.equal(briefDue(S, ist(11, 59)).due, true, "a late tick still sends");
  assert.equal(briefDue(S, ist(12, 30)).due, false);
  assert.equal(briefDue(S, ist(12, 30)).why, "too late today");
  const first = briefDue(S, NOW);
  assert.equal(first.day, "2026-11-18");
  assert.equal(briefDue(S, NOW, "2026-11-18").due, false, "already sent today");
  assert.equal(briefDue(S, NOW, "2026-11-17").due, true);
  assert.equal(briefDue({ ...S, enabled: false }, NOW).due, false);
  const sat = ist(10, 0, 21);
  assert.equal(briefDue({ ...S, weekdaysOnly: true }, sat).due, false);
  assert.equal(briefDue({ ...S, weekdaysOnly: true }, sat).why, "weekend");
  assert.equal(briefDue(S, sat).due, true);
});

test("briefDue: the local day decides (late evening UTC is already tomorrow in India)", () => {
  const t = Date.UTC(2026, 10, 18, 20, 0); // 01:30 on 19 Nov in India
  assert.equal(briefDue(S, t).day, "2026-11-19");
  assert.equal(briefDue({ ...S, tz: "America/New_York" }, t).day, "2026-11-18");
});

test("nextBriefAt: today if it is still ahead, else tomorrow, weekends skipped on request", () => {
  assert.equal(nextBriefAt(S, ist(6, 0)), ist(8, 0));
  assert.equal(nextBriefAt(S, ist(9, 0)), ist(8, 0, 19));
  const fri = ist(9, 0, 20);
  assert.equal(nextBriefAt({ ...S, weekdaysOnly: true }, fri), ist(8, 0, 23), "Friday after the hour -> Monday");
});

test("tzOffsetMin: India is +330, New York is -300 in November", () => {
  assert.equal(tzOffsetMin(NOW, "Asia/Kolkata"), 330);
  assert.equal(tzOffsetMin(NOW, "America/New_York"), -300);
  assert.equal(tzOffsetMin(NOW, "Nope/Nope"), 0);
});

const SIGNALS = [
  { source: "calendar", id: "e1", title: "Client review", when: ist(15, 0), attendees: 3 },
  { source: "calendar", id: "e2", title: "Lunch", when: ist(13, 0), attendees: 1 },
  { source: "calendar", id: "e3", title: "Old standup", when: ist(9, 0) },          // already over
  { source: "calendar", id: "e4", title: "Tomorrow demo", when: ist(11, 0, 19), attendees: 4 },
  { source: "gmail", id: "m1", title: "Invoice question", text: "Can you send the invoice by today?", from: "rahul@x.com" },
  { source: "gmail", id: "m2", title: "Newsletter", text: "weekly news" },
  { source: "github", id: "pr7", title: "Fix login bug", text: "review requested", url: "https://github.com/a/b/pull/7" },
  { source: "routine", id: "r1:1", title: "Daily report", text: "HTTP 500" },
  { source: "meeting", id: "a1", title: "Send pricing deck", text: "due tomorrow", detail: "from the sync" },
];

test("buildBrief: sorts the day into sections, drops what is over or not today, counts unread mails", () => {
  const b = buildBrief(SIGNALS, NOW, S, 2);
  assert.deepEqual(b.today.map((x) => x.title), ["Lunch", "Client review"], "only today, only what is still ahead, in time order");
  assert.equal(b.reply.length, 1);
  assert.match(b.reply[0].title, /Invoice question/);
  assert.equal(b.code.length, 1);
  assert.equal(b.broken.length, 1);
  assert.equal(b.actions.length, 1);
  assert.equal(b.unread, 2);
  assert.equal(b.pending, 2);
  assert.equal(b.top.length, 3);
  assert.ok(b.top[0].score >= b.top[2].score);
  assert.equal(isEmptyBrief(b), false);
});

test("buildBrief: respects the chosen sources and the item cap", () => {
  const b = buildBrief(SIGNALS, NOW, { ...S, sources: ["calendar"] });
  assert.equal(b.reply.length + b.code.length + b.broken.length + b.actions.length, 0);
  const many = Array.from({ length: 9 }, (_, i) => ({ source: "calendar", id: "c" + i, title: "Call " + i, when: ist(11 + (i % 10), i), attendees: 2 }));
  assert.equal(buildBrief(many, NOW, { ...S, maxItems: 3 }).today.length, 3);
  assert.equal(isEmptyBrief(buildBrief([], NOW, S, 0)), true);
});

test("renderBrief: readable in both languages, shows times in the owner's zone, empty day says so", () => {
  const b = buildBrief(SIGNALS, NOW, S, 1);
  const hi = renderBrief(b, NOW, S);
  assert.match(hi, /Today/);
  assert.match(hi, /15:00 Client review/);
  assert.match(hi, /Start with/);
  assert.match(hi, /1 proposals/);
  const en = renderBrief(b, NOW, { ...S, lang: "en" });
  assert.match(en, /Today:/);
  assert.match(en, /Needs an answer/);
  assert.ok(!/Reply to:/.test(en), "internal prefixes are removed");
  assert.match(renderBrief(buildBrief([], NOW, S, 0), NOW, { ...S, lang: "en" }), /Nothing urgent/);
  assert.ok(renderBrief(b, NOW, S).length < 3500);
});

test("briefPrompt: carries the facts, the language rule and the no-invention rule", () => {
  const p = briefPrompt(buildBrief(SIGNALS, NOW, S), { name: "Venus", role: "chief of staff", profile: "- likes short messages", now: NOW, tz: "Asia/Kolkata", lang: "en" });
  assert.match(p, /Language: English/);
  const hi = briefPrompt(buildBrief(SIGNALS, NOW, S), { name: "Venus", now: NOW, tz: "Asia/Kolkata", lang: "hinglish" });
  assert.match(hi, /explicitly set it/);
  assert.match(p, /Client review/);
  assert.match(p, /Never invent/);
  assert.match(p, /chief of staff/);
  assert.match(p, /likes short messages/);
});

test("parseBriefReply: reads JSON with prose or fences around it, rejects junk", () => {
  const good = parseBriefReply('Here you go:\n```json\n{"message":"☀️ Good morning! Aaj 15:00 Client review hai, pehle invoice bhejo.","next":["draft the invoice reply","show my calendar","third one"]}\n```');
  assert.ok(good);
  assert.equal(good.next.length, 2);
  assert.match(good.message, /Client review/);
  assert.equal(parseBriefReply("no json here"), null);
  assert.equal(parseBriefReply('{"message":"hi"}'), null, "too short to be a brief");
  assert.equal(parseBriefReply('{"message": broken'), null);
});

test("looksGrounded: a time that is not in the facts is rejected", () => {
  const facts = "• 15:00 Client review";
  assert.equal(looksGrounded("Aaj 15:00 ko Client review", facts), true);
  assert.equal(looksGrounded("Aaj 16:30 ko meeting hai", facts), false);
  assert.equal(looksGrounded("Koi time nahi", facts), true);
});

test("self-wake: the gap grows with every check and is capped", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(minWakeGap), [5, 10, 20, 40, 80]);
  assert.equal(minWakeGap(20), 720);
  assert.equal(clampWakeMinutes(1, 0), 5);
  assert.equal(clampWakeMinutes("abc", 0), 30);
  assert.equal(clampWakeMinutes(10, 3), 40, "a short gap late in the chain is stretched");
  assert.equal(clampWakeMinutes(99999, 0), 1440);
  assert.equal(clampWakeMinutes(90, 1), 90);
});

test("self-wake: names round-trip, other routines are not wakes", () => {
  const n = wakeName("Rahul invoice reply", 2);
  assert.deepEqual(parseWakeName(n), { depth: 2, topic: "Rahul invoice reply" });
  assert.equal(parseWakeName("Daily report"), null);
  assert.equal(parseWakeName(wakeName("x".repeat(200), 0)).topic.length, 60);
});

test("self-wake: instructions are read-only, end the chain at the limit and tell when to stop", () => {
  const w = wakeInstructions("Rahul invoice", "has Rahul answered?", 0);
  assert.match(w, /1\/8/);
  assert.match(w, /Do not send, post, pay or delete/);
  assert.match(w, /brief\.wake again/);
  assert.match(w, /LONGER gap/);
  const last = wakeInstructions("x", "y", MAX_WAKE_DEPTH - 1);
  assert.match(last, /last allowed check/);
  assert.ok(!/stay quiet/.test(last), "the last check never asks for another wake");
});

test("self-wake limits: depth cap, active cap, switch off", () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: "r" + i, name: wakeName("t" + i, 0), enabled: true }));
  assert.equal(checkWakeAllowed(mk(1), 0, true), null);
  assert.match(checkWakeAllowed(mk(1), MAX_WAKE_DEPTH, true), /stops after/);
  assert.match(checkWakeAllowed(mk(MAX_ACTIVE_WAKES), 0, true), /already waiting/);
  assert.match(checkWakeAllowed([], 0, false), /switched off/);
  const mixed = [...mk(2), { id: "x", name: "Daily report", enabled: true }, { id: "y", name: wakeName("paused", 1), enabled: false }];
  assert.equal(activeWakes(mixed).length, 2);
});
