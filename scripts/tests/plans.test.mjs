// Three plans for sale (Pro $29 / Plus $59 / Max $100, 30 / 60 / 100 cloud hours) plus the internal no-plan state.
// Trial-only since 23 Dec 2026: no free agent usage; new accounts start with the $1/$5 trial.
// Paid plans are "Coming soon" until NEXT_PUBLIC_PAID_PLANS_OPEN=true. Only paid plans and the owner may use the platform's E2B key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { PLANS, planById, isPaid, sellablePlans, paidPlansOpen, nextPlan } from "../../lib/plans.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// lib/e2b-key.ts imports through the "@/" alias, which plain node cannot resolve: load a copy with the import made relative.
const dir = mkdtempSync(join(tmpdir(), "e2bkey-"));
writeFileSync(join(dir, "local-relay-core.ts"), readFileSync(new URL("../../lib/local-relay-core.ts", import.meta.url), "utf8"));
writeFileSync(join(dir, "e2b-key.ts"), readFileSync(new URL("../../lib/e2b-key.ts", import.meta.url), "utf8").replace('"@/lib/local-relay-core"', '"./local-relay-core.ts"'));
const { MANAGED_E2B_KEY, resolveE2bKey, isOwnE2bKey, pickE2bKey } = await import(join(dir, "e2b-key.ts"));

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const billing = read("lib/billing-server.ts");

test("exactly four plans with the right prices and cloud hours", () => {
  assert.deepEqual(PLANS.map((p) => [p.id, p.price, p.cloudHours]), [["free", 0, null], ["pro", 29, 30], ["plus", 59, 60], ["max", 100, 100]]);
  assert.deepEqual(sellablePlans().map((p) => p.id), ["pro", "plus", "max"]);
  assert.equal(planById("pro").pcSeconds, 30 * 3600);
  assert.equal(planById("plus").pcSeconds, 60 * 3600);
  assert.equal(planById("max").pcSeconds, 100 * 3600);
  assert.equal(planById("free").pcSeconds, null);
});

test("every plan is bring your own AI, with a weekly token pool (22 Dec limits)", () => {
  assert.deepEqual(PLANS.map((p) => p.tokens), [5_000_000, 20_000_000, 50_000_000, 100_000_000]);
  for (const p of PLANS) assert.ok(p.features.some((f) => f.label === "Bring your own AI" && f.included), p.id);
  for (const p of PLANS) assert.ok(p.features.some((f) => f.label === "Unlimited coworkers" && f.included), p.id);
});

test("Free needs its own E2B key, paid plans do not", () => {
  assert.equal(planById("free").ownE2bKey, true);
  for (const id of ["pro", "plus", "max"]) assert.equal(planById(id).ownE2bKey, false);
});

test("old plan ids fold into Max, unknown ids are Free", () => {
  assert.equal(planById("ultra").id, "max");
  assert.equal(planById("max2x").id, "max");
  assert.equal(isPaid("ultra"), true);
  assert.equal(planById("nonsense").id, "free");
  assert.equal(nextPlan("max"), null);
});

test("paid plans are open by default (Gumroad), pausable by env", () => {
  assert.equal(paidPlansOpen(), true);
  assert.match(read("app/api/billing/checkout/route.ts"), /gumroad/);
});

test("the platform E2B key is only reachable with the marker, never from an empty value", () => {
  process.env.E2B_API_KEY = "platform-key-123";
  assert.equal(resolveE2bKey(MANAGED_E2B_KEY), "platform-key-123");
  assert.equal(resolveE2bKey(""), "");
  assert.equal(resolveE2bKey(undefined), "");
  assert.equal(resolveE2bKey("vault:e2b#abcd"), "");
  assert.equal(resolveE2bKey("e2b_my_own_key"), "e2b_my_own_key");
  assert.equal(isOwnE2bKey("e2b_my_own_key"), true);
  assert.equal(isOwnE2bKey(MANAGED_E2B_KEY), false);
  assert.equal(pickE2bKey("vault:e2b#abcd"), "vault:e2b#abcd");
  delete process.env.E2B_API_KEY;
});

test("a Free account can never carry the marker: request.ts strips it, every server picker checks the plan", () => {
  const req = read("lib/request.ts");
  assert.match(req, /managedCloudAllowed/);
  assert.match(req, /stripManagedMarker/);
  const srv = read("lib/e2b-key-server.ts");
  assert.match(srv, /managedCloudAllowed\(uid\)/);
  assert.match(billing, /export async function managedCloudAllowed/);
  assert.match(billing, /=== "paid"/);
  assert.equal(/pickE2bKey\(/.test(read("lib/pc-start-server.ts")), false, "server code uses pickE2bKeyFor");
  assert.equal(/MANAGED_E2B_KEY/.test(read("lib/artifact-run-server.ts")), false, "artifact runs use the person's own key on Free");
});

test("billing: trial-only — no-plan accounts cannot run, legacy trial records give nothing", () => {
  assert.match(billing, /export type Access = "free" \| "paid";/);
  assert.equal(billing.includes("noAccess"), false);
  // legacy removed-free-trial records still count as Free; a paid $1/$5 trial (trialing) gives access
  assert.match(billing, /if \(d\.trial && !d\.trialing\) return "free";/);
  assert.match(read("lib/billing-client.ts"), /"free" \| "paid"/);
});

test("the computer-hours limit is checked when a cloud computer is made", () => {
  assert.match(read("app/api/e2b/create/route.ts"), /assertPcAllowed\(String\(body\.uid\)\)/);
});

test("a Paddle transaction that costs nothing never gives access", () => {
  assert.match(billing, /export function isFreeTransaction/);
  assert.match(read("app/api/billing/paddle/route.ts"), /if \(isFreeTransaction\(d\)\)/);
});

test("pricing shows on the landing page, /pricing, the plan page and Settings from one price list", () => {
  // the redesigned landing page has its own pricing layout; prices still come from lib/plans.ts only
  assert.match(read("app/page.tsx"), /<Landing2/);
  assert.match(read("components/landing2/Landing2.tsx"), /<Pricing/);
  assert.match(read("components/landing2/Lower.tsx"), /id="pricing"/);
  assert.match(read("components/landing2/Lower.tsx"), /from "@\/lib\/plans"/);
  assert.ok(existsSync(new URL("../../app/pricing/page.tsx", import.meta.url)));
  assert.match(read("app/choose-plan/page.tsx"), /<PricingSection/);
  assert.match(read("components/dashboard/PlansPanel.tsx"), /<PlanCards/);
  assert.equal(existsSync(new URL("../../components/dashboard/TrialGate.tsx", import.meta.url)), true, "trial screen after signup/login, dismissible to history");
});

test("bigger cloud machine on paid plans, with honest awake cost", async () => {
  const { machineForPlan, machineLabel, machineCostPerHourUsd } = await import("../../lib/plans.ts");
  assert.deepEqual(PLANS.map((p) => [p.id, p.machine.vCpu, p.machine.ramGiB]),
    [["free", 2, 2], ["pro", 4, 4], ["plus", 4, 8], ["max", 8, 8]]);
  assert.deepEqual(machineForPlan("ultra"), { vCpu: 8, ramGiB: 8 }); // legacy folds into Max
  assert.deepEqual(machineForPlan("nonsense"), { vCpu: 2, ramGiB: 2 });
  assert.equal(machineLabel("pro"), "4 vCPU · 4 GB RAM");
  // E2B list rates: $0.000014/vCPU-s + $0.0000045/GiB-s, paused = $0
  assert.ok(Math.abs(machineCostPerHourUsd("free") - 0.1332) < 0.001);
  assert.ok(Math.abs(machineCostPerHourUsd("pro") - 0.2664) < 0.001);
  assert.ok(Math.abs(machineCostPerHourUsd("plus") - 0.3312) < 0.001);
  assert.ok(Math.abs(machineCostPerHourUsd("max") - 0.5328) < 0.001);
  // included hours at full use stay well under the plan price
  for (const p of PLANS) if (p.cloudHours) assert.ok(machineCostPerHourUsd(p.id) * p.cloudHours < p.price, p.id);
  for (const p of PLANS) assert.ok(p.features.some((f) => f.label === "Cloud machine size"), p.id);
});
