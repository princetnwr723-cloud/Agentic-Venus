import test from "node:test";
import assert from "node:assert/strict";
import { applyRules, categorize, cleanRules, gate, parseReview, reviewerPrompt } from "../../lib/agent/review-core.ts";
import { runLoop, newState, DEFAULT_LOOP, resolvePending } from "../../lib/agent/loop.ts";
import { paramsToSchema } from "../../lib/agent/tool-schema.ts";

const never = async () => { throw new Error("the reviewer must not be called"); };
const ok = (decision = "allow", reason = "fine") => async () => JSON.stringify({ decision, reason });
const base = { task: "Send the weekly report to my team", tainted: false, rules: [] };

test("categorize: money and delete win over the channel; mail/message/post/code are told apart", () => {
  assert.equal(categorize("gmail.send", ""), "email");
  assert.equal(categorize("whatsapp.send", ""), "message");
  assert.equal(categorize("stripe.charge", ""), "payment");
  assert.equal(categorize("gmail.delete", ""), "delete");
  assert.equal(categorize("repo.push", ""), "code");
  assert.equal(categorize("linkedin.post", ""), "post");
  assert.equal(categorize("custom.thing", ""), "other");
});

test("cleanRules drops junk, keeps good rules, limits the shape", () => {
  const r = cleanRules([{ match: "cat:payment", action: "block" }, { match: "cat:nonsense", action: "block" }, { match: "gmail.*", action: "ask", contains: "@rival.com" }, { match: "x", action: "maybe" }, null, { match: "bad match!", action: "allow" }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].action, "block");
  assert.equal(r[1].contains, "@rival.com");
});

test("applyRules: strictest rule wins; contains narrows a rule", () => {
  const rules = cleanRules([{ match: "gmail.*", action: "allow" }, { match: "cat:email", action: "ask", contains: "@rival.com" }]);
  assert.equal(applyRules(rules, { name: "gmail.send", summary: "to bob@mine.com" }).action, "allow");
  assert.equal(applyRules(rules, { name: "gmail.send", summary: "to eve@RIVAL.com" }).action, "ask");
  assert.equal(applyRules(rules, { name: "web.search", summary: "" }), null);
});

test("a block rule beats everything and the reviewer is never asked", async () => {
  const d = await gate({ ...base, name: "stripe.charge", summary: "charge 10", rules: cleanRules([{ match: "cat:payment", action: "block", note: "no payments by the agent" }]) }, never);
  assert.equal(d.decision, "block");
  assert.equal(d.by, "rule");
  assert.match(d.reasons[0], /no payments/);
});

test("an allow rule does NOT beat a hard finding (a key leaving, bulk send, tainted run)", async () => {
  const rules = cleanRules([{ match: "*", action: "allow" }]);
  const secret = await gate({ ...base, rules, name: "gmail.send", summary: "send", args: { to: "a@b.com", body: "my password is hunter2hunter2" } }, never);
  assert.equal(secret.decision, "ask");
  assert.equal(secret.by, "findings");
  const tainted = await gate({ ...base, rules, tainted: true, name: "gmail.send", summary: "send", args: { to: "a@b.com", body: "hi" } }, never);
  assert.equal(tainted.decision, "ask");
});

test("an owner allow rule skips the approval card, a reviewer allow does not", async () => {
  const byRule = await gate({ ...base, name: "slack.post", summary: "post", args: { text: "hi" }, rules: cleanRules([{ match: "slack.*", action: "allow" }]) }, never);
  assert.equal(byRule.decision, "allow"); assert.equal(byRule.skipApproval, true);
  const byReviewer = await gate({ ...base, name: "slack.post", summary: "post", args: { text: "hi" } }, ok("allow"));
  assert.equal(byReviewer.decision, "allow"); assert.equal(byReviewer.skipApproval, undefined);
});

test("reviewer is fail-closed: garbage, an error, a timeout or no reviewer all mean ask", async () => {
  const mk = (r) => gate({ ...base, name: "slack.post", summary: "post", args: { text: "hi" } }, r);
  assert.equal((await mk(async () => "not json")).decision, "ask");
  assert.equal((await mk(async () => '{"decision":"maybe"}')).decision, "ask");
  assert.equal((await mk(async () => { throw new Error("down"); })).decision, "ask");
  assert.equal((await mk(null)).decision, "ask");
  assert.equal(parseReview('{"decision":"block","reason":"x"}').decision, "block");
});

test("read-only mode blocks every write, even with an allow rule", async () => {
  const d = await gate({ ...base, readOnly: true, name: "gmail.send", summary: "send", rules: cleanRules([{ match: "*", action: "allow" }]) }, ok("allow"));
  assert.equal(d.decision, "block"); assert.equal(d.by, "readonly");
});

test("the reviewer sees the owner's rules and the goal, not the agent's own justification", () => {
  const p = reviewerPrompt({ ...base, name: "gmail.send", summary: "s", rules: cleanRules([{ match: "cat:email", action: "ask", contains: "@rival.com" }]) }, { reasons: [], level: "low", decision: "approve", findings: [], outside: [], outbound: true });
  assert.match(p, /ASK cat:email when it contains "@rival.com"/);
  assert.match(p, /weekly report/);
});

// ---------- inside the loop: the agent cannot get around the gate ----------
const U = () => ({ inTok: 10, outTok: 5, cacheRead: 0, cacheWrite: 0 });
const say = (text) => ({ text, calls: [], stop: "end", usage: U() });
const use = (...calls) => ({ text: "", calls: calls.map(([name, input, id], i) => ({ id: id ?? `c${i}`, name, input })), stop: "tool_use", usage: U() });
const TOOLS = [
  { name: "web.search", description: "s", schema: paramsToSchema("query:string"), risk: "read" },
  { name: "mail.send", description: "m", schema: paramsToSchema("to:string, body:string"), risk: "write" },
];
function harness(script, review, over = {}) {
  const log = { tools: [], events: [], calls: [] };
  let clock = 1_000_000; const queue = [...script];
  const deps = {
    model: "claude-sonnet-4-5", now: () => clock, sleep: async (ms) => { clock += ms; },
    emit: (e) => { log.events.push(e); }, save: async (s) => { JSON.stringify(s); }, shouldStop: async () => false, summarize: async () => "S",
    callModel: async (req) => { log.calls.push(JSON.parse(JSON.stringify(req))); const n = queue.shift(); if (!n) throw new Error("script ran out"); return n; },
    runTool: async (name, input, o) => { log.tools.push({ name, input, ...o }); return { ok: true, text: `ok:${name}` }; },
    review, ...over,
  };
  return { deps, log, opts: { ...DEFAULT_LOOP, tools: TOOLS, system: { stable: "S", volatile: "V" }, deadline: clock + 60_000 } };
}
const dec = (d, extra = {}) => async () => ({ decision: d, reasons: [`r-${d}`], by: "rule", category: "email", risk: {}, ...extra });

test("loop: a BLOCKED write never reaches runTool and the model is told not to look for a way around", async () => {
  const h = harness([use(["mail.send", { to: "a@b.com", body: "hi" }, "t1"]), say("ok, not sent")], dec("block"));
  const s = newState("send mail");
  const r = await runLoop(s, h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.equal(h.log.tools.length, 0);
  const result = h.log.calls[1].messages.at(-1).content[0];
  assert.equal(result.isError, true);
  assert.match(result.content, /BLOCKED by auto-review/);
  assert.ok(h.log.events.some((e) => e.kind === "review"));
});

test("loop: an ASK write pauses with a LOCKED card, also when Automatic mode is on, and runs only after the owner approves", async () => {
  const h = harness([use(["mail.send", { to: "a@b.com", body: "hi" }, "t1"]), say("sent")], dec("ask"));
  h.opts.autoApprove = true;
  const s = newState("send mail");
  const r = await runLoop(s, h.deps, h.opts);
  assert.equal(r.status, "paused");
  assert.equal(r.pending.locked, true);
  assert.equal(h.log.tools.length, 0);
  await resolvePending(s, h.deps, { action: "approve" });
  assert.equal(h.log.tools.length, 1);
  assert.equal(h.log.tools[0].approved, true);
});

test("loop: an owner allow rule runs the action approved, without a card", async () => {
  const h = harness([use(["mail.send", { to: "a@b.com", body: "hi" }, "t1"]), say("sent")], dec("allow", { skipApproval: true }));
  const r = await runLoop(newState("send mail"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.equal(h.log.tools[0].approved, true);
});

test("loop: a reviewer allow keeps the normal flow (the tool itself still asks in manual mode)", async () => {
  const h = harness([use(["mail.send", { to: "a@b.com", body: "hi" }, "t1"]), say("x")], dec("allow", { by: "reviewer" }),
    { runTool: async (name, input, o) => { h?.log; return o.approved ? { ok: true, text: "sent" } : { ok: true, text: "", needsApproval: { summary: "send mail", risk: "write" } }; } });
  const r = await runLoop(newState("send mail"), h.deps, h.opts);
  assert.equal(r.status, "paused");
  assert.equal(r.pending.locked, undefined);
});

test("loop: a gate that crashes is never 'no gate': the owner decides", async () => {
  const h = harness([use(["mail.send", { to: "a@b.com", body: "hi" }, "t1"])], async () => { throw new Error("boom"); });
  const r = await runLoop(newState("send mail"), h.deps, h.opts);
  assert.equal(r.status, "paused");
  assert.equal(r.pending.locked, true);
  assert.equal(h.log.tools.length, 0);
});

test("loop: read tools are not reviewed at all", async () => {
  let reviewed = 0;
  const h = harness([use(["web.search", { query: "x" }, "t1"]), say("done")], async () => { reviewed++; return { decision: "block", reasons: [], by: "rule", category: "other", risk: {} }; });
  const r = await runLoop(newState("look"), h.deps, h.opts);
  assert.equal(r.status, "done"); assert.equal(reviewed, 0); assert.equal(h.log.tools.length, 1);
});

test("loop: an instruction from the Activity view reaches the model on the next step, once", async () => {
  let pending = "stop the research, summarise now";
  const h = harness([use(["web.search", { query: "x" }, "t1"]), say("summary")], null, { steer: async () => { const t = pending; pending = null; return t; } });
  delete h.deps.review;
  const r = await runLoop(newState("research"), h.deps, h.opts);
  assert.equal(r.status, "done");
  const second = JSON.stringify(h.log.calls[0].messages);
  assert.match(second, /NEW INSTRUCTION FROM THE OWNER/);
  assert.match(second, /summarise now/);
  const third = JSON.stringify(h.log.calls[1].messages);
  assert.equal((third.match(/NEW INSTRUCTION FROM THE OWNER/g) ?? []).length, 1);
  // roles still alternate: no two user messages in a row
  const roles = h.log.calls[1].messages.map((m) => m.role);
  for (let i = 1; i < roles.length; i++) assert.notEqual(roles[i], roles[i - 1]);
});
