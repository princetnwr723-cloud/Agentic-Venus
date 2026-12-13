// The agent may only say it is in a meeting when the bot on the cloud computer really reported it (the bug: "Meeting joiner -> done" with nobody in the call).
import test from "node:test";
import assert from "node:assert/strict";
import { describeMeeting, BOT_SILENT_MS, BOT_NEVER_STARTED_MS } from "../../lib/meetings-core.ts";

const T0 = 1_800_000_000_000;
const base = { platform: "meet", title: "Standup", botName: "Venus (AI assistant of Ravi)", createdAt: T0 };

test("a bot that has not reported yet is NOT in the call", () => {
  const t = describeMeeting({ ...base, status: "joining", runnerStartedAt: T0 }, T0 + 10_000);
  assert.equal(t.inCall, false);
  assert.match(t.verdict, /^NOT IN THE CALL YET/);
  assert.match(t.text, /Do not say it has joined/);
});
test("a bot that never reported for many minutes is reported as not started", () => {
  const t = describeMeeting({ ...base, status: "joining", runnerStartedAt: T0 }, T0 + BOT_NEVER_STARTED_MS + 1000);
  assert.equal(t.state, "not_started");
  assert.match(t.verdict, /^NOT IN THE CALL\. /);
});
test("lobby is not in the call, in_call with a fresh heartbeat is", () => {
  assert.equal(describeMeeting({ ...base, status: "waiting", runnerAt: T0 + 5000 }, T0 + 6000).inCall, false);
  const live = describeMeeting({ ...base, status: "in_call", runnerStartedAt: T0, runnerAt: T0 + 20_000, joinedAt: T0 + 15_000, peopleCount: 3, capsOn: true, segCount: 12, mode: "notes" }, T0 + 25_000);
  assert.equal(live.inCall, true);
  assert.match(live.text, /^IN THE CALL/);
  assert.match(live.text, /People in the call: 3/);
  assert.match(live.text, /Captions: on/);
  assert.match(live.text, /Lines heard so far: 12/);
});
test("a silent bot is unsure, never present", () => {
  const t = describeMeeting({ ...base, status: "in_call", runnerAt: T0 + 1000, joinedAt: T0 }, T0 + 1000 + BOT_SILENT_MS + 1000);
  assert.equal(t.inCall, false);
  assert.equal(t.state, "silent");
});
test("failed and finished states say so", () => {
  assert.match(describeMeeting({ ...base, status: "failed", note: "host never admitted" }, T0 + 1).verdict, /NOT IN THE CALL.*host never admitted/);
  assert.match(describeMeeting({ ...base, status: "done" }, T0 + 1).verdict, /notes are ready/);
});

import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");

test("wiring: meeting tools are first in the prompt, the prompt forbids the Composio Meet app, status is a real tool", () => {
  const prompt = read("lib/tools/prompt.ts"), tools = read("lib/tools/meetings.ts"), composio = read("lib/tools/composio-tools.ts");
  for (const n of ["meeting.join", "meeting.status", "meeting.leave"]) assert.match(tools, new RegExp(`name: "${n.replace(".", "\\.")}"`), n);
  assert.match(prompt, /19\. VIDEO MEETINGS/);
  assert.match(prompt, /ONLY when meeting\.status starts with "IN THE CALL"/);
  assert.match(prompt, /startsWith\("meeting\."\) \? "meetings"/);   // own group, listed first
  assert.match(prompt, /src === "meetings" \? -1/);
  assert.match(tools, /waitForBot/);                                   // join reports what the bot really did
  assert.match(composio, /did NOT put the agent into any call/);       // the Composio Meet app cannot claim a join
});
