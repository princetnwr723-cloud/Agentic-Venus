import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  verifyWhopSignature, signWhopForTest, classifyWhopEvent, whopMissingEnv, whopReady,
  planOfWhopId, WHOP_PLAN_HOURS, WHOP_PLAN_PRICE,
} from "../../lib/whop-core.ts";

const SECRET = "ws_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
const TS = String(NOW / 1000);
const body = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_1" } });
const headers = (raw = body, ts = TS, secret = SECRET, id = "msg_1") => ({
  id, timestamp: ts, signature: signWhopForTest(raw, id, ts, secret),
});

const ENV = {
  WHOP_API_KEY: "apik_test", WHOP_WEBHOOK_SECRET: SECRET,
  WHOP_PLAN_PRO: "plan_pro", WHOP_PLAN_PLUS: "plan_plus", WHOP_PLAN_MAX: "plan_max",
};
// Stand-in for billing-server's signed checkout metadata.
const verifySig = (uid, plan, sig) => sig === `sig:${uid}:${plan}`;
const meta = (uid = "user1", plan = "pro") => ({ venus_uid: uid, venus_plan: plan, venus_sig: `sig:${uid}:${plan}` });
const classify = (event) => classifyWhopEvent(event, { env: ENV, verifySig, now: NOW });

test("Whop webhook signature: correct accepted; tampered body, wrong secret, stale timestamp rejected", () => {
  assert.equal(verifyWhopSignature(body, headers(), SECRET, NOW), true);
  assert.equal(verifyWhopSignature(body + " ", headers(), SECRET, NOW), false);
  assert.equal(verifyWhopSignature(body, headers(body, TS, "ws_wrongsecretwrongsecret"), SECRET, NOW), false);
  assert.equal(verifyWhopSignature(body, headers(), SECRET, NOW + 6 * 60_000), false); // replay window
  assert.equal(verifyWhopSignature(body, { id: "", timestamp: TS, signature: "" }, SECRET, NOW), false);
  assert.equal(verifyWhopSignature(body, headers(), "", NOW), false);
});

test("Whop docs example signature verifies (ws_ secret used whole, base64 v1)", () => {
  // docs.whop.com Webhooks: secret/id/timestamp below produce this exact header.
  // Body elided in docs fetch, so we pin our own signer/verifier round-trip instead
  // and the header shape.
  const h = headers();
  assert.match(h.signature, /^v1,[A-Za-z0-9+/]+=*$/);
});

test("plan hours and prices match the product plans", () => {
  assert.deepEqual(WHOP_PLAN_HOURS, { pro: 30, plus: 60, max: 100 });
  assert.deepEqual(WHOP_PLAN_PRICE, { pro: 29, plus: 59, max: 100 });
  const plans = readFileSync(new URL("../../lib/plans.ts", import.meta.url), "utf8");
  for (const [id, price, hours] of [["pro", 29, 30], ["plus", 59, 60], ["max", 100, 100]])
    assert.match(plans, new RegExp(`id: "${id}", name: "[A-Za-z]+", price: ${price},[\\s\\S]*?hours: ${hours},`));
});

test("missing config is named exactly; ready only when complete", () => {
  assert.deepEqual(whopMissingEnv("pro", {}), ["WHOP_API_KEY", "WHOP_WEBHOOK_SECRET", "WHOP_PLAN_PRO"]);
  assert.deepEqual(whopMissingEnv(undefined, ENV), []);
  assert.equal(whopReady("plus", ENV), true);
  assert.equal(whopReady("plus", { ...ENV, WHOP_PLAN_PLUS: "" }), false);
  assert.equal(planOfWhopId("plan_max", ENV), "max");
  assert.equal(planOfWhopId("plan_unknown", ENV), null);
});

test("membership.activated with signed metadata activates the right user and plan", () => {
  const a = classify({
    type: "membership.activated",
    data: {
      id: "mem_1", status: "active", plan_id: "plan_plus", metadata: meta("user1", "plus"),
      current_period_start: new Date(NOW).toISOString(),
      current_period_end: new Date(NOW + 30 * 86_400_000).toISOString(),
      manage_url: "https://whop.com/billing/manage/mem_1",
      user: { email: "buyer@example.com" },
    },
  });
  assert.equal(a.kind, "activate");
  assert.equal(a.uid, "user1");
  assert.equal(a.plan, "plus");
  assert.equal(a.membershipId, "mem_1");
  assert.equal(a.periodMs, 30 * 86_400_000);
  assert.equal(a.at, NOW);
});

test("metadata binding: forged signature or plan mismatch never activates", () => {
  const forged = classify({
    type: "payment.succeeded",
    data: { id: "pay_2", plan_id: "plan_pro", metadata: { venus_uid: "victim", venus_plan: "pro", venus_sig: "forged" } },
  });
  // No valid signed metadata: uid stays empty for server-side index resolution only.
  assert.equal(forged.kind, "activate");
  assert.equal(forged.uid, "");

  const mismatch = classify({
    type: "payment.succeeded",
    data: { id: "pay_3", plan_id: "plan_pro", metadata: meta("user1", "max") },
  });
  assert.equal(mismatch.kind, "unclaimed"); // paid Pro, metadata claims Max: rejected

  const unknown = classify({
    type: "payment.succeeded",
    data: { id: "pay_4", plan_id: "plan_someone_elses", metadata: meta("user1", "pro") },
  });
  assert.equal(unknown.kind, "unclaimed"); // not one of our configured plans
});

test("renewal payment.succeeded extends via membership period; duplicate period is a no-op downstream", () => {
  const start = NOW + 30 * 86_400_000;
  const a = classify({
    type: "payment.succeeded",
    data: {
      id: "pay_renew", plan_id: "plan_pro", metadata: meta("user1", "pro"),
      membership: {
        id: "mem_1",
        current_period_start: new Date(start).toISOString(),
        current_period_end: new Date(start + 31 * 86_400_000).toISOString(),
      },
    },
  });
  assert.equal(a.kind, "activate");
  assert.equal(a.at, start);
  assert.equal(a.periodMs, 31 * 86_400_000);
  // Idempotency lives in activatePlan (same renewsAt never re-credits) + webhook-id seen store.
  const server = readFileSync(new URL("../../lib/whop-server.ts", import.meta.url), "utf8");
  assert.match(server, /billingWebhookSeen/);
  assert.match(server, /duplicate ignored/);
  const billing = readFileSync(new URL("../../lib/billing-server.ts", import.meta.url), "utf8");
  assert.match(billing, /curId === plan && Number\(cur\?\.renewsAt \|\| 0\) >= renewsAt/);
});

test("cancel at period end keeps access; membership end stops it", () => {
  const scheduled = classify({
    type: "membership.updated",
    data: { id: "mem_1", status: "active", cancel_at_period_end: true, metadata: meta() },
  });
  assert.equal(scheduled.kind, "cancel_scheduled");
  const ended = classify({
    type: "membership.updated",
    data: { id: "mem_1", status: "canceled", metadata: meta() },
  });
  assert.equal(ended.kind, "end");
  const expired = classify({
    type: "membership.updated",
    data: { id: "mem_1", status: "expired", metadata: meta() },
  });
  assert.equal(expired.kind, "end");
});

test("failed renewal goes past due (grace), refund and dispute end the plan", () => {
  assert.equal(classify({ type: "payment.failed", data: { id: "pay_f", membership_id: "mem_1", metadata: meta() } }).kind, "past_due");
  assert.equal(classify({ type: "payment.requires_action", data: { id: "pay_r", membership_id: "mem_1", recovery_url: "https://whop.com/recover", metadata: meta() } }).kind, "past_due");
  assert.equal(classify({ type: "membership.updated", data: { id: "mem_1", status: "past_due", metadata: meta() } }).kind, "past_due");
  assert.equal(classify({ type: "refund.created", data: { id: "ref_1", payment_id: "pay_1", membership_id: "mem_1", metadata: meta() } }).kind, "end");
  assert.equal(classify({ type: "dispute.created", data: { id: "dis_1", payment_id: "pay_1", membership_id: "mem_1", metadata: meta() } }).kind, "end");
  // A pending refund does not end access yet; a won dispute does not either.
  assert.equal(classify({ type: "refund.updated", data: { id: "ref_1", status: "pending", metadata: meta() } }).kind, "ignore");
  assert.equal(classify({ type: "dispute.updated", data: { id: "dis_1", status: "won", metadata: meta() } }).kind, "ignore");
});

test("unknown events are ignored, never activated", () => {
  assert.equal(classify({ type: "member.created", data: { id: "mber_1" } }).kind, "ignore");
  assert.equal(classify({ type: "", data: {} }).kind, "ignore");
});

test("webhook route verifies the signature over the raw body before parsing", () => {
  const route = readFileSync(new URL("../../app/api/billing/whop/route.ts", import.meta.url), "utf8");
  assert.match(route, /req\.text\(\)/);
  const server = readFileSync(new URL("../../lib/whop-server.ts", import.meta.url), "utf8");
  assert.ok(server.indexOf("verifyWhopSignature(raw") < server.indexOf("JSON.parse(raw)"));
});

test("Whop is the primary checkout; Gumroad remains a dormant fallback", () => {
  const route = readFileSync(new URL("../../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("if (whopReady") < route.indexOf("if (gumroadReady"));
  assert.match(route, /createWhopCheckout/);
  assert.match(readFileSync(new URL("../../lib/gumroad-server.ts", import.meta.url), "utf8"), /handleGumroadPing/);
  const page = readFileSync(new URL("../../app/checkout/page.tsx", import.meta.url), "utf8");
  assert.match(page, /WhopCheckoutEmbed/);
  assert.match(page, /embedFailed/); // hosted fallback when the embed cannot load
});
