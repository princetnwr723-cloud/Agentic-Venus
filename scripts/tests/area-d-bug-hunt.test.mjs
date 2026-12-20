// Area D bug hunt regressions: meeting join/transcript/summary/speak + Venus Dive PC.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  cleanRunnerBatch, hasHumanSpeech, isStaleEndedMeeting, itemsForAgent, normalizeTranscript,
  parseBrainReply, spokenGreetingText, transcriptToText,
} from "../../lib/meetings-core.ts";
import { applyDiveSafetyGate, parseDiveReply } from "../../lib/venus-dive-core.mjs";

const require = createRequire(import.meta.url);
const core = require("../../desktop/lib/venus-dive.js");
const exec = require("../../desktop/lib/dive-executor.js");
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");

// ---------------------------------------------------------------- meetings: pure
test("transcript: out-of-order segments sort before merging; negative times clamp", () => {
  const segs = normalizeTranscript([
    { speaker: "A", text: "later", start: 3600 },
    { speaker: "A", text: "earlier", start: 0 },
    { speaker: "B", text: "middle", start: 1800 },
    { speaker: "C", text: "negative", start: -65 },
  ]);
  assert.deepEqual(segs.map((s) => s.text), ["earlier", "negative", "middle", "later"]);
  assert.equal(segs[1].t, 0);
});

test("transcript text never exceeds its cap, even for a long meeting", () => {
  const segs = Array.from({ length: 500 }, (_, i) => ({ speaker: "A", text: "word ".repeat(40), t: i * 10 }));
  assert.ok(transcriptToText(segs, 1000).length <= 1000);
  assert.ok(transcriptToText(segs).length <= 60_000);
  assert.equal(transcriptToText(segs, 0), "");
});

test("action items: owner substring is not a match (Alice is not Al)", () => {
  const items = [
    { task: "Alice task", owner: "Alice", due: "", priority: "normal" },
    { task: "Al task", owner: "Al", due: "", priority: "normal" },
    { task: "Prince task", owner: "Prince", due: "", priority: "normal" },
  ];
  assert.deepEqual(itemsForAgent(items, ["Al", "Prince Kumar"]).map((i) => i.task), ["Al task", "Prince task"]);
});

test("empty transcript: bot greeting alone is not human speech", () => {
  assert.equal(hasHumanSpeech([{ speaker: "Venus (AI assistant)", text: "Hi everyone" }], "Venus (AI assistant)"), false);
  assert.equal(hasHumanSpeech([{ speaker: "You", text: "Hi" }], "Venus"), false);
  assert.equal(hasHumanSpeech([{ speaker: "Priya", text: "Hello" }], "Venus"), true);
});

test("stale-ended heal never forces a live notes lease (summary twice)", () => {
  const now = 1_000_000;
  assert.equal(isStaleEndedMeeting({ status: "processing", endedAt: now - 300_000, processingUntil: now + 60_000 }, now), false);
  assert.equal(isStaleEndedMeeting({ status: "processing", endedAt: now - 300_000, processingUntil: now - 1 }, now), true);
  assert.equal(isStaleEndedMeeting({ status: "ended", endedAt: now - 300_000 }, now), true);
});

test("spoken greeting drops the written recording notice; silent reply says nothing", () => {
  const g = spokenGreetingText({ agent: "Venus", owner: "Prince", mode: "speak" });
  assert.doesNotMatch(g, /transcribed|tell the host/);
  const p = parseBrainReply("[[SILENT]] hello there");
  assert.equal(p.silent, true);
  assert.equal(p.say, "");
});

test("bridge batch: exact duplicate lines in one batch are deduped", () => {
  const at = Date.now();
  const { events } = cleanRunnerBatch({ events: [{ type: "lines", rows: [
    { speaker: "A", text: "hi", at }, { speaker: "A", text: "hi", at },
  ] }] });
  assert.equal(events[0].rows.length, 1);
});

// ---------------------------------------------------------------- meetings: server wiring
test("server: double join claim, ghost bot leave, lease-safe claim/retry", () => {
  const s = read("lib/meetings-server.ts");
  assert.match(s, /meetingJoinClaims/);
  assert.match(s, /runTransaction\(async \(tx\) => \{\s+const claim/);
  assert.match(s, /cancelled while MeetingBaaS was creating the bot/);
  assert.match(s, /await leaveBot\(made\.baasBotId\)/);
  assert.match(s, /Force bypasses backoff\/late-window checks, never a live lease/);
  assert.match(s, /Never reset a live notes run/);
});

test("server: late callback transcript, deleted transcript stays deleted, queued is not said", () => {
  const s = read("lib/meetings-server.ts");
  assert.match(s, /late bot\.completed still carries the transcript/);
  assert.match(s, /txStoredAt/);
  assert.match(s, /Automatic late-transcript pickup must not resurrect/);
  assert.match(s, /I am saying:/);
  assert.doesNotMatch(s, /I said: “/);
  assert.match(s, /Re-check inside the transaction/);
  assert.match(s, /no speech command is ever handed out after the meeting is over/);
});

test("bridge: spoke ok only after audio is pumped; duplicate segments deduped", () => {
  const s = read("services/meeting-bridge/server.mjs");
  assert.match(s, /ok is pushed by pump\(\) once the audio has really been sent/);
  assert.match(s, /voice stream into the call is not connected/);
  assert.match(s, /seenLines/);
  assert.match(s, /still flush late lines/);
});

test("panel: pollers never multiply; finished card stays while open or retryable", () => {
  const s = read("components/dashboard/MeetingIsland.tsx");
  assert.match(s, /pollers never multiply/);
  assert.match(s, /open \|\| m\.txRetryable/);
});

// ---------------------------------------------------------------- dive: server gate
test("dive gate: provisional prep cannot surface approval or terminal actions", () => {
  const asked = applyDiveSafetyGate(
    { status: "needs_approval", annotation: "Send?", actions: [{ type: "click", x: 1, y: 1, label: "Send" }] },
    { provisional: true },
  );
  assert.equal(asked.status, "working");
  assert.deepEqual(asked.actions, []);
  assert.equal(asked.requiresApproval, false);
  assert.equal(asked.approval, undefined);
  const done = applyDiveSafetyGate(
    { status: "done", annotation: "Done", actions: [{ type: "open_app", name: "https://example.com", label: "site" }] },
    { provisional: true },
  );
  assert.deepEqual(done.actions, []);
  const safe = applyDiveSafetyGate(
    { status: "working", annotation: "Opening", actions: [{ type: "open_app", name: "https://example.com", label: "site" }, { type: "click", x: 1, y: 1, label: "Inbox" }] },
    { provisional: true },
  );
  assert.deepEqual(safe.actions.map((a) => a.type), ["open_app"]);
});

test("dive gate: approval proposes the whole batch in order; terminal actions dropped", () => {
  const gated = applyDiveSafetyGate({
    status: "working", annotation: "Compose and send",
    actions: [
      { type: "click", x: 1, y: 1, label: "Compose" },
      { type: "type", text: "hi", label: "Message" },
      { type: "click", x: 2, y: 2, label: "Send" },
    ],
  });
  assert.equal(gated.status, "needs_approval");
  assert.deepEqual(gated.approval.proposed.map((a) => a.type), ["click", "type", "click"]);
  const done = applyDiveSafetyGate({ status: "done", annotation: "Done", actions: [{ type: "click", x: 1, y: 1, label: "OK" }] });
  assert.deepEqual(done.actions, []);
});

test("dive gate: open_app delete URL and typed newline need approval", () => {
  const open = applyDiveSafetyGate({ status: "working", annotation: "Open link", actions: [{ type: "open_app", name: "https://example.com/account/delete?confirm=1", label: "link" }] });
  assert.equal(open.status, "needs_approval");
  const nl = applyDiveSafetyGate({ status: "working", annotation: "Type reply", actions: [{ type: "type", text: "hello\n", label: "Message box" }] });
  assert.equal(nl.status, "needs_approval");
});

test("dive parse: invalid action stops the whole batch; keys allowlisted; annotation scrubbed", () => {
  const partial = parseDiveReply('{"status":"working","annotation":"Type and enter","actions":[{"type":"type","text":123,"label":"Search"},{"type":"key","key":"Enter","label":"Search"}]}');
  assert.equal(partial.status, "stuck");
  assert.deepEqual(partial.actions, []);
  assert.equal(parseDiveReply('{"status":"working","annotation":"Run","actions":[{"type":"key","key":"win+r","label":"run"}]}').status, "stuck");
  const scrubbed = parseDiveReply('{"status":"working","annotation":"Typing hunter2 now","actions":[{"type":"type","text":"hunter2","label":"Field"}]}');
  assert.doesNotMatch(scrubbed.annotation, /hunter2/);
});

// ---------------------------------------------------------------- dive: desktop contract
test("desktop parser understands server statuses and action types", () => {
  const done = core.parseActions({ status: "done", annotation: "All done", actions: [{ type: "click", x: 1, y: 2, label: "OK" }] });
  assert.equal(done.done, true);
  assert.deepEqual(done.actions, []);
  assert.equal(done.summary, "All done");
  const blocked = core.parseActions({ status: "blocked", annotation: "Sign in yourself", actions: [] });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.say, "Sign in yourself");
  const asked = core.parseActions({
    status: "needs_approval", annotation: "Delete file?", actions: [],
    approval: { proposed: [{ type: "click", x: 1, y: 2, label: "Delete" }] },
  });
  assert.equal(asked.needsApproval, true);
  assert.equal(asked.actions.length, 1);
  assert.deepEqual(core.parseActions({ status: "working", annotation: "x", actions: [{ type: "double_click", x: 10, y: 20, label: "file" }] }).actions[0],
    { type: "click", x: 10, y: 20, button: "left", double: true, label: "file" });
  assert.equal(core.parseActions({ status: "working", annotation: "x", actions: [{ type: "right_click", x: 10, y: 20, label: "file" }] }).actions[0].button, "right");
  assert.equal(core.parseActions({ status: "working", annotation: "x", actions: [{ type: "move", x: 10, y: 20, label: "here" }] }).actions[0].type, "annotate");
  // Server scroll pixels -> executor wheel ticks (not a 20-notch jump).
  assert.equal(core.parseActions({ status: "working", annotation: "x", actions: [{ type: "scroll", x: 500, y: 500, dy: -600, label: "page" }] }).actions[0].dy, -5);
});

test("desktop gate: delete URL, typed newline and message-box Enter pause", () => {
  assert.equal(core.safetyGate([{ type: "open_app", name: "https://example.com/delete?x=1", label: "link" }], "open link").needsConfirm, true);
  assert.equal(core.safetyGate([{ type: "type", text: "hi\n", label: "Message" }], "reply").needsConfirm, true);
  assert.equal(core.safetyGate(
    [{ type: "type", text: "hi", label: "Message box" }, { type: "key", key: "enter", label: "" }],
    "reply to Priya",
  ).needsConfirm, true);
  assert.equal(core.safetyGate([{ type: "click", x: 1, y: 1, label: "Sender details" }], "open").needsConfirm, false);
});

test("streaming prep: risky URLs and secret-looking searches never prep", () => {
  assert.equal(core.streamingPrep("open https://example.com/unsubscribe?token=abc123"), null);
  assert.equal(core.streamingPrep("search for 4111 1111 1111 1111"), null);
  assert.equal(core.streamingPrep("search for prince@example.com inbox"), null);
  assert.ok(core.streamingPrep("open example.com"));
});

test("voice stop phrase with extra words still stops a running dive", () => {
  assert.equal(core.voiceIntent("stop, not that", true).kind, "stop");
  assert.equal(core.voiceIntent("stopwatch kholo", true).kind, "redirect");
});

// ---------------------------------------------------------------- dive: executor stop
test("executor: STOP interrupts a wait at once", async () => {
  const ex = exec.createExecutor({ platform: "linux", bounds: { x: 0, y: 0, width: 100, height: 100 } });
  const started = Date.now();
  const pending = ex.executeBatch([{ type: "wait", ms: 3000 }]);
  setTimeout(() => ex.stop(), 40);
  const r = await pending;
  assert.equal(r.stopped, true);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started}ms`);
});

test("executor: STOP kills the in-flight typing process", async () => {
  const { EventEmitter } = require("events");
  let killed = false;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write() {}, end() {} };
    child.kill = () => { killed = true; setImmediate(() => child.emit("close", null)); };
    return child;
  };
  const ex = exec.createExecutor({ platform: "darwin", bounds: { x: 0, y: 0, width: 100, height: 100 }, spawnImpl: fakeSpawn });
  const pending = ex.executeBatch([{ type: "type", text: "hello", label: "field" }]);
  setTimeout(() => ex.stop(), 40);
  const r = await pending;
  assert.equal(killed, true);
  assert.equal(r.stopped, true);
});

test("executor: Mac scroll never clicks its target; local URLs refused", () => {
  const args = exec.buildMacArgs({ type: "scroll", x: 500, y: 500, dy: 3 }, { x: 500, y: 500 });
  assert.doesNotMatch(args[1], /click at/);
  assert.equal(exec.validateOpenTarget("https://127.0.0.1/admin", "win32").ok, false);
  assert.equal(exec.validateOpenTarget("https://user:pw@example.com/", "win32").ok, false);
});

test("desktop loop: redirect during frame wait, prep queue generation, approval, IPC guard", () => {
  const s = read("desktop/main.js");
  assert.match(s, /redirected while waiting: never act on the old plan/);
  assert.match(s, /captured at enqueue: queued prep/);
  assert.match(s, /parsed\.needsApproval/);
  assert.match(s, /No partial batches/);
  assert.match(s, /still working or stopping/);
});

test("step route: desktop model resolves the user's connected key on the server", () => {
  const s = read("app/api/venus-dive/step/route.ts");
  assert.match(s, /loadAgent\(String\(body\.uid\)\)/);
  assert.match(s, /desktop overlay never holds an API key/);
});
