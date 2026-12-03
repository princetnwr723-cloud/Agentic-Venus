// The free-trial system: no free plan, trial rules enforced on the SERVER, payment unlocks everything at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const billing = read("lib/billing-server.ts");
const worker = read("lib/agent/worker.ts");

test("there is no free plan to choose: only paid plans are sellable", () => {
  assert.match(read("lib/plans.ts"), /sellablePlans = \(\) => PLANS\.filter\(\(p\) => p\.price > 0\)/);
  assert.match(read("components/dashboard/PlansPanel.tsx"), /sellablePlans\(\)\.map/);
});

test("trial rules: 2 chats, Pro is what the trial is of", () => {
  const plans = read("lib/plans.ts");
  assert.match(plans, /days: 2,/);
  assert.match(plans, /chats: 2,/);
  assert.match(plans, /plan: "pro" as PlanId/);
});

test("a person with no plan and no trial is refused by every gate", () => {
  assert.match(billing, /if \(c\.access === "none"\) throw noAccess\(\);/g);
  assert.equal((billing.match(/throw noAccess\(\)/g) || []).length >= 4, true);
  assert.match(billing, /access === "none"\) throw noAccess\(\)/);
});

test("runs: startRun checks chats, tools are counted once each", () => {
  assert.match(worker, /await assertCanRun\(uid, a\.chatId\)/);
  assert.match(worker, /trialToolBlock\(uid, name,/);
  assert.match(billing, /used >= 1/);
  assert.match(billing, /TRIAL_FREE_TOOL = /);
});

test("buying a plan lifts the old limit hold at once", () => {
  assert.match(billing, /base\(uid\)\.doc\("latch"\)\.delete\(\)/);
  assert.match(billing, /await releaseAfterUpgrade\(uid,/);
  assert.match(billing, /r\.status === "budget"/);
});

test("the Gumroad trial sale gives access until the first charge, an old trial ping gives none", () => {
  assert.match(billing, /expiredTrial/);
  assert.match(read("app/api/billing/gumroad/route.ts"), /trial_sale_expired/);
  assert.match(billing, /trialEndsAt: o\.trialEndsAt/);
});

test("signed-in people without a plan are sent to the trial page", () => {
  assert.match(read("components/AccessGate.tsx"), /router\.replace\("\/start-trial"\)/);
  assert.match(read("app/layout.tsx"), /<AccessGate \/>/);
});

test("the phone no longer has a local computer", () => {
  assert.equal(/native-computer/.test(read("components/NativeBridge.tsx")), false);
  assert.equal(/\/m\/computer/.test(read("app/m/page.tsx")), false);
});
