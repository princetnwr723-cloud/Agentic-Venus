import test from "node:test";
import assert from "node:assert/strict";
import { cleanRoute, escalateReason, recentErrorStreak, routePlan, startStrong } from "../../lib/agent/route-core.ts";

const tier = { strong: "big", fast: "small" };
const U = { inTok: 1, outTok: 1, cacheRead: 0, cacheWrite: 0 };
const turn = (calls = [], stop = "tool_use") => ({ text: "", calls: calls.map((name, i) => ({ id: "c" + i, name, input: {} })), stop, usage: U });
const isWrite = (n) => n === "mail.send";

test("routing is only used when the owner is on the provider's strong model and a different fast one exists", () => {
  assert.deepEqual(routePlan({ mode: "balanced", model: "big", tier }), { fast: "small" });
  assert.equal(routePlan({ mode: "off", model: "big", tier }), null);
  assert.equal(routePlan({ mode: "balanced", model: "other", tier }), null);
  assert.equal(routePlan({ mode: "balanced", model: "big", tier: undefined }), null);
  assert.equal(routePlan({ mode: "balanced", model: "small", tier: { strong: "small", fast: "small" } }), null);
});

test("cleanRoute defaults to balanced, only 'off' turns it off", () => {
  assert.equal(cleanRoute(undefined).mode, "balanced");
  assert.equal(cleanRoute({ mode: "off" }).mode, "off");
  assert.equal(cleanRoute({ mode: "turbo" }).mode, "balanced");
});

test("a cheap turn that would change something is thrown away; reads stay cheap", () => {
  assert.equal(escalateReason(turn(["web.search"]), isWrite, 0), null);
  assert.equal(escalateReason(turn(["web.search", "mail.send"]), isWrite, 0), "write");
  assert.equal(escalateReason(turn([], "end"), isWrite, 0), null);
});

test("malformed calls, cut-off answers and an error streak escalate", () => {
  const bad = turn(["web.search"]); bad.calls[0].raw = "{oops";
  assert.equal(escalateReason(bad, isWrite, 0), "bad-call");
  assert.equal(escalateReason(turn([], "max_tokens"), isWrite, 0), "cut-off");
  assert.equal(escalateReason(turn(["web.search"]), isWrite, 2), "errors");
  assert.equal(startStrong(2), true); assert.equal(startStrong(1), false);
});

test("recentErrorStreak counts consecutive turns whose tool results failed, newest first", () => {
  const res = (isError) => ({ role: "user", content: [{ type: "tool_result", toolUseId: "x", content: "c", isError }] });
  const asst = { role: "assistant", content: [{ type: "text", text: "t" }] };
  assert.equal(recentErrorStreak([res(false), asst, res(true), asst, res(true)]), 2);
  assert.equal(recentErrorStreak([res(true), asst, res(false)]), 0);
  assert.equal(recentErrorStreak([{ role: "user", content: [{ type: "text", text: "hi" }] }]), 0);
});
