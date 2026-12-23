// Cloud-computer speed: pure logic (lib/cloud-speed-core.ts) + runner source assertions.
// The runner is a template string, so its speed features are asserted on the source text.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  LatestFrameBuffer, frameHash, isUnchanged, UnchangedTracker,
  speedProfile, adaptiveSpeed, planBatch, BATCH_MAX, BATCH_ALLOWED, BATCH_FORBIDDEN,
  RedirectQueue, LatencyStats, latencyAverages,
} from "../../lib/cloud-speed-core.ts";

const runner = fs.readFileSync(new URL("../../lib/pc-runner-script.ts", import.meta.url), "utf8");

test("LatestFrameBuffer: latest wins, stale frames counted as dropped", () => {
  const buf = new LatestFrameBuffer();
  assert.equal(buf.take(), null);
  buf.push("f1", 100);
  buf.push("f2", 200); // f1 never taken -> stale
  buf.push("f3", 300); // f2 stale too
  assert.equal(buf.dropped, 2);
  assert.equal(buf.peek(), "f3");
  assert.deepEqual(buf.take(), { frame: "f3", at: 300 });
  assert.equal(buf.take(), null);
  buf.push("f4", 400);
  assert.equal(buf.dropped, 2, "taking clears the slot, so the next push drops nothing");
  assert.equal(buf.taken, 1);
  assert.equal(buf.pushed, 4);
});

test("frameHash / unchanged detection", () => {
  const a = new Uint8Array([1, 2, 3, 4, 5]);
  const b = new Uint8Array([1, 2, 3, 4, 5]);
  const c = new Uint8Array([1, 2, 3, 4, 6]);
  assert.equal(frameHash(a), frameHash(b));
  assert.notEqual(frameHash(a), frameHash(c));
  assert.notEqual(frameHash(a), frameHash(new Uint8Array([1, 2, 3, 4])));
  assert.equal(frameHash("abc"), frameHash("abc"));
  assert.ok(isUnchanged(frameHash(a), frameHash(b)));
  assert.ok(!isUnchanged("", frameHash(a)), "no previous frame is never unchanged");
  assert.ok(!isUnchanged(frameHash(a), ""));
  const t = new UnchangedTracker();
  assert.equal(t.observe("h1"), false);
  assert.equal(t.observe("h1"), true); assert.equal(t.streak, 1);
  assert.equal(t.observe("h1"), true); assert.equal(t.streak, 2);
  assert.equal(t.observe("h2"), false); assert.equal(t.streak, 0);
});

test("adaptive fps: Fast 5 / Balanced 2, backs off when the screen stops changing", () => {
  assert.deepEqual(speedProfile("fast"), { mode: "fast", fps: 5, settleMs: 300 });
  assert.deepEqual(speedProfile("balanced"), { mode: "balanced", fps: 2, settleMs: 600 });
  assert.equal(speedProfile("nonsense").fps, 5, "unknown mode falls back to fast");
  assert.equal(adaptiveSpeed({ mode: "fast", unchangedStreak: 0 }).fps, 5);
  assert.equal(adaptiveSpeed({ mode: "fast", unchangedStreak: 3 }).fps, 2);
  assert.equal(adaptiveSpeed({ mode: "fast", unchangedStreak: 9 }).fps, 1);
  assert.ok(adaptiveSpeed({ mode: "fast", unchangedStreak: 9 }).settleMs >= 300);
  assert.equal(adaptiveSpeed({ mode: "balanced", unchangedStreak: 0 }).settleMs, 600);
});

test("batch planner: predictable screen steps pass, max 6", () => {
  const ok = planBatch({ type: "batch", actions: [
    { type: "click", x: 10, y: 20 }, { type: "type", text: "hello" }, { type: "key", keys: "Return" },
    { type: "double", x: 1, y: 2 }, { type: "right", x: 3, y: 4 }, { type: "scroll", x: 5, y: 6, direction: "up", amount: 99 },
  ] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.actions.map((a) => a.type), ["click", "type", "key", "double_click", "right_click", "scroll"]);
  assert.equal(ok.actions[5].amount, 15, "scroll amount clamped");
  assert.equal(planBatch([{ type: "wait", seconds: 99 }]).actions[0].seconds, 5, "wait clamped");
  assert.equal(BATCH_MAX, 6);
  const seven = Array.from({ length: 7 }, () => ({ type: "wait", seconds: 1 }));
  assert.equal(planBatch(seven).ok, false);
  assert.match(planBatch(seven).error, /max is 6/);
  assert.equal(planBatch([]).ok, false);
  assert.equal(planBatch(null).ok, false);
  assert.equal(planBatch({ actions: "nope" }).ok, false);
});

test("batch planner: approval/tool/shell/fill_card/login can never ride in a batch", () => {
  for (const bad of ["ask_user", "tool", "shell", "shell_check", "fill_card", "login_with", "need_login", "browse", "done", "ensure", "open_url", "batch"]) {
    const plan = planBatch([{ type: "click", x: 1, y: 1 }, { type: bad }]);
    assert.equal(plan.ok, false, bad + " must be rejected");
    assert.deepEqual(plan.actions, [], "all-or-nothing: nothing executes");
  }
  for (const bad of BATCH_FORBIDDEN) assert.ok(!BATCH_ALLOWED.includes(bad), bad + " not in allow-list");
  assert.equal(planBatch([{ type: "click" }]).ok, false, "click needs coordinates");
  assert.equal(planBatch([{ type: "type" }]).ok, false, "type needs text");
  assert.equal(planBatch([{ type: "key", keys: " " }]).ok, false, "key needs keys");
  assert.equal(planBatch([{ type: "teleport", x: 1, y: 1 }]).ok, false, "unknown types rejected");
});

test("redirect queue: latest instruction wins", () => {
  const q = new RedirectQueue();
  assert.equal(q.pending, false);
  assert.equal(q.push("   "), false, "blank redirect ignored");
  assert.equal(q.push("open Gmail"), true);
  assert.equal(q.push("no - open Drive instead"), true);
  assert.equal(q.superseded, 1);
  assert.equal(q.peek(), "no - open Drive instead");
  assert.equal(q.take().text, "no - open Drive instead");
  assert.equal(q.take(), null);
  assert.equal(q.received, 2);
});

test("latency stats: averages and unchanged rate", () => {
  const stats = new LatencyStats();
  stats.record({ captureMs: 100, modelMs: 1000, stepMs: 1500, unchanged: false });
  stats.record({ captureMs: 200, modelMs: 500, stepMs: 900, unchanged: true });
  const s = stats.summary();
  assert.equal(s.steps, 2);
  assert.equal(s.avgCaptureMs, 150);
  assert.equal(s.avgModelMs, 750);
  assert.equal(s.avgStepMs, 1200);
  assert.equal(s.unchanged, 1);
  assert.equal(s.unchangedRate, 0.5);
  assert.equal(s.last.unchanged, true);
  assert.deepEqual(latencyAverages([]), { steps: 0, unchanged: 0, unchangedRate: 0, avgCaptureMs: 0, avgModelMs: 0, avgStepMs: 0, last: null });
  assert.equal(latencyAverages([{ captureMs: -5, modelMs: NaN }]).avgCaptureMs, 0, "bad samples count as 0, never NaN");
});

// ---------------------------------------------------------------- runner source
test("runner v22: JPEG screenshot, PNG fallback, hash, capture timing", () => {
  assert.match(runner, /PC_RUNNER_VERSION = "27"/); // v26: click/scroll stability, suggestion select, loop detector
  assert.match(runner, /-resize '1280x>' -quality 72 -strip/);
  assert.match(runner, /image\/jpeg/);
  assert.match(runner, /image\/png/, "PNG fallback kept");
  assert.match(runner, /function frameHash\(buf\)/);
  assert.match(runner, /captureMs: Date\.now\(\) - t0/);
});

test("runner: unchanged frame skips the vision upload (text-only call)", () => {
  assert.match(runner, /shot\.hash === prevHash/);
  assert.match(runner, /screen is UNCHANGED since the last screenshot/);
  assert.match(runner, /image: unchanged \? undefined :/);
});

test("runner: batch actions execute without a model round-trip, safely", () => {
  assert.match(runner, /"batch"/);
  assert.match(runner, /function validateBatch\(a\)/);
  assert.match(runner, /BATCH_ALLOWED = \{click: 1, double_click: 1, right_click: 1, type: 1, key: 1, scroll: 1, wait: 1\}/);
  assert.match(runner, /list\.length > 6/);
  assert.match(runner, /BATCH REJECTED/);
  assert.match(runner, /remaining steps were NOT run/, "stops on error");
  assert.match(runner, /NEVER batch an outward or approval step/, "prompt instructs safe batching");
  assert.match(runner, /predictable/, "prompt instructs batching predictable steps");
});

test("runner: redirect polls redirect.txt and aborts the in-flight model call", () => {
  assert.match(runner, /BASE \+ "\/redirect\.txt"/);
  assert.match(runner, /readRedirect\(\)/);
  assert.match(runner, /new AbortController\(\)/);
  assert.match(runner, /ctl\.abort\(new Error\("REDIRECT"\)\)/);
  assert.match(runner, /async function post\(url, headers, body, signal\)/);
  assert.match(runner, /async function callOnce\(messages, signal\)/);
  assert.match(runner, /async function llm\(messages, signal\)/);
  assert.match(runner, /Discarded the stale reply/);
  assert.match(runner, /REDIRECT - NEW INSTRUCTION FROM THE USER \(latest wins/);
  assert.match(runner, /emit\("info", "Redirect received/);
});

test("runner: faster settle/typing/tokens, speed stats saved, no sleep(1200)", () => {
  assert.ok(!runner.includes("sleep(1200)"), "the old 1200ms settle/poll is gone");
  assert.match(runner, /await sleep\(300\); recOk = false;/, "screen-action settle is 300ms");
  assert.match(runner, /"--delay", 8/, "typing delay 25 -> 8");
  assert.ok(!runner.includes('"--delay", 25'));
  assert.match(runner, /let MAXTOK = 4096;/);
  assert.match(runner, /MAX_TIERS = \[4096, 2048, 1024\]/);
  assert.match(runner, /save\(\{speed: \{captureMs: shot\.captureMs, modelMs: modelMs, stepMs: Date\.now\(\) - stepT0, unchanged: unchanged\}\}\)/);
});

test("runner template string stays clean: no backticks or dollar-brace inside the source", () => {
  const a = runner.indexOf("String.raw`") + "String.raw`".length;
  const b = runner.lastIndexOf("`;");
  const inner = runner.slice(a, b);
  assert.ok(!inner.includes("`"), "no backticks in runner source");
  assert.ok(!inner.includes("${"), "no dollar-brace in runner source");
});
