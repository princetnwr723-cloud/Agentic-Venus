import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareOffers, sameProduct, defaultStores, isUpiId, upiRequest, upiFromText,
  checkoutPlan, checkoutCard, orderStageFromText, nextOrderStage,
} from "../../lib/shop-checkout-core.ts";
import {
  pickImageProvider, imageRequestBody, imageFromResponse, imageSetupCard, imageSize,
  bridgeUrlFrom, meetingSpeakPlan, socialCapability, socialTargetId,
  callSetupCard, bookingGoal,
} from "../../lib/weak-spots-core.ts";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const offer = (o = {}) => ({ ref: "s1", name: "boAt Airdopes 141 TWS Earbuds", store: "amazon.in", price: 1299, currency: "₹", rating: 4.1, url: "https://www.amazon.in/dp/x", confirmed: true, ...o });

/* ---------------- shopping: compare ---------------- */

test("compare: same product grouped across stores, cheapest + real saving", () => {
  const g = compareOffers([
    offer(),
    offer({ ref: "s2", name: "boAt Airdopes 141 Bluetooth TWS Earbuds with Mic", store: "flipkart.com", price: 1499 }),
    offer({ ref: "s3", name: "boAt Airdopes 141 TWS Earbuds", store: "croma.com", price: 1199 }),
    offer({ ref: "s4", name: "Noise Buds VS104 Truly Wireless Earbuds", store: "amazon.in", price: 999 }),
  ]);
  const boat = g.find((x) => x.title.includes("141"));
  assert.equal(boat.stores.length, 3);
  assert.equal(boat.cheapest.store, "croma.com");
  assert.equal(boat.saves, 300);
  assert.equal(sameProduct("Sony WH-1000XM5 Headphones", "Sony WH-1000XM4 Headphones"), false);
});

test("compare: currencies are never mixed into a fake saving; duplicate store keeps cheaper", () => {
  const g = compareOffers([
    offer({ price: 1299 }),
    offer({ ref: "s2", store: "amazon.in", price: 1199 }),
    offer({ ref: "s3", store: "amazon.com", price: 20, currency: "$" }),
  ]);
  assert.equal(g[0].offers.filter((o) => o.store === "amazon.in").length, 1);
  assert.equal(g[0].saves, null);
  assert.deepEqual(defaultStores("headphones india ₹2000"), ["amazon.in", "flipkart.com", "croma.com", "reliancedigital.in"]);
  assert.ok(defaultStores("headphones").includes("walmart.com"));
});

/* ---------------- shopping: UPI honesty ---------------- */

test("upi: valid merchant id builds a standard intent link; guesses are refused", () => {
  const u = upiRequest({ upiId: "amazonpay@apl", payeeName: "Amazon Pay", amount: 1299, note: "boAt Airdopes" });
  assert.match(u.link, /^upi:\/\/pay\?/);
  assert.ok(u.link.includes("pa=amazonpay%40apl") && u.link.includes("am=1299.00") && u.link.includes("cu=INR"));
  assert.equal(u.qrPayload, u.link);
  assert.equal(upiRequest({ upiId: "someone@gmail.com", amount: 100 }), null);
  assert.equal(upiRequest({ upiId: "shop@okhdfc", amount: 0 }), null);
  assert.equal(isUpiId("9876543210"), false);
  assert.deepEqual(upiFromText("Pay via UPI: merchant@okicici"), { upiId: "merchant@okicici", amount: null });
  assert.equal(upiFromText("contact us at help@store.com"), null);
});

test("checkout card: shows UPI id + amount before payment, says nothing is paid", () => {
  const plan = checkoutPlan({ product: "boAt Airdopes 141", store: "amazon.in", price: 1299, delivery: 0, payment_method: "upi", upi_id: "amazonpay@apl", payee_name: "Amazon Pay" });
  assert.deepEqual(plan.missing, []);
  const card = checkoutCard(plan);
  assert.match(card, /nothing is paid yet/);
  assert.ok(card.includes("amazonpay@apl") && card.includes("upi://pay?"));
  assert.match(card, /never see your PIN/);
  const noId = checkoutPlan({ product: "X", price: 100, payment_method: "upi" });
  assert.equal(noId.upi, null);
  assert.ok(noId.missing.some((m) => m.includes("UPI id")));
  assert.match(checkoutCard(noId), /Still needed before paying/);
});

test("order stage: approval is not payment; only order id/UTR/tracking evidence moves it", () => {
  assert.equal(nextOrderStage("prepared", { approved: true }), "awaiting_owner_payment");
  assert.equal(nextOrderStage("awaiting_owner_payment", { ownerSaysPaid: true }), "payment_claimed");
  assert.equal(nextOrderStage("payment_claimed", { orderId: "403-1234567" }), "placed");
  assert.equal(nextOrderStage("placed", { trackingText: "Out for delivery, arriving today" }), "out_for_delivery");
  assert.equal(nextOrderStage("placed", { trackingText: "some page with no status" }), "placed");
  assert.equal(orderStageFromText("Delivered on 12 Dec"), "delivered");
  assert.equal(orderStageFromText("hello"), "unknown");
});

/* ---------------- image generation ---------------- */

test("image: provider picked only when a key exists; setup card otherwise, no fake image", () => {
  assert.equal(pickImageProvider({}), null);
  assert.equal(pickImageProvider({ gemini: true }).id, "gemini");
  assert.equal(pickImageProvider({ openai: true, gemini: true }).id, "openai");
  assert.equal(pickImageProvider({ gemini: true }, "openai"), null);
  assert.match(imageSetupCard(), /not set up yet/);
  assert.match(imageSetupCard(), /will not send a fake/);
  assert.equal(imageSize("portrait story"), "1024x1536");
});

test("image: request/response shapes per provider; empty answer is null", () => {
  assert.equal(imageRequestBody("openai", "a cat", "1024x1024").model, "gpt-image-1");
  assert.deepEqual(imageRequestBody("gemini", "a cat", "1024x1024").generationConfig.responseModalities, ["IMAGE"]);
  assert.equal(imageFromResponse("openai", { data: [{ b64_json: "abc" }] }).b64, "abc");
  assert.equal(imageFromResponse("openai", { data: [{}] }), null);
  assert.equal(imageFromResponse("gemini", { candidates: [{ content: { parts: [{ inlineData: { data: "xyz", mimeType: "image/png" } }] } }] }).b64, "xyz");
  assert.equal(imageFromResponse("gemini", { candidates: [{ content: { parts: [{ text: "sorry" }] } }] }), null);
});

/* ---------------- meeting speaking ---------------- */

test("meeting: hosted bridge URL derives only when configured; readiness is honest", () => {
  assert.equal(bridgeUrlFrom({}, "https://app.example.com"), "");
  assert.equal(bridgeUrlFrom({ MEETING_BRIDGE_HOSTED: "1" }, "https://app.example.com"), "wss://app.example.com/meeting-bridge");
  assert.equal(bridgeUrlFrom({ MEETING_BRIDGE_URL: "wss://bridge.example.com/" }), "wss://bridge.example.com");
  const no = meetingSpeakPlan({ baasKey: true, bridgeUrl: "", secretOk: true, appUrlOk: true, voiceOk: true });
  assert.equal(no.canJoin, true);
  assert.equal(no.canSpeak, false);
  assert.match(no.card, /cannot talk yet/);
  assert.match(no.card, /one-click/i);
  const yes = meetingSpeakPlan({ baasKey: true, bridgeUrl: "wss://b.example.com", secretOk: true, appUrlOk: true, voiceOk: true });
  assert.equal(yes.canSpeak, true);
});

/* ---------------- social DM/comment ---------------- */

test("social: capability matrix is honest per platform", () => {
  assert.equal(socialCapability("x", "dm").ok, true);
  assert.equal(socialCapability("youtube", "comment").ok, true);
  assert.equal(socialCapability("youtube", "dm").ok, false);
  assert.equal(socialCapability("linkedin", "comment").ok, false);
  assert.equal(socialCapability("tiktok", "dm").ok, false);
  assert.equal(socialCapability("instagram", "dm").ok, true);
});

test("social: target ids read from links, pretty permalinks refused for Graph", () => {
  assert.equal(socialTargetId("x", "https://x.com/user/status/1234567890123"), "1234567890123");
  assert.equal(socialTargetId("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(socialTargetId("reddit", "https://www.reddit.com/r/smallbusiness/comments/abc1234/title/"), "abc1234");
  assert.equal(socialTargetId("instagram", "https://www.instagram.com/p/CxyzAbc/"), "");
  assert.equal(socialTargetId("facebook", "123456789_987654321"), "123456789_987654321");
});

/* ---------------- phone booking ---------------- */

test("call: setup card when no provider; booking goal carries guardrails", () => {
  const card = callSetupCard({ providerConnected: false, fromNumber: "", ownerNumber: "", voiceChosen: false });
  assert.match(card, /not set up yet/);
  assert.match(card, /never fake a call/);
  assert.match(card, /Twilio/);
  const ready = callSetupCard({ providerConnected: true, fromNumber: "+14155550123", ownerNumber: "+919876543210", voiceChosen: true });
  assert.match(ready, /ready/);
  const b = bookingGoal({ what: "table for dinner", when: "Saturday 8 pm, fallback 9 pm", name_for_booking: "Prince", party_size: "4" });
  assert.deepEqual(b.missing, []);
  assert.match(b.goal, /confirmation number/);
  assert.match(b.goal, /Do not pay/);
  assert.ok(bookingGoal({}).missing.length >= 3);
});

/* ---------------- wiring (tools really registered, approval-gated) ---------------- */

test("wiring: new tools exist, social tools are registered with real tokens, writes are approval-gated", () => {
  const shop = read("lib/tools/shop.ts");
  for (const n of ["shop.compare", "shop.checkout", "shop.order_update", "shop.orders"]) assert.ok(shop.includes(`name: "${n}"`), n);
  assert.match(shop, /name: "shop\.order_update"[\s\S]{0,1400}risk: "write"/);
  const visual = read("lib/tools/visual.ts");
  assert.ok(visual.includes('name: "image.generate"'));
  assert.match(visual, /imageSetupCard\(\)/);
  const social = read("lib/tools/social.ts");
  for (const n of ["social.comment", "social.dm"]) {
    assert.ok(social.includes(`name: "${n}", risk: "write"`), n);
  }
  const registry = read("lib/tools/registry.ts");
  assert.ok(registry.includes("...SOCIAL_TOOLS"), "social tools in catalog");
  assert.ok(registry.includes("oauthAccess"), "social tokens resolved in registry");
  const voice = read("lib/tools/voice.ts");
  assert.ok(voice.includes('name: "voice.book", risk: "write"'));
  assert.match(voice, /No call was made/);
  const meetings = read("lib/tools/meetings.ts");
  assert.ok(meetings.includes('name: "meeting.setup"'));
  const scopes = read("lib/tools/oauth-catalog.ts");
  for (const sc of ["dm.write", "youtube.force-ssl", "instagram_manage_comments", "threads_manage_replies", "privatemessages"]) {
    assert.ok(scopes.includes(sc), sc);
  }
});
