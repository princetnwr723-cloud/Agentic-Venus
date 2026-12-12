import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { buttonPayload, graphUrl, looksLikeApproval, parseWebhook, splitMessage, textPayload, validPhoneNumberId, verifySignature } from "../../lib/whatsapp-cloud-core.ts";

const sign = (body, secret) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

test("signature: only the exact body signed with the app secret passes", () => {
  const body = '{"a":1}';
  assert.equal(verifySignature(body, sign(body, "s3cret"), "s3cret"), true);
  assert.equal(verifySignature(body + " ", sign(body, "s3cret"), "s3cret"), false);
  assert.equal(verifySignature(body, sign(body, "other"), "s3cret"), false);
  assert.equal(verifySignature(body, "sha256=zz", "s3cret"), false);
  assert.equal(verifySignature(body, null, "s3cret"), false);
  assert.equal(verifySignature(body, sign(body, ""), ""), false); // no secret configured: nothing is accepted
});

const hook = (messages) => ({ entry: [{ changes: [{ value: { messages } }] }] });

test("webhook: text and tapped buttons become plain words; statuses, media and junk are ignored", () => {
  const got = parseWebhook(hook([
    { id: "m1", from: "+91 98765-43210", type: "text", text: { body: "send the report" } },
    { id: "m2", from: "919876543210", type: "interactive", interactive: { button_reply: { id: "venus:yes", title: "Yes" } } },
    { id: "m3", from: "919876543210", type: "interactive", interactive: { button_reply: { id: "evil:rm", title: "x" } } },
    { id: "m4", from: "919876543210", type: "image", image: {} },
    { from: "1", type: "text", text: { body: "no id" } },
  ]));
  assert.deepEqual(got.map((g) => [g.id, g.from, g.text, g.kind]), [["m1", "919876543210", "send the report", "text"], ["m2", "919876543210", "yes", "button"]]);
  assert.deepEqual(parseWebhook({ entry: [{ changes: [{ value: { statuses: [{ id: "x" }] } }] }] }), []);
  assert.deepEqual(parseWebhook(null), []);
});

test("messages are split at line breaks and respect WhatsApp's limits", () => {
  const long = Array.from({ length: 400 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
  const parts = splitMessage(long);
  assert.ok(parts.length > 1); assert.ok(parts.every((p) => p.length <= 3800));
  assert.equal(parts.join("\n").replace(/\s+/g, ""), long.replace(/\s+/g, ""));
  assert.equal(buttonPayload("+91 1", "b".repeat(2000), [1, 2, 3, 4].map((n) => ({ id: "i" + n, title: "T".repeat(40) }))).interactive.action.buttons.length, 3);
  assert.equal(buttonPayload("1", "b", [{ id: "a", title: "T".repeat(40) }]).interactive.action.buttons[0].reply.title.length, 20);
  assert.equal(textPayload("+91 98765", "hi").to, "9198765");
});

test("approval wording is recognised, ids are validated, the URL is built from digits only", () => {
  assert.equal(looksLikeApproval("Approve this? Reply yes or no"), true);
  assert.equal(looksLikeApproval("Here is your report"), false);
  assert.equal(validPhoneNumberId("123456789012345"), true); assert.equal(validPhoneNumberId("../x"), false);
  assert.equal(graphUrl("123456789/../evil"), "https://graph.facebook.com/v21.0/123456789/messages".replace("123456789", "123456789"));
});
