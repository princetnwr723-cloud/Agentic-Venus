// The agent may only say it is in a meeting when MeetingBaaS really says the bot is in the call (the bug: "Meeting joiner -> done" with nobody in the call).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeMeeting, stuckReason, meetingJoinRequest, BOT_SILENT_MS, BOT_JOIN_MAX_MS } from "../../lib/meetings-core.ts";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const T0 = 1_800_000_000_000;
const base = { platform: "meet", title: "Standup", botName: "Venus (AI assistant of Ravi)", createdAt: T0 };

test("a bot that is still on its way is NOT in the call", () => {
  const t = describeMeeting({ ...base, status: "joining", providerStatus: "joining_call", runnerAt: T0 + 3000 }, T0 + 10_000);
  assert.equal(t.inCall, false);
  assert.match(t.verdict, /^NOT IN THE CALL YET/);
  assert.match(t.verdict, /joining_call/);
  assert.match(t.text, /Do not say it has joined/);
});
test("a bot that never gets in is reported as not started, after the safety net", () => {
  assert.equal(stuckReason({ status: "joining", createdAt: T0 }, T0 + 60_000), "", "fine after a minute");
  assert.match(stuckReason({ status: "joining", createdAt: T0, providerStatus: "queued" }, T0 + BOT_JOIN_MAX_MS + 1000), /did not get into the call within 15 minutes.*queued/);
  assert.equal(stuckReason({ status: "in_call", createdAt: T0 }, T0 + 99 * 60_000), "");
  assert.equal(stuckReason({ status: "waiting", createdAt: T0 }, T0 + 99 * 60_000), "", "the lobby has its own timeout at MeetingBaaS");
  const t = describeMeeting({ ...base, status: "joining" }, T0 + BOT_JOIN_MAX_MS + 1000);
  assert.equal(t.state, "not_started");
  assert.match(t.verdict, /^NOT IN THE CALL\. /);
});
test("lobby is not in the call, in_call with a fresh confirmation is", () => {
  assert.equal(describeMeeting({ ...base, status: "waiting", runnerAt: T0 + 5000 }, T0 + 6000).inCall, false);
  const live = describeMeeting({ ...base, status: "in_call", runnerAt: T0 + 20_000, joinedAt: T0 + 15_000, peopleCount: 3, capsOn: true, segCount: 12, mode: "notes" }, T0 + 25_000);
  assert.equal(live.inCall, true);
  assert.match(live.text, /^IN THE CALL/);
  assert.match(live.text, /People in the call: 3/);
  assert.match(live.text, /Live transcript: connected/);
  assert.match(live.text, /Lines heard so far: 12/);
  assert.match(describeMeeting({ ...base, status: "in_call", runnerAt: T0 + 1, live: false }, T0 + 2).text, /cannot talk/);
});
test("a state that MeetingBaaS no longer confirms is unsure, never present", () => {
  const t = describeMeeting({ ...base, status: "in_call", runnerAt: T0 + 1000, joinedAt: T0 }, T0 + 1000 + BOT_SILENT_MS + 1000);
  assert.equal(t.inCall, false);
  assert.equal(t.state, "silent");
});
test("failed and finished states say so", () => {
  assert.match(describeMeeting({ ...base, status: "failed", note: "the host did not let the bot in" }, T0 + 1).verdict, /NOT IN THE CALL.*host did not let/);
  assert.match(describeMeeting({ ...base, status: "done" }, T0 + 1).verdict, /notes are ready/);
});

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

test("wiring: the question 'talk or notes?' is asked when MeetingBaaS says the bot is really in the call, a watchdog ends a bot that never came", () => {
  const server = read("lib/meetings-server.ts");
  assert.doesNotMatch(server, /pick\.mode === "ask"\)\s*\{\s*const q = MSG\.ask/, "no more 'the agent has arrived' before it has");
  assert.match(server, /await patchMeeting\(m\.botId, \{ modeAskedAt: now \}\)/);
  assert.match(server, /async function onJoined/);
  assert.match(server, /async function failIfStuck/);
  assert.match(server, /syncBaas\(m0, site[,)]/);                         // the status bar polls MeetingBaaS: the watchdog works without any scheduler
  assert.match(server, /export async function handleBaasCallback/);
  assert.doesNotMatch(server, /e2b|sandbox/i, "no own bot on a cloud computer any more");
});

test("wiring: a requested bot is never reported as joined; the agent waits for the real state; the chat hears about it without the app open", () => {
  const server = read("lib/meetings-server.ts"), tools = read("lib/tools/meetings.ts");
  assert.match(server, /maxMs = 30_000/);                               // a real join takes 20-60 s: wait for lobby / call / failure
  assert.match(server, /async function followBot/);                     // the chat is told about lobby / arrival / failure by a background follow-up
  assert.match(server, /runAfter\(followBot\(/);
  assert.match(server, /runAfter\(syncBaas\(m, site \|\| siteNow\(\), true\)/);  // the open stream of the bot triggers a look at the real state
  assert.match(tools, /Requesting it is NOT joining/);
  assert.match(tools, /ONLY if the REAL STATE line starts with "IN THE CALL"/);
  assert.doesNotMatch(server, /Set NEXT_PUBLIC_APP_URL to your https domain, so MeetingBaaS/, "a missing public address no longer stops the bot from being sent");
  assert.match(server, /agentic-venus-meeting-secret-v1/);               // no extra secret needed to join
});

test("a meeting link with an order to join is always the meeting bot (the bug: the agent opened the link in the cloud browser for minutes)", () => {
  const u = "https://meet.google.com/irq-dzdj-aro";
  for (const t of [`Join the meeting ${u}`, u, `${u} join karo`, `meeting join karo ${u}.`, `is link pe aao ${u}`, `please attend this call ${u}`, `Join the meeting\n${u}`, `Hey team standup is at 5, ${u} please join and take notes`])
    assert.equal(meetingJoinRequest(t)?.url, u, t);
  assert.equal(meetingJoinRequest("join https://us02web.zoom.us/j/123456789?pwd=abc").platform, "zoom");
  assert.equal(meetingJoinRequest("join https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y").platform, "teams");
  // not an order to join: leaving, status, scheduling, summaries, ordinary pages, webex, no link
  for (const t of [`leave ${u}`, `meeting cut kar do ${u}`, `status of ${u}`, `schedule a call and send ${u} to the team`, `summarize the notes of ${u}`, "join the meeting", "join https://example.com/page", "join https://acme.webex.com/meet/room1", "kaun kaun hai " + u]) assert.equal(meetingJoinRequest(t), null, t);
  assert.equal(meetingJoinRequest(null), null);
});
test("wiring: the chat sends a meeting link to the meeting bot BEFORE computer mode and the 'understand' step; the cloud browser refuses meeting links", () => {
  const page = read("app/dashboard/page.tsx"), mission = read("lib/tools/mission.ts");
  const iJoin = page.indexOf("meetingJoinRequest(text)"), iPure = page.indexOf("if (analysis.pureCommand)"), iComputer = page.indexOf("if (e2bKey && computerMode)"), iUnderstand = page.indexOf("await understand(");
  assert.ok(iJoin > 0 && iJoin < iPure && iJoin < iComputer && iJoin < iUnderstand, "the meeting route comes first");
  assert.match(page, /action: "join", url/);
  assert.match(mission, /The cloud browser was NOT used/);
});
