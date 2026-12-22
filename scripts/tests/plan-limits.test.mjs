// Plan limits (Prince, 22 Dec 2026 evening) + live/in-chat Venus Dive cores.
// Coworkers are UNLIMITED on every plan including Free (18:55 correction):
// no total-coworker cap anywhere. Parallel + group caps stay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  PLAN_LIMITS, TRIAL_TOKEN_CAP, TRIAL_DIVE_MINUTES_CAP, COWORKERS_UNLIMITED,
  weekStartUtc, weekEndUtc, monthStartUtc, tokenState, diveState,
  canRunParallel, groupMaxFor, uploadMaxBytes, limitLines,
} from "../../lib/plan-limits.ts";
import { frameChange, shouldSendFrame, cropForChange, normaliseElementMap, measuredFps } from "../../lib/dive-live-core.ts";
import {
  inChatDiveTransition, diveDeviceCheck, diveContextFromChat, diveSummaryMessage, diveUpsellMessage,
} from "../../lib/in-chat-dive-core.ts";

const require = createRequire(import.meta.url);
const desktopCore = require("../../desktop/lib/venus-dive.js");
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("limits table is exactly Prince's numbers", () => {
  assert.deepEqual(
    ["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].tokensPerWeek),
    [5_000_000, 20_000_000, 50_000_000, 100_000_000]);
  assert.deepEqual(
    ["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].cloudHoursPerMonth),
    [null, 30, 60, 100]); // Free: own E2B key
  assert.deepEqual(
    ["free", "pro", "plus", "max"].map((id) => [PLAN_LIMITS[id].machine.vCpu, PLAN_LIMITS[id].machine.ramGiB]),
    [[2, 2], [4, 4], [4, 8], [8, 8]]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].storageGB), [2, 10, 25, 50]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].parallelCloudBrowsers), [1, 2, 3, 5]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].parallelAgents), [1, 3, 6, 10]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].groupMax), [2, 6, 6, 6]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].diveSessionCapMinutes), [5, 15, 30, 60]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].pcsConnected), [1, 2, 3, 5]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].pcAgentHoursPerWeek), [2, 20, 50, 120]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].parallelPcAgents), [1, 2, 3, 5]);
  assert.deepEqual(["free", "pro", "plus", "max"].map((id) => PLAN_LIMITS[id].uploadMaxMB), [10, 25, 50, 100]);
  assert.deepEqual(TRIAL_TOKEN_CAP, { pro: 5_000_000, plus: 5_000_000, max: 10_000_000 });
  assert.deepEqual(TRIAL_DIVE_MINUTES_CAP, { pro: 10, plus: 10, max: 20 });
});

test("coworkers unlimited: no total cap in limits, pricing or creation", () => {
  assert.equal(COWORKERS_UNLIMITED, true);
  for (const id of ["free", "pro", "plus", "max"]) {
    assert.equal("coworkers" in PLAN_LIMITS[id], false, id);
    assert.equal("totalCoworkers" in PLAN_LIMITS[id], false, id);
    assert.ok(limitLines(id).includes("Unlimited coworkers"), id);
  }
  assert.doesNotMatch(read("lib/plans.ts"), /3 coworkers|10 coworkers|25 coworkers/);
  assert.match(read("lib/billing-server.ts"), /coworkers: "unlimited"/);
});

test("token week resets Monday UTC; 80% warns, 100% exhausts, % left exposed", () => {
  const wed = Date.UTC(2026, 11, 23, 12); // Wed 23 Dec 2026
  assert.equal(new Date(weekStartUtc(wed)).getUTCDay(), 1);
  assert.equal(weekEndUtc(wed) - weekStartUtc(wed), 7 * 86_400_000);
  assert.equal(monthStartUtc(wed), Date.UTC(2026, 11, 1));
  const at80 = tokenState({ plan: "free", usedThisWeek: 4_000_000, now: wed });
  assert.equal(at80.warn80, true);
  assert.equal(at80.exhausted, false);
  assert.equal(at80.pctLeft, 20);
  const at100 = tokenState({ plan: "free", usedThisWeek: 5_000_000, now: wed });
  assert.equal(at100.exhausted, true);
  assert.equal(at100.pctLeft, 0);
  const trial = tokenState({ plan: "pro", usedThisWeek: 1_000_000, trialing: true, trialUsed: 5_000_000, now: wed });
  assert.equal(trial.limit, 5_000_000);
  assert.equal(trial.exhausted, true);
});

test("dive buckets: Free separate 5/10, paid combined, session cap, 1-min warning", () => {
  const freeIn = diveState({ plan: "free", bucket: "in-chat", usedInChatMinutes: 5, usedStandaloneMinutes: 0 });
  assert.equal(freeIn.exhausted, true);
  const freeOut = diveState({ plan: "free", bucket: "standalone", usedInChatMinutes: 5, usedStandaloneMinutes: 0 });
  assert.equal(freeOut.minutesLeft, 10); // separate bucket untouched
  const pro = diveState({ plan: "pro", bucket: "standalone", usedInChatMinutes: 150, usedStandaloneMinutes: 49 });
  assert.equal(pro.limitMinutes, 200);
  assert.equal(pro.minutesLeft, 1);
  assert.equal(pro.warn1Min, true);
  const session = diveState({ plan: "free", bucket: "in-chat", usedInChatMinutes: 0, usedStandaloneMinutes: 0, sessionElapsedMinutes: 4.5 });
  assert.equal(session.sessionCapMinutes, 5);
  assert.equal(session.warn1Min, true);
  const trial = diveState({ plan: "max", bucket: "in-chat", usedInChatMinutes: 0, usedStandaloneMinutes: 0, trialing: true, trialUsedMinutes: 20 });
  assert.equal(trial.exhausted, true);
});

test("parallel, group and upload caps", () => {
  assert.equal(canRunParallel("free", 0), true);
  assert.equal(canRunParallel("free", 1), false);
  assert.equal(canRunParallel("max", 9), true);
  assert.equal(canRunParallel("max", 10), false);
  assert.equal(groupMaxFor("free"), 2);
  assert.equal(groupMaxFor("plus"), 6);
  assert.equal(uploadMaxBytes("free"), 10 * 1024 * 1024);
  assert.equal(uploadMaxBytes("max"), 100 * 1024 * 1024);
});

test("live frame change detection: unchanged dropped, changed sent, crop localised", () => {
  const base = { data: new Float32Array(100 * 100).fill(100), width: 100, height: 100 };
  const same = { data: new Float32Array(100 * 100).fill(101), width: 100, height: 100 };
  const changedData = new Float32Array(100 * 100).fill(100);
  for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) changedData[y * 100 + x] = 255;
  const changed = { data: changedData, width: 100, height: 100 };
  assert.equal(frameChange(base, same).changed, false);
  const c = frameChange(base, changed);
  assert.equal(c.changed, true);
  assert.ok(c.box && c.box.x >= 390 && c.box.x <= 410);
  assert.equal(shouldSendFrame({ change: frameChange(base, same), sentBefore: true, msSinceLastSend: 100 }), false);
  assert.equal(shouldSendFrame({ change: c, sentBefore: true, msSinceLastSend: 100 }), true);
  assert.equal(shouldSendFrame({ change: frameChange(base, same), force: true, sentBefore: true }), true);
  const crop = cropForChange(c.box);
  assert.ok(crop && crop.w < 1000 && crop.h < 1000);
  assert.equal(cropForChange({ x: 0, y: 0, w: 1000, h: 1000 }), null);
  assert.equal(measuredFps([0, 100, 200, 300], 300), 10);
  assert.deepEqual(
    normaliseElementMap([{ label: "Send", role: "button", x: 900, y: 950 }, { label: "", x: 1, y: 1 }, { label: "Bad", x: 2000, y: 1 }]),
    [{ label: "Send", role: "button", x: 900, y: 950 }]);
  // desktop mirror helpers agree
  assert.deepEqual(desktopCore.normaliseElements([{ name: "Send", x: 900, y: 950 }]),
    [{ label: "Send", role: "", x: 900, y: 950 }]);
  assert.ok(desktopCore.cropFromDiff({ x: 40, y: 40, w: 20, h: 20 }, 100, 100));
  assert.equal(desktopCore.cropFromDiff({ x: 0, y: 0, w: 100, h: 100 }, 100, 100), null);
});

test("in-chat dive state transitions, phone rule, context and summary", () => {
  let p = "idle";
  p = inChatDiveTransition(p, "tap"); assert.equal(p, "checking");
  p = inChatDiveTransition(p, "minutes-ok"); assert.equal(p, "diving");
  p = inChatDiveTransition(p, "needs-approval"); assert.equal(p, "approval");
  p = inChatDiveTransition(p, "approved"); assert.equal(p, "diving");
  p = inChatDiveTransition(p, "stop"); assert.equal(p, "returning");
  p = inChatDiveTransition(p, "summary-posted"); assert.equal(p, "done");
  assert.equal(inChatDiveTransition("checking", "phone"), "needs-computer");
  assert.equal(inChatDiveTransition("checking", "minutes-exhausted"), "exhausted");
  assert.match(diveDeviceCheck({ width: 390, hasDisplayMedia: false }).message, /Open AgenticVenus on your computer/);
  assert.equal(diveDeviceCheck({ width: 390, hasDisplayMedia: false, isDesktopApp: true }).ok, true);
  assert.match(diveUpsellMessage(), /\$1 for 3 days/);
  const ctx = diveContextFromChat({
    agentName: "Maya",
    messages: [{ role: "user", content: "Check my inbox" }, { role: "assistant", content: "Two new mails." }],
    draft: "Open the second one",
  });
  assert.match(ctx, /You are Maya/);
  assert.match(ctx, /Check my inbox/);
  assert.match(ctx, /Open the second one/);
  assert.match(diveSummaryMessage({ agentName: "Maya", outcome: "done", detail: "Opened it.", minutesUsed: 2 }),
    /Venus Dive finished \(2 dive minutes used\)\. Opened it\./);
  assert.match(diveSummaryMessage({ agentName: "Maya", outcome: "stopped" }), /Venus Dive stopped/);
});

test("wiring: composer button, server enforcement, simple trial copy kept", () => {
  assert.match(read("components/dashboard/ChatComposer.tsx"), /InChatDive/);
  assert.match(read("components/dashboard/InChatDive.tsx"), /getDisplayMedia/);
  assert.match(read("components/dashboard/InChatDive.tsx"), /STOP/);
  assert.match(read("lib/billing-server.ts"), /meterDiveStep/);
  assert.match(read("lib/billing-server.ts"), /assertCloudBrowserSlot/);
  assert.match(read("app/api/venus-dive/step/route.ts"), /bucket/);
  assert.match(read("desktop/main.js"), /collectElementMap/);
  assert.match(read("desktop/main.js"), /cropFromDiff/);
  const plans = read("lib/plans.ts");
  assert.match(plans, /AI tokens/);
  assert.match(plans, /Venus Dive/);
  // Trial copy itself is unchanged (trial-core owns it).
  const trial = read("lib/trial-core.ts");
  assert.match(trial, /Billed monthly · cancel anytime/);
});
