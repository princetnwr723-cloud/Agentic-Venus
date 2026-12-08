// There is no free plan and no free trial: every account must buy a plan, and that is enforced on the SERVER.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const billing = read("lib/billing-server.ts");
const worker = read("lib/agent/worker.ts");
const plans = read("lib/plans.ts");

test("there is no free plan to choose: only paid plans are sellable", () => {
  assert.match(plans, /sellablePlans = \(\) => PLANS\.filter\(\(p\) => p\.price > 0\)/);
  assert.match(read("components/dashboard/PlansPanel.tsx"), /sellablePlans\(\)\.map/);
  assert.match(read("app/choose-plan/page.tsx"), /sellablePlans\(\)\.map/);
});

test("the trial is gone from the plan definitions and the billing code", () => {
  assert.equal(/export const TRIAL\b/.test(plans), false);
  for (const word of ["trialToolBlock", "trialAlreadyUsed", "trialOfSale", "TRIAL_MS", "TRIAL_GRACE_MS", "trialPlan"]) {
    assert.equal(billing.includes(word), false, `${word} must not exist any more`);
  }
  assert.match(billing, /export type Access = "none" \| "paid";/);
});

test("an old trial record gives no access", () => {
  assert.match(billing, /if \(d\.trial\) return "free";/);
});

test("a person with no paid plan is refused by every gate", () => {
  assert.match(billing, /if \(c\.access === "none"\) throw noAccess\(\);/g);
  assert.equal((billing.match(/throw noAccess\(\)/g) || []).length >= 4, true);
  assert.match(billing, /if \(accessOf\(doc\) === "none"\) throw noAccess\(\);/);
  assert.match(billing, /NO_ACCESS_TEXT = "Choose a plan to use AgenticVenus/);
});

test("runs: startRun checks the plan first, no per-tool trial counting", () => {
  assert.match(worker, /await assertCanRun\(uid, a\.chatId\)/);
  assert.equal(worker.includes("trialToolBlock"), false);
});

test("buying a plan lifts the old limit hold at once", () => {
  assert.match(billing, /base\(uid\)\.doc\("latch"\)\.delete\(\)/);
  assert.match(billing, /await releaseAfterUpgrade\(uid,/);
});

test("a Paddle transaction that costs nothing never gives access", () => {
  assert.match(billing, /export function isFreeTransaction/);
  assert.match(read("app/api/billing/paddle/route.ts"), /if \(isFreeTransaction\(d\)\)/);
  assert.match(read("app/api/billing/paddle/route.ts"), /free_sale_ignored/);
});

test("checkout is always a normal paid checkout", () => {
  const co = read("app/api/billing/checkout/route.ts");
  assert.equal(/trial/i.test(co.replace(/There is no free trial/g, "")), false);
});

test("signed-in people without a plan are sent to the plan page, the old trial page is gone", () => {
  assert.match(read("components/AccessGate.tsx"), /router\.replace\("\/choose-plan"\)/);
  assert.match(read("app/layout.tsx"), /<AccessGate \/>/);
  assert.equal(existsSync(new URL("../../app/start-trial", import.meta.url)), false);
  assert.match(read("next.config.mjs"), /\/start-trial/);
});

test("the phone no longer has a local computer", () => {
  assert.equal(/native-computer/.test(read("components/NativeBridge.tsx")), false);
  assert.equal(/\/m\/computer/.test(read("app/m/page.tsx")), false);
});
