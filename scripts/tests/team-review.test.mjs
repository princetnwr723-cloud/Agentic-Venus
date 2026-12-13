import test from "node:test";
import assert from "node:assert/strict";
import { parseReview, reviewPrompt, teamBudgetMicros } from "../../lib/chief-core.ts";
import { sanitizePlan, reportText } from "../../lib/business-core.ts";

test("review answer: only a clear true/false counts", () => {
  assert.deepEqual(parseReview('ok: {"ok":false,"reason":"only a plan"}'), { ok: false, reason: "only a plan" });
  assert.equal(parseReview('{"ok":true,"reason":""}').ok, true);
  assert.equal(parseReview("looks fine"), null);
  assert.equal(parseReview('{"ok":"yes"}'), null);
  assert.match(reviewPrompt("find 5 leads", "a list of 5", "here"), /a list of 5/);
});

test("team budget and plan expectations", () => {
  assert.equal(teamBudgetMicros(undefined), 2_000_000);
  assert.equal(teamBudgetMicros("0.5"), 500_000);
  assert.equal(sanitizePlan({ steps: [{ member: "sage", task: "t", expect: "links" }] }, "g", ["sage"])[0].expect, "links");
  assert.match(reportText("g", [], (x) => x, "FOOT"), /FOOT$/);
});
