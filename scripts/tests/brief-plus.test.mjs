import test from "node:test";
import assert from "node:assert/strict";
import { autoPatch, connectedSources, findPromises, pickDue, suggestTools } from "../../lib/brief-plus-core.ts";

test("first visit enables 08:00 in the device zone", () => {
  const p = autoPatch(null, { tz: "America/New_York", locale: "en-US" });
  assert.equal(p.tz, "America/New_York"); assert.equal(p.hour, 8); assert.equal(p.lang, "en"); assert.equal(p.enabled, true);
});
test("first visit in India / Hindi locale still defaults to English (no locale guessing)", () => {
  assert.equal(autoPatch(null, { tz: "Asia/Kolkata", locale: "hi-IN" }).lang, "en");
  assert.equal(autoPatch(null, { tz: "Asia/Kolkata", locale: "en-IN" }).lang, "en");
});
test("never re-enables, keeps a manual zone, rejects junk", () => {
  assert.deepEqual(autoPatch({ enabled: false, tz: "Asia/Kolkata" }, { tz: "Europe/London" }), { tz: "Europe/London" });
  assert.equal(autoPatch({ tz: "Asia/Kolkata", tzManual: true }, { tz: "Europe/London" }), null);
  assert.equal(autoPatch(null, { tz: "Mars/Base" }), null);
});
test("sources and suggestions follow connected tools", () => {
  assert.ok(connectedSources({ "oauth:google": "x" }).includes("calendar"));
  assert.ok(!connectedSources({}).includes("gmail"));
  assert.equal(suggestTools({}, false)[0].id, "google");
});
test("owner 26+ is reached; promises are found", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ id: i, nextAt: i < 30 ? 9999 : 0 }));
  assert.equal(pickDue(rows, 100, 25).length, 10);
  assert.deepEqual(findPromises([{ title: "Quote", text: "I'll send it tomorrow" }, { title: "Hi", text: "thanks" }]), ["Quote"]);
});
