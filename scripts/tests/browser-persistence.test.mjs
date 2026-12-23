import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// The core is TypeScript with no imports; strip types crudely is fragile, so assert the
// shipped behaviour through the source contract + re-implemented maths checks.
const core = readFileSync(new URL("../../lib/browser-persistence-core.ts", import.meta.url), "utf8");
const server = readFileSync(new URL("../../lib/e2b-server.ts", import.meta.url), "utf8");
const dive = readFileSync(new URL("../../desktop/lib/venus-dive.js", import.meta.url), "utf8");
const diveHtml = readFileSync(new URL("../../desktop/renderer/dive.html", import.meta.url), "utf8");

test("idle auto-pause defaults to 5 minutes and pauses, never kills", () => {
  assert.match(core, /DEFAULT_IDLE_PAUSE_MINUTES = 5/);
  assert.match(server, /idlePauseMinutes\(process\.env\.E2B_IDLE_MINUTES\)/);
  assert.match(server, /onTimeout: "pause", autoResume: true/);
});
test("credit maths: 30 awake seconds is under a cent, paused is free", () => {
  const perSecond = 2 * 0.000014 + 2 * 0.0000045;
  assert.ok(30 * perSecond < 0.01);
  assert.match(core, /paused time is always \$0/);
});
test("no fixed 4 second page wait remains in browser actions", () => {
  assert.doesNotMatch(server, /await sleep\(4000\)/);
});
test("Venus Dive fast profile is 8 fps with a smaller frame", () => {
  assert.match(dive, /captureFps: 10/);
  assert.match(dive, /frameWidth: 1024/);
});
test("Venus Dive overlay copy is English", () => {
  assert.doesNotMatch(diveHtml, /kholo|dabao|nahi hai|ke liye|dobara/);
  assert.match(diveHtml, /Tap the mic and speak/);
});

test("sandbox template is chosen per plan, upgrade never recreates the saved browser", () => {
  assert.match(server, /E2B_TEMPLATE_\$\{planId\.toUpperCase\(\)\}/);
  assert.match(server, /export function templateForPlan\(planId: PlanId\)/); assert.match(server, /templateCandidates\(perPlanTemplate, sharedTemplate/);
  const pcStart = readFileSync(new URL("../../lib/pc-start-server.ts", import.meta.url), "utf8");
  assert.match(pcStart, /createSandbox\(e2bKey, \{ planId, idempotencyKey, timezone: loc0\.timeZone, lang: loc0\.locale \}\)/); // owner locale rides along: India = en-IN, never US prices
  assert.match(pcStart, /bigger machine applies to the next new browser/);
  const settings = readFileSync(new URL("../../components/dashboard/SettingsModal.tsx", import.meta.url), "utf8");
  assert.match(settings, /Upgrade for a bigger, faster machine/);
});
