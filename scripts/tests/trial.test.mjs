import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  TRIAL_DAYS, TRIAL_PRICE, TRIAL_HOURS, TRIAL_FULL_PRICE, TRIAL_FULL_HOURS,
  trialChargeAt, trialOfferCopy, trialEligibility, pcLimitSeconds,
  trialActivationDecision, trialStatus, trialVariantBody, isOurTrialVariant,
  productIdOfVariant, resolveTrialVariant, planOfTrialVariantId,
} from "../../lib/trial-core.ts";
import { classifyWhopEvent, whopVariantKind } from "../../lib/whop-core.ts";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0); // 22 Dec 2026
const DAY = 86_400_000;
const ENV = {
  WHOP_API_KEY: "apik_test", WHOP_WEBHOOK_SECRET: "ws_test",
  WHOP_PLAN_PRO: "plan_pro", WHOP_PLAN_PLUS: "plan_plus", WHOP_PLAN_MAX: "plan_max",
  WHOP_PLAN_PRO_TRIAL: "plan_pro_trial",
};
const PERSISTED = { plus: "plan_plus_trial", max: "plan_max_trial" };
// Stand-in for billing-server's signed checkout metadata (trial flag inside the sig).
const verifySig = (uid, plan, sig, trial) => sig === `sig:${uid}:${plan}${trial ? ":trial" : ""}`;
const meta = (uid = "user1", plan = "pro", trial = true) => ({
  venus_uid: uid, venus_plan: plan,
  venus_sig: `sig:${uid}:${plan}${trial ? ":trial" : ""}`,
  ...(trial ? { venus_trial: "1" } : {}),
});
const classify = (event) => classifyWhopEvent(event, { env: ENV, verifySig, now: NOW, trialPlanIds: PERSISTED });

test("trial prices, days and hours caps are exactly Prince's offer", () => {
  assert.equal(TRIAL_DAYS, 3);
  assert.deepEqual(TRIAL_PRICE, { pro: 1, plus: 1, max: 5 });
  assert.deepEqual(TRIAL_HOURS, { pro: 3, plus: 3, max: 5 });
  assert.deepEqual(TRIAL_FULL_PRICE, { pro: 29, plus: 59, max: 100 });
  assert.deepEqual(TRIAL_FULL_HOURS, { pro: 30, plus: 60, max: 100 });
});

test("pricing copy: exact headline, charge date (today + 3 days) and cancel line", () => {
  const pro = trialOfferCopy("pro", NOW, "UTC");
  assert.equal(pro.headline, "$1 for 3 days, then $29/mo");
  assert.equal(pro.chargeAt, NOW + 3 * DAY);
  assert.equal(pro.chargeDate, "25 December 2026");
  assert.equal(pro.cancelLine, "Billed monthly · cancel anytime");
  assert.match(pro.hoursLine, /3 cloud hours in trial, then 30h\/mo/);
  assert.equal(trialOfferCopy("plus", NOW, "UTC").headline, "$1 for 3 days, then $59/mo");
  const max = trialOfferCopy("max", NOW, "UTC");
  assert.equal(max.headline, "$5 for 3 days, then $100/mo");
  assert.match(max.hoursLine, /5 cloud hours in trial, then 100h\/mo/);
  assert.equal(trialChargeAt(NOW), NOW + 3 * DAY);
});

test("eligibility: first-time only — ever-paid, trial-used, legacy, email and owner are out", () => {
  assert.equal(trialEligibility({}).eligible, true);
  assert.equal(trialEligibility({ trialUsedAt: NOW }).eligible, false);
  assert.equal(trialEligibility({ legacyTrial: true }).eligible, false);
  assert.equal(trialEligibility({ everPaidAt: NOW }).eligible, false);
  assert.equal(trialEligibility({ hadPaidPlan: true }).eligible, false);
  assert.equal(trialEligibility({ hasBillingRecord: true }).eligible, false);
  assert.equal(trialEligibility({ emailUsed: true }).eligible, false);
  assert.equal(trialEligibility({ owner: true }).eligible, false);
});

test("hours cap during trial, full hours after conversion", () => {
  assert.equal(pcLimitSeconds({ trialing: true, plan: "pro", planPcSeconds: 30 * 3600 }), 3 * 3600);
  assert.equal(pcLimitSeconds({ trialing: true, plan: "plus", planPcSeconds: 60 * 3600 }), 3 * 3600);
  assert.equal(pcLimitSeconds({ trialing: true, plan: "max", planPcSeconds: 100 * 3600 }), 5 * 3600);
  assert.equal(pcLimitSeconds({ trialing: false, plan: "pro", planPcSeconds: 30 * 3600 }), 30 * 3600);
  assert.equal(pcLimitSeconds({ trialing: false, plan: "free", planPcSeconds: null }), null);
});

test("trial activation decision: grant once, duplicate never re-grants, second trial refused", () => {
  assert.equal(trialActivationDecision(null, "mem_1", NOW), "grant");
  assert.equal(trialActivationDecision({ plan: "free", status: "ended" }, "mem_1", NOW), "grant");
  // Same membership again (activated + payment.succeeded / retry): duplicate.
  assert.equal(
    trialActivationDecision({ trialing: true, subscriptionId: "mem_1", trialUsedAt: NOW, status: "active", plan: "pro", accessUntil: NOW + 3 * DAY }, "mem_1", NOW),
    "duplicate");
  // A different membership after a trial was used: refused.
  assert.equal(
    trialActivationDecision({ trialing: false, subscriptionId: "mem_1", trialUsedAt: NOW, status: "ended", plan: "pro", accessUntil: 0 }, "mem_2", NOW),
    "blocked_trial_used");
  // Never downgrade a paying account into a trial.
  assert.equal(
    trialActivationDecision({ status: "active", plan: "plus", accessUntil: NOW + 20 * DAY, subscriptionId: "mem_9" }, "mem_2", NOW),
    "blocked_paid_plan");
});

test("trial status/banner: days left, charge amount/date, day-2 reminder, cancelled", () => {
  const doc = { trialing: true, plan: "pro", status: "active", trialEndsAt: NOW + 3 * DAY, cancelled: false };
  const s0 = trialStatus(doc, NOW, "UTC");
  assert.equal(s0.daysLeft, 3);
  assert.equal(s0.chargeAmount, 29);
  assert.equal(s0.chargeDate, "25 December 2026");
  assert.equal(s0.hoursCap, 3);
  assert.equal(s0.reminder, false);
  const s2 = trialStatus(doc, NOW + DAY + 1000, "UTC"); // day 2
  assert.equal(s2.daysLeft, 2);
  assert.equal(s2.reminder, true);
  const cancelled = trialStatus({ ...doc, cancelled: true }, NOW + DAY, "UTC");
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.reminder, false);
  assert.equal(trialStatus({ ...doc, trialing: false }, NOW, "UTC"), null);
  assert.equal(trialStatus({ ...doc, status: "ended" }, NOW, "UTC"), null);
});

test("trial variant body is the exact Whop shape ($1/$5 today, 3 days, then full price)", () => {
  assert.deepEqual(trialVariantBody("pro", "prod_1", "biz_1"), {
    product_id: "prod_1", account_id: "biz_1",
    title: "AgenticVenus Pro trial",
    description: "$1 for 3 days, then $29/month. Cancel anytime before the trial ends and pay nothing more.",
    billing_type: "renewal", billing_period: 30,
    initial_price: 1, renewal_price: 29, trial_period_days: 3,
    currency: "usd", visibility: "hidden",
    metadata: { venus_trial_plan: "pro", venus_trial: "1" },
  });
  const max = trialVariantBody("max", "prod_3");
  assert.equal(max.initial_price, 5);
  assert.equal(max.renewal_price, 100);
  assert.equal("account_id" in max, false);
  assert.equal(isOurTrialVariant({ ...trialVariantBody("plus", "prod_2"), id: "plan_x" }, "plus"), true);
  assert.equal(isOurTrialVariant({ ...trialVariantBody("plus", "prod_2"), initial_price: 0 }, "plus"), false);
});

test("product id is derived from the normal variant across API shapes", () => {
  assert.equal(productIdOfVariant({ product: { id: "prod_a" } }), "prod_a");
  assert.equal(productIdOfVariant({ product_id: "prod_b" }), "prod_b");
  assert.equal(productIdOfVariant({ data: { access_pass: { id: "prod_c" } } }), "prod_c");
  assert.equal(productIdOfVariant({}), "");
});

test("auto-create: env id wins, persisted id reuses, creation persists, list reuses ours", async () => {
  const boom = async () => { throw new Error("must not be called"); };
  // Env fallback: no Whop calls at all.
  assert.equal(await resolveTrialVariant("pro", {
    env: ENV, normalVariantId: "plan_pro",
    retrieveVariant: boom, listProductVariants: boom, createVariant: boom, save: boom,
  }), "plan_pro_trial");
  // Persisted: no Whop calls.
  assert.equal(await resolveTrialVariant("plus", {
    env: {}, persistedId: "plan_plus_trial", normalVariantId: "plan_plus",
    retrieveVariant: boom, listProductVariants: boom, createVariant: boom, save: boom,
  }), "plan_plus_trial");
  // Create once + persist; a second resolve with the persisted id creates nothing.
  let creates = 0; const saved = {};
  const deps = {
    env: {}, normalVariantId: "plan_max", companyId: "biz_1",
    retrieveVariant: async () => ({ product: { id: "prod_max" }, account: { id: "biz_1" } }),
    listProductVariants: async () => [{ id: "plan_max", renewal_price: 100 }],
    createVariant: async (body) => { creates += 1; assert.equal(body.initial_price, 5); return { id: "plan_max_trial" }; },
    save: async (plan, id, productId) => { saved[plan] = { id, productId }; },
  };
  assert.equal(await resolveTrialVariant("max", deps), "plan_max_trial");
  assert.equal(creates, 1);
  assert.deepEqual(saved.max, { id: "plan_max_trial", productId: "prod_max" });
  assert.equal(await resolveTrialVariant("max", { ...deps, persistedId: saved.max.id }), "plan_max_trial");
  assert.equal(creates, 1); // idempotent
  // Already created on Whop (Firestore lost): found in the product list, not recreated.
  const found = await resolveTrialVariant("max", {
    ...deps,
    listProductVariants: async () => [{ ...trialVariantBody("max", "prod_max"), id: "plan_existing_trial" }],
    createVariant: boom,
  });
  assert.equal(found, "plan_existing_trial");
  // No product derivable: "" so checkout falls back to normal pricing.
  assert.equal(await resolveTrialVariant("max", {
    ...deps, retrieveVariant: async () => ({}), createVariant: boom,
  }), "");
});

test("trial variant ids map back to plans (env + persisted); normal ids stay normal", () => {
  assert.equal(planOfTrialVariantId("plan_pro_trial", ENV, PERSISTED), "pro");
  assert.equal(planOfTrialVariantId("plan_max_trial", ENV, PERSISTED), "max");
  assert.equal(planOfTrialVariantId("plan_nope", ENV, PERSISTED), null);
  assert.deepEqual(whopVariantKind("plan_pro", ENV, PERSISTED), { plan: "pro", trial: false });
  assert.deepEqual(whopVariantKind("plan_plus_trial", ENV, PERSISTED), { plan: "plus", trial: true });
  assert.equal(whopVariantKind("plan_unknown", ENV, PERSISTED), null);
});

test("webhook: trialing membership grants a capped trial with the exact end date", () => {
  const a = classify({
    type: "membership.activated",
    data: {
      id: "mem_t1", status: "trialing", variant_id: "plan_pro_trial", metadata: meta(),
      current_period_start: new Date(NOW).toISOString(),
      current_period_end: new Date(NOW + 3 * DAY).toISOString(),
      manage_url: "https://whop.com/billing/manage/mem_t1",
      user: { email: "buyer@example.com" },
    },
  });
  assert.equal(a.kind, "activate");
  assert.equal(a.trial, true);
  assert.equal(a.plan, "pro");
  assert.equal(a.uid, "user1");
  assert.equal(a.trialEndsAt, NOW + 3 * DAY);
});

test("webhook: $1 payment.succeeded at trial start is a trial, never full hours", () => {
  const a = classify({
    type: "payment.succeeded",
    data: {
      id: "pay_t1", variant_id: "plan_pro_trial", membership_id: "mem_t1",
      billing_reason: "subscription_create",
      amount_charged: { amount: "1.00", currency: "usd" },
      metadata: meta(),
    },
  });
  assert.equal(a.kind, "activate");
  assert.equal(a.trial, true);
  // Even with no amount/reason evidence, a trial-variant payment stays capped.
  const bare = classify({
    type: "payment.succeeded",
    data: { id: "pay_t2", variant_id: "plan_max_trial", membership_id: "mem_t9", metadata: meta("user1", "max") },
  });
  assert.equal(bare.trial, true);
  assert.equal(bare.plan, "max");
});

test("webhook: conversion payment (renewal reason / full amount / active monthly) grants full plan", () => {
  const byReason = classify({
    type: "payment.succeeded",
    data: {
      id: "pay_c1", variant_id: "plan_pro_trial", membership_id: "mem_t1",
      billing_reason: "subscription_cycle",
      amount_charged: { amount: "29.00", currency: "usd" },
      metadata: meta(),
      membership: {
        id: "mem_t1", status: "active",
        current_period_start: new Date(NOW + 3 * DAY).toISOString(),
        current_period_end: new Date(NOW + 33 * DAY).toISOString(),
      },
    },
  });
  assert.equal(byReason.kind, "activate");
  assert.equal(byReason.trial, false);
  assert.equal(byReason.periodMs, 30 * DAY);
  const byAmount = classify({
    type: "payment.succeeded",
    data: {
      id: "pay_c2", variant_id: "plan_plus_trial", membership_id: "mem_t2",
      amount_charged: { amount: "59.00", currency: "usd" },
      metadata: meta("user1", "plus"),
    },
  });
  assert.equal(byAmount.trial, false);
  const byMembership = classify({
    type: "membership.updated",
    data: {
      id: "mem_t1", status: "active", variant_id: "plan_pro_trial", metadata: meta(),
      current_period_start: new Date(NOW + 3 * DAY).toISOString(),
      current_period_end: new Date(NOW + 33 * DAY).toISOString(),
    },
  });
  assert.equal(byMembership.kind, "activate");
  assert.equal(byMembership.trial, false);
});

test("webhook: cancel during trial keeps access till trial end; end event returns to Free", () => {
  const cancel = classify({
    type: "membership.updated",
    data: { id: "mem_t1", status: "trialing", cancel_at_period_end: true, variant_id: "plan_pro_trial", metadata: meta() },
  });
  assert.equal(cancel.kind, "cancel_scheduled");
  const end = classify({
    type: "membership.updated",
    data: { id: "mem_t1", status: "canceled", variant_id: "plan_pro_trial", metadata: meta() },
  });
  assert.equal(end.kind, "end");
});

test("webhook: failed conversion is past_due (grace), refund of the $1 ends the trial", () => {
  const failed = classify({
    type: "payment.failed",
    data: { id: "pay_f1", variant_id: "plan_pro_trial", membership_id: "mem_t1", billing_reason: "subscription_cycle", metadata: meta() },
  });
  assert.equal(failed.kind, "past_due");
  const refund = classify({
    type: "refund.created",
    data: { id: "ref_1", status: "succeeded", payment_id: "pay_t1", membership_id: "mem_t1", metadata: meta() },
  });
  assert.equal(refund.kind, "end");
  assert.equal(refund.why, "whop refund");
  const soon = classify({ type: "membership.trial_ending_soon", data: { id: "mem_t1", metadata: meta() } });
  assert.equal(soon.kind, "ignore");
});

test("webhook: forged trial metadata or unknown trial variant never activates a trial", () => {
  const forged = classify({
    type: "membership.activated",
    data: {
      id: "mem_x", status: "trialing", variant_id: "plan_pro_trial",
      metadata: { venus_uid: "victim", venus_plan: "pro", venus_trial: "1", venus_sig: "forged" },
    },
  });
  assert.equal(forged.uid, ""); // server resolves from its own index only
  // Unknown variant + no signed trial metadata: never honoured.
  const unknown = classify({
    type: "membership.activated",
    data: { id: "mem_y", status: "trialing", variant_id: "plan_someone_elses_trial", metadata: meta("user1", "pro", false) },
  });
  assert.equal(unknown.kind, "unclaimed");
  // Unknown variant but OUR signed trial metadata (auto-create race, id not
  // persisted yet): capped trial still activates for the bound account.
  const raced = classify({
    type: "membership.activated",
    data: { id: "mem_z", status: "trialing", variant_id: "plan_just_created_trial", metadata: meta() },
  });
  assert.equal(raced.kind, "activate");
  assert.equal(raced.trial, true);
  assert.equal(raced.uid, "user1");
  // Trial flag flipped without re-signing: signature no longer matches.
  const flipped = classify({
    type: "payment.succeeded",
    data: {
      id: "pay_x", variant_id: "plan_pro",
      metadata: { venus_uid: "user1", venus_plan: "pro", venus_trial: "1", venus_sig: "sig:user1:pro" },
    },
  });
  assert.equal(flipped.uid, "");
});

test("server wiring: auto-create triggers, once_per_variant, persisted ids, no owner-email UI", () => {
  const server = readFileSync(new URL("../../lib/whop-server.ts", import.meta.url), "utf8");
  assert.match(server, /ensureTrialVariantsAuto\(\); \/\/ \$1\/\$5 trial variants/);
  assert.match(server, /collection\("ops"\)\.doc\("whopTrialVariants"\)/);
  assert.match(server, /trial_eligibility: "once_per_variant"/);
  assert.match(server, /"Idempotency-Key": `venus-trial-\$\{plan\}-v1`/);
  assert.match(server, /trialPlanIds: await persistedTrialPlanIds\(\)/);
  assert.match(server, /activateTrialPlan\(uid, plan/);
  // Wallets still automatic, verification file still ships, no owner-email button.
  assert.match(server, /ensureWalletsAuto\(\); \/\/ Apple\/Google Pay/);
  assert.doesNotMatch(server, /isOwner|OWNER_EMAILS|OWNER_UIDS/);
  const status = readFileSync(new URL("../../app/api/status/route.ts", import.meta.url), "utf8");
  assert.match(status, /ensureWalletsAuto\(\);/);
  assert.match(status, /ensureTrialVariantsAuto\(\);/);
  assert.match(status, /trials/);
  assert.ok(existsSync(new URL("../../public/.well-known/apple-developer-merchantid-domain-association", import.meta.url)));
  const embed = readFileSync(new URL("../../components/billing/WhopCheckoutEmbed.tsx", import.meta.url), "utf8");
  assert.match(embed, /CheckoutElement/); // express Apple Pay / Google Pay row lives in the full element
  const billing = readFileSync(new URL("../../lib/billing-server.ts", import.meta.url), "utf8");
  assert.match(billing, /trialUsedAt: Date\.now\(\)/);
  assert.match(billing, /everPaidAt: Number\(cur\?\.everPaidAt/);
  assert.doesNotMatch(billing, /trialUsedAt: FieldValue\.delete\(\)/); // never cleared
});

test("UI wiring: trial copy on cards/checkout, banner + Settings state, English only", () => {
  const cards = readFileSync(new URL("../../components/plans/PlanCards.tsx", import.meta.url), "utf8");
  assert.match(cards, /trialOfferCopy/);
  assert.match(cards, /for 3 days, then \$\{p\.price\}\/mo/);
  assert.match(cards, /Billed monthly/);
  assert.match(cards, /Start for/);
  assert.doesNotMatch(cards, /First full charge|cancelLine|hoursLine/);
  const checkout = readFileSync(new URL("../../app/checkout/page.tsx", import.meta.url), "utf8");
  assert.match(checkout, /cancel anytime/);
  assert.match(checkout, /mo from/);
  assert.match(checkout, /Total today/);
  const panel = readFileSync(new URL("../../components/dashboard/PlansPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /trial\.chargeDate/);
  assert.match(panel, /cancel anytime below/);
  const banner = readFileSync(new URL("../../components/dashboard/TrialBanner.tsx", import.meta.url), "utf8");
  assert.match(banner, /days left|day\{trial\.daysLeft/);
  assert.match(banner, /Manage or cancel/);
  const layout = readFileSync(new URL("../../app/dashboard/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /TrialBanner/);
});
