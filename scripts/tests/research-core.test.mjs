import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RESEARCH, buildTask, cleanSettings, digestText, isDue, localParts, parseSuggestions, validTz } from "../../lib/research-core.ts";

const on = { ...DEFAULT_RESEARCH, enabled: true, chatId: "chat1234", tz: "Asia/Kolkata", hour: 7 };

test("localParts uses the owner's time zone, not the server's", () => {
  // 2026-12-12 01:30 UTC is 07:00 in Kolkata (UTC+5:30)
  const l = localParts(Date.UTC(2026, 11, 12, 1, 30), "Asia/Kolkata");
  assert.deepEqual(l, { day: "2026-12-12", hour: 7 });
  assert.deepEqual(localParts(Date.UTC(2026, 11, 12, 1, 30), "America/Los_Angeles"), { day: "2026-12-11", hour: 17 });
  assert.equal(validTz("Not/AZone"), "UTC");
});

test("isDue: once a day, from the chosen hour, only when on and a chat is chosen", () => {
  const t0 = Date.UTC(2026, 11, 12, 1, 29), t1 = Date.UTC(2026, 11, 12, 1, 31), later = Date.UTC(2026, 11, 12, 9, 0);
  assert.equal(isDue(on, t0), false);              // 06:59 local
  assert.equal(isDue(on, t1), true);               // 07:01 local
  assert.equal(isDue(on, later), true);            // a missed start still runs the same day
  assert.equal(isDue({ ...on, lastDay: "2026-12-12" }, later), false);
  assert.equal(isDue({ ...on, enabled: false }, later), false);
  assert.equal(isDue({ ...on, chatId: "" }, later), false);
});

test("cleanSettings clamps and sanitises", () => {
  const s = cleanSettings({ enabled: true, chatId: "../evil", hour: 99, tz: "Nope", topics: ["  rival Inc \n", "", 5, "a".repeat(500)], sources: { gmail: false } });
  assert.equal(s.chatId, ""); assert.equal(s.hour, 23); assert.equal(s.tz, "UTC");
  assert.equal(s.topics.length, 3); assert.ok(s.topics[0] === "rival Inc"); assert.ok(s.topics[2].length <= 120);
  assert.equal(s.sources.gmail, false); assert.equal(s.sources.calendar, true);
});

test("the task is read-only by wording and only names the sources that are on", () => {
  const t = buildTask({ ...on, sources: { gmail: true, calendar: false, leads: false, web: true }, topics: ["Acme pricing"] }, Date.UTC(2026, 11, 12, 3));
  assert.match(t, /MAIL:/); assert.doesNotMatch(t, /CALENDAR:/); assert.match(t, /"Acme pricing"/);
  assert.match(t, /cannot send, reply, draft/);
});

test("parseSuggestions reads the strict format and survives noise", () => {
  const txt = `SUGGESTION: Reply to Ravi\nWHY: He asked for the quote on Monday and nobody answered.\nDO: Draft a reply to Ravi with the 2024 quote.\nSOURCE: Re: Quote request\n\nSUGGESTION: Prepare the 11:00 call\nWHY: It is with Acme.\nDO: Summarise the last 3 mails with Acme.\nSOURCE: Acme sync`;
  const s = parseSuggestions(txt);
  assert.equal(s.length, 2); assert.equal(s[0].title, "Reply to Ravi"); assert.match(s[0].doText, /Draft a reply/); assert.equal(s[1].source, "Acme sync");
  assert.deepEqual(parseSuggestions("no format at all"), []);
  assert.match(digestText(parseSuggestions("SUGGESTION: Nothing needs you today."), "2026-12-12"), /nothing needs you/);
  assert.match(digestText(s, "2026-12-12"), /2 suggestions/);
});
