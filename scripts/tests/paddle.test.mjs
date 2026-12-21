import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { verifyPaddleSignature } from "../../lib/paddle-signature.ts";

const secret = "pdl_ntfset_0123456789abcdefghijklmnop";
const body = JSON.stringify({ event_type: "transaction.completed", data: { id: "txn_1" } });
const sign = (raw, ts, key = secret) => `ts=${ts};h1=${createHmac("sha256", key).update(`${ts}:${raw}`).digest("hex")}`;
const NOW = 1_800_000_000_000;
const ts = String(NOW / 1000);

test("a correctly signed Paddle webhook is accepted", () => {
  assert.equal(verifyPaddleSignature(body, sign(body, ts), secret, NOW), true);
});

test("a changed body, a wrong secret, a missing or garbled header are rejected", () => {
  assert.equal(verifyPaddleSignature(body + " ", sign(body, ts), secret, NOW), false);
  assert.equal(verifyPaddleSignature(body, sign(body, ts, "another_secret_that_is_long_enough"), secret, NOW), false);
  assert.equal(verifyPaddleSignature(body, "", secret, NOW), false);
  assert.equal(verifyPaddleSignature(body, "h1=abc", secret, NOW), false);
  assert.equal(verifyPaddleSignature(body, `ts=${ts}`, secret, NOW), false);
});

test("an old signature (replay) and a missing or short secret are rejected", () => {
  assert.equal(verifyPaddleSignature(body, sign(body, ts), secret, NOW + 6 * 60_000), false);
  assert.equal(verifyPaddleSignature(body, sign(body, ts, "short"), "short", NOW), false);
  assert.equal(verifyPaddleSignature(body, sign(body, ts), "", NOW), false);
});

test("more than one h1 (secret rotation): any matching one is enough", () => {
  const good = sign(body, ts).split(";h1=")[1];
  assert.equal(verifyPaddleSignature(body, `ts=${ts};h1=${"0".repeat(64)};h1=${good}`, secret, NOW), true);
});

test("the Paddle webhook route checks the signature before anything else and ignores free transactions", () => {
  const route = readFileSync(new URL("../../app/api/billing/paddle/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("verifyPaddleSignature(") < route.indexOf("JSON.parse(raw)"));
  assert.match(route, /isFreeTransaction\(d\)/);
});

test("Whop is primary, Gumroad dormant fallback (checkout, ping, license kept)", () => {
  const route = readFileSync(new URL("../../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("await createWhopCheckout") < route.indexOf("gumroadCheckoutUrl(uid"));
  assert.match(readFileSync(new URL("../../lib/gumroad-server.ts", import.meta.url), "utf8"), /handleGumroadPing/);
});

test("payments are built on the fly: no price ids, no trial, quantity fixed to 1", () => {
  const b = readFileSync(new URL("../../lib/billing-server.ts", import.meta.url), "utf8");
  const fn = b.slice(b.indexOf("export async function createPaddleCheckout"), b.indexOf("/** A webhook proves itself"));
  assert.match(fn, /billing_cycle: \{ interval: "month", frequency: 1 \}/);
  assert.match(fn, /quantity: \{ minimum: 1, maximum: 1 \}/);
  assert.match(fn, /billingIndex"\)\.doc\(id\)\.set\(\{ uid, plan/);
  assert.equal(/trial_period|price_id|PADDLE_PRICES/.test(fn), false);
  assert.equal(/PADDLE_PRICES|priceId/.test(readFileSync(new URL("../../app/api/billing/checkout/route.ts", import.meta.url), "utf8")), false);
});
