// Venus Dive desktop core + executor: everything testable without a real Windows/Mac screen.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../../desktop/lib/venus-dive.js");
const exec = require("../../desktop/lib/dive-executor.js");

test("model note is the exact guidance copy and both best models lead the list", () => {
  assert.equal(core.MODEL_NOTE, "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one.");
  assert.deepEqual(core.MODELS.slice(0, 2).map((m) => m.label), ["GPT-6.3 Astra", "Fable 5.2"]);
  assert.equal(core.modelById("nope").id, "gpt-6.3-astra");
  assert.ok(core.SPEED_PROFILES.fast.frameWidth < core.SPEED_PROFILES.balanced.frameWidth);
  assert.ok(core.SPEED_PROFILES.fast.intervalMs < core.SPEED_PROFILES.balanced.intervalMs);
});

test("parser accepts objects, arrays and fenced JSON; clamps coords; stops at done", () => {
  const a = core.parseActions({ say: "Opening…", actions: [{ type: "click", x: 1200, y: -5, label: "Chrome" }, { type: "type", text: "hello" }] });
  assert.equal(a.actions[0].x, 1000);
  assert.equal(a.actions[0].y, 0);
  assert.equal(a.say, "Opening…");
  const b = core.parseActions("```json\n[{\"type\":\"key\",\"key\":\"Enter\"},{\"type\":\"done\",\"summary\":\"ok\"},{\"type\":\"click\",\"x\":1,\"y\":1}]\n```");
  assert.equal(b.actions.length, 2);
  assert.equal(b.done, true);
  assert.equal(b.summary, "ok");
  const c = core.parseActions("not json");
  assert.equal(c.actions.length, 0);
  assert.ok(c.errors.length);
});

test("parser rejects unknown actions, bad coords and non-allowlisted keys", () => {
  const r = core.parseActions({ actions: [
    { type: "shell", command: "rm -rf /" },
    { type: "click", x: "left", y: 10 },
    { type: "key", key: "win+r" },
    { type: "key", key: "ctrl+alt+delete" },
    { type: "scroll", x: 500, y: 500 },
    { type: "wait", ms: 999999 },
  ] });
  assert.deepEqual(r.actions, [{ type: "wait", ms: 5000 }]);
  assert.ok(r.errors.length >= 4);
  assert.equal(core.isSafeKey("Cmd+C"), true);
  assert.equal(core.isSafeKey("f12"), false);
});

test("safety gate pauses before send/delete/pay/password/submit, not before normal steps", () => {
  const risky = core.parseActions({ actions: [
    { type: "click", x: 900, y: 900, label: "Send" },
    { type: "click", x: 10, y: 10, label: "Delete account" },
    { type: "type", text: "hunter2", label: "Password" },
    { type: "click", x: 5, y: 5, label: "Pay now" },
    { type: "key", key: "delete" },
  ] }).actions;
  const gate = core.safetyGate(risky, "send the email");
  assert.equal(gate.needsConfirm, true);
  assert.equal(gate.risky.length, 5);
  const safe = core.parseActions({ actions: [
    { type: "click", x: 100, y: 100, label: "Search" },
    { type: "type", text: "flights to Delhi", label: "Search box" },
    { type: "key", key: "enter" },
    { type: "scroll", x: 500, y: 500, dy: 3 },
  ] }).actions;
  assert.equal(core.safetyGate(safe, "search for flights").needsConfirm, false);
  // Enter is risky when the command itself is about sending.
  assert.equal(core.safetyGate([{ type: "key", key: "enter", label: "" }], "send this message").needsConfirm, true);
});

test("frame-diff: identical frames are unchanged, a moved block is found with its box", () => {
  const w = 64, h = 48;
  const a = Buffer.alloc(w * h * 4, 10);
  const same = core.frameDiff(a, Buffer.from(a), w, h);
  assert.equal(same.changed, false);
  assert.equal(same.ratio, 0);
  assert.equal(same.box, null);
  const b = Buffer.from(a);
  for (let y = 10; y < 20; y++) for (let x = 20; x < 32; x++) { const i = (y * w + x) * 4; b[i] = 240; }
  const diff = core.frameDiff(a, b, w, h);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.box, { x: 20, y: 10, w: 12, h: 10 });
  assert.ok(diff.tilesChanged > 0 && diff.tilesChanged < diff.tilesTotal);
  // Tiny noise under the threshold does not count as change (cursor blink etc.).
  const c = Buffer.from(a); c[0] = 200;
  assert.equal(core.frameDiff(a, c, w, h).changed, false);
  // Mismatched buffers are treated as changed (safe: take a fresh look).
  assert.equal(core.frameDiff(a, Buffer.alloc(8), w, h).changed, true);
});

test("batching merges waits/scrolls and isolates risky actions behind the confirm pause", () => {
  const actions = core.parseActions({ actions: [
    { type: "wait", ms: 200 }, { type: "wait", ms: 300 },
    { type: "scroll", x: 500, y: 500, dy: 2 }, { type: "scroll", x: 500, y: 500, dy: 3 },
    { type: "click", x: 900, y: 900, label: "Send" },
    { type: "annotate", x: 100, y: 100, label: "here" },
    { type: "done", summary: "ok" },
  ] }).actions;
  const batches = core.batchActions(actions, "send it");
  assert.deepEqual(batches.map((b) => b.map((x) => x.type)), [
    ["wait", "scroll"], ["click"], ["annotate"], ["done"],
  ]);
  assert.equal(batches[0][0].ms, 500);
  assert.equal(batches[0][1].dy, 5);
});

test("coordinate mapping lands inside the display bounds", () => {
  assert.deepEqual(core.toScreenPoint({ x: 500, y: 500 }, { x: 0, y: 0, width: 1920, height: 1080 }), { x: 960, y: 540 });
  assert.deepEqual(core.toScreenPoint({ x: 1000, y: 0 }, { x: 100, y: 50, width: 800, height: 600 }), { x: 900, y: 50 });
  assert.equal(core.toScreenPoint({ x: "x", y: 1 }, { x: 0, y: 0, width: 10, height: 10 }), null);
});

test("injection: typed text never enters script text on macOS or Windows", () => {
  const evil = '"; rm -rf /; $(reboot) `id` \' & | > <';
  const mac = exec.buildMacArgs({ type: "type", text: evil }, null);
  assert.equal(mac[1].includes(evil), false); // fixed script only
  assert.equal(mac[mac.length - 1], evil); // text is a plain argv item
  const win = exec.buildWinScript({ type: "type", text: evil }, null);
  assert.equal(win.includes(evil), false);
  assert.equal(win.includes("rm -rf"), false); // base64 only
  assert.match(win, /FromBase64String\('[A-Za-z0-9+/=]+'\)/);
  // SendKeys metacharacters are escaped so text cannot become key chords.
  assert.equal(exec.escapeSendKeys("a+b(c){d}"), "a{+}b{(}c{)}{{}d{}}");
  assert.equal(exec.winSendKeysFor("cmd+c"), "^c");
  assert.equal(exec.winSendKeysFor("win+r"), null);
});

test("injection: open_app only allows https URLs and known apps, never paths or shell syntax", () => {
  assert.equal(exec.validateOpenTarget("https://example.com/x", "win32").ok, true);
  assert.equal(exec.validateOpenTarget("http://example.com", "win32").ok, false);
  assert.equal(exec.validateOpenTarget("Chrome", "darwin").app, "Google Chrome");
  assert.equal(exec.validateOpenTarget("chrome; rm -rf /", "win32").ok, false);
  assert.equal(exec.validateOpenTarget("../../bin/sh", "darwin").ok, false);
  assert.equal(exec.validateOpenTarget("powershell -enc AAAA", "win32").ok, false);
  assert.equal(exec.validateOpenTarget("SomeRandomBinary", "win32").ok, false);
});

test("executor spawns fixed argv with shell:false and validates points/keys", async () => {
  const calls = [];
  const fakeSpawn = (file, args, opts) => {
    calls.push({ file, args, opts });
    const { EventEmitter } = require("events");
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write() {}, end() {} };
    setImmediate(() => child.emit("close", 0));
    return child;
  };
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const mac = exec.createExecutor({ platform: "darwin", bounds, spawnImpl: fakeSpawn });
  assert.equal((await mac.execute({ type: "click", x: 500, y: 500, button: "left", label: "OK" })).ok, true);
  assert.equal(calls[0].file, "osascript");
  assert.equal(calls[0].opts.shell, false);
  assert.deepEqual(calls[0].args.slice(-2), ["960", "540"]);
  assert.equal((await mac.execute({ type: "key", key: "win+r" })).ok, false);
  const win = exec.createExecutor({ platform: "win32", bounds, spawnImpl: fakeSpawn });
  assert.equal((await win.execute({ type: "click", x: 0, y: 0, button: "left" })).ok, true);
  assert.equal(calls[1].file, "powershell.exe");
  assert.equal(calls[1].opts.shell, false);
  const linux = exec.createExecutor({ platform: "linux", bounds, spawnImpl: fakeSpawn });
  assert.match((await linux.execute({ type: "click", x: 1, y: 1 })).error, /Windows and Mac/);
});

test("step request matches the backend contract shape", () => {
  const body = core.buildStepRequest({
    command: "open chrome", model: "fable-5.2", speed: "fast", step: 2,
    frame: { width: 1280, height: 720, data: "AAAA" },
    display: { width: 1920, height: 1080, scaleFactor: 1.25 },
    history: [{ step: 0, actions: ["click:Chrome"] }],
  });
  assert.equal(body.model, "fable-5.2");
  assert.equal(body.coordinateSpace, 1000);
  assert.equal(body.frame.mime, "image/jpeg");
  assert.equal(body.display.scaleFactor, 1.25);
});

test("live stream pipeline: latest frame wins, unchanged skipped, stale dropped", () => {
  const pipe = core.createFramePipeline(core.SPEED_PROFILES.fast);
  assert.equal(pipe.offer(0, null).accepted, true); // first frame
  assert.equal(pipe.offer(200, 0.0001).accepted, false); // unchanged: never sent
  assert.equal(pipe.offer(400, 0.05).accepted, true); // changed: replaces pending
  const taken = pipe.take(450);
  assert.equal(taken.seq, 3); // newest, not the queued older one
  assert.equal(pipe.take(500), null); // nothing pending
  // stale frame is dropped, not sent
  pipe.offer(1000, 0.05);
  const stale = pipe.take(1000 + core.SPEED_PROFILES.fast.staleFrameMs + 1);
  assert.equal(stale.stale, true);
  // forced frame (voice redirect) goes through even if unchanged-looking
  assert.equal(pipe.offer(5000, 0, true).accepted, true);
  assert.equal(pipe.take(5100).force, true);
  const s = pipe.stats();
  assert.equal(s.captured, 5);
  assert.ok(s.droppedStale >= 2);
  assert.equal(s.skippedUnchanged, 1);
});

test("live stream profiles: Fast captures faster than Balanced", () => {
  assert.ok(core.SPEED_PROFILES.fast.captureFps >= 4);
  assert.ok(core.SPEED_PROFILES.balanced.captureFps >= 1);
  assert.ok(core.SPEED_PROFILES.fast.captureFps > core.SPEED_PROFILES.balanced.captureFps);
});

test("telemetry: measured fps and rolling latency", () => {
  const t = core.createTelemetry();
  for (let i = 0; i <= 10; i++) t.noteCapture(i * 200); // 5 fps for 2s
  t.noteLatency(800); t.noteLatency(1000);
  const snap = t.snapshot(2000);
  assert.ok(snap.fps >= 4.5 && snap.fps <= 5.5, `fps ${snap.fps}`);
  assert.equal(snap.latencyMs, 900);
});

test("live mic: state machine, Hinglish interrupt, voice intent", () => {
  assert.equal(core.micTransition("off", "toggle_on"), "listening");
  assert.equal(core.micTransition("listening", "interim"), "hearing");
  assert.equal(core.micTransition("hearing", "final"), "listening");
  assert.equal(core.micTransition("hearing", "silence"), "listening");
  assert.equal(core.micTransition("listening", "toggle_off"), "off");
  assert.equal(core.micTransition("listening", "denied"), "denied");
  assert.equal(core.micTransition("denied", "toggle_on"), "denied");
  assert.equal(core.isInterruptCommand("ruko, pehle ye karo"), true);
  assert.equal(core.isInterruptCommand("band karo isko"), true);
  assert.equal(core.isInterruptCommand("open chrome please"), false);
  assert.deepEqual(core.voiceIntent("Chrome kholo", false), { kind: "command", text: "Chrome kholo" });
  assert.equal(core.voiceIntent("pehle mail check karo", true).kind, "redirect");
  assert.equal(core.voiceIntent("band karo", true).kind, "stop");
  assert.equal(core.voiceIntent("  ", true).kind, "ignore");
});

test("step request carries live stream meta and redirect", () => {
  const body = core.buildStepRequest({
    command: "mail kholo", model: "fable-5.2", speed: "fast", step: 3,
    frame: { width: 1280, height: 720, data: "abc" },
    display: { width: 1920, height: 1080, scaleFactor: 1 },
    history: [], stream: { frameSeq: 42, capturedAt: 123, changedRatio: 0.03 },
    redirect: "pehle ye karo",
  });
  assert.equal(body.stream.live, true);
  assert.equal(body.stream.frameSeq, 42);
  assert.equal(body.redirect, "pehle ye karo");
  assert.deepEqual(body.screen, { width: 1920, height: 1080 });
});

test("executor interrupt halts the batch but is not a full stop", async () => {
  const ex = exec.createExecutor({ platform: "linux", bounds: { x: 0, y: 0, width: 100, height: 100 } });
  ex.interrupt();
  const r = await ex.executeBatch([{ type: "wait", ms: 1 }, { type: "wait", ms: 1 }]);
  assert.equal(r.interrupted, true);
  assert.equal(ex.stopped, false);
  ex.clearInterrupt();
  const ok = await ex.executeBatch([{ type: "wait", ms: 1 }]);
  assert.equal(ok.ok, true);
});
