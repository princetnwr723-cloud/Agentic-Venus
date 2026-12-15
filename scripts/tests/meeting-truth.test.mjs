// The agent may only say it is in a meeting when the bot on the cloud computer really reported it (the bug: "Meeting joiner -> done" with nobody in the call).
import test from "node:test";
import assert from "node:assert/strict";
import { describeMeeting, stuckReason, cleanRunnerBatch, BOT_SILENT_MS, BOT_NEVER_STARTED_MS, BOT_SETUP_SILENT_MS, BOT_SETUP_MAX_MS } from "../../lib/meetings-core.ts";
import { SETUP_SH } from "../../lib/meeting-runner.ts";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

// ---------------------------------------------------------------- a bot that never comes is called out, with the reason
test("setup reports are parsed, and only well-formed ones", () => {
  const { events } = cleanRunnerBatch({ events: [
    { type: "setup", step: "installing Google Chrome" },
    { type: "setup", step: "Chrome did not install", ok: false, tail: "== a|curl: (22) 403" },
    { type: "setup", step: "" }, { type: "setup" },
  ] });
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { type: "setup", step: "installing Google Chrome" });
  assert.equal(events[1].ok, false);
  assert.match(events[1].tail, /403/);
});
test("stuck: nothing at all from the cloud computer, a dead setup script, a setup that never ends", () => {
  const m = { status: "joining", createdAt: T0, runnerStartedAt: T0 };
  assert.equal(stuckReason(m, T0 + 60_000), "", "still fine after a minute");
  assert.match(stuckReason(m, T0 + BOT_NEVER_STARTED_MS + 1000), /Nothing was reported from the cloud computer/);
  const alive = { ...m, setupAt: T0 + 100_000, setupStep: "installing Google Chrome" };
  assert.equal(stuckReason(alive, T0 + 100_000 + 60_000), "", "the script reported a minute ago: it is working");
  assert.match(stuckReason(alive, T0 + 100_000 + BOT_SETUP_SILENT_MS + 1000), /stopped reporting at: installing Google Chrome/);
  const slow = { ...m, setupAt: T0 + BOT_SETUP_MAX_MS, setupStep: "installing Node" };
  assert.match(stuckReason(slow, T0 + BOT_SETUP_MAX_MS + 1000), /did not get into the call within 10 minutes.*installing Node/);
  assert.equal(stuckReason({ ...m, runnerAt: T0 + 5000 }, T0 + 99 * 60_000), "", "once the bot program reports, setup is no longer the question");
  assert.equal(stuckReason({ status: "in_call", createdAt: T0 }, T0 + 99 * 60_000), "");
});
test("while setting up the agent is told the step, never that it joined", () => {
  const t = describeMeeting({ ...base, status: "joining", runnerStartedAt: T0, setupStep: "installing Google Chrome", setupAt: T0 + 30_000 }, T0 + 40_000);
  assert.equal(t.inCall, false);
  assert.match(t.verdict, /being set up.*installing Google Chrome.*10 s ago/);
  assert.match(t.text, /Setup step: installing Google Chrome/);
  assert.match(t.text, /Do not say it has joined/);
});

test("the setup script reports its steps and the real reason when it fails (run against a fake cloud computer)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "venus-setup-"));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin"), H = path.join(home, ".venus-meet"), got = path.join(dir, "got.txt");
  fs.mkdirSync(H, { recursive: true }); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(H, "m_t.json"), JSON.stringify({ botId: "m_t", endpoint: "https://app.test/api/meetings/bot", token: "tok1" }));
  fs.writeFileSync(path.join(dir, "setup.sh"), SETUP_SH);
  // curl: a POST is recorded, a download fails (as when dl.google.com cannot be reached); apt-get does nothing; node, Xvfb, pulse, ffmpeg "exist"
  fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash\nif echo "$@" | grep -q -- "-X POST"; then echo "$@" >> "${got}"; exit 0; fi\necho "curl: (22) The requested URL returned error: 403" >&2; exit 22\n`);
  fs.writeFileSync(path.join(bin, "apt-get"), "#!/bin/bash\nexit 0\n");
  for (const n of ["node", "Xvfb", "pactl", "paplay", "ffmpeg", "tee", "sudo"]) fs.writeFileSync(path.join(bin, n), n === "tee" ? "#!/bin/cat\n" : "#!/bin/bash\nexit 0\n");
  for (const n of fs.readdirSync(bin)) fs.chmodSync(path.join(bin, n), 0o755);
  const r = spawnSync("bash", [path.join(dir, "setup.sh"), "m_t"], { env: { HOME: home, PATH: bin + ":/usr/bin:/bin" }, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 1);
  const posts = fs.readFileSync(got, "utf8");
  assert.match(posts, /x-venus-meeting: tok1/);
  assert.match(posts, /"step":"starting the setup"/);
  assert.match(posts, /"ok":false,"tail":"[^"]*FAILED/);          // whatever step broke, the real log tail reaches the server
  assert.ok((posts.match(/"type":"setup"/g) || []).length >= 2, "progress steps were posted before the failure");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("wiring: the question 'talk or notes?' is asked when the bot is really in the call, a watchdog ends a bot that never came", () => {
  const server = read("lib/meetings-server.ts");
  assert.doesNotMatch(server, /pick\.mode === "ask"\)\s*\{\s*const q = MSG\.ask/, "no more 'the agent has arrived' before it has");
  assert.match(server, /patch\.modeAskedAt = now;/);
  assert.match(server, /m\.modeAskedAt && now - m\.modeAskedAt > ASK_WAIT_MS/);
  assert.match(server, /It is NOT in the call yet/);
  assert.match(server, /async function failIfStuck/);
  assert.match(server, /shown = await Promise\.all\(shown\.map/);           // the status bar polls it: the watchdog works without any scheduler
  assert.match(server, /case "setup":/);
  assert.match(server, /events\.every\(\(x\) => x\.type === "setup"\)\) delete patch\.runnerAt/);
  assert.match(read("lib/meeting-runner.ts"), /RUNNER_VERSION = "3"/);
});
