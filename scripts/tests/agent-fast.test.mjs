import test from "node:test";
import assert from "node:assert/strict";
import { classifyTask, selectTools, promptSections, isParallelSafe, payloadChars, FAST_BUDGET } from "../../lib/agent/fast-core.ts";
import { runLoop, newState, DEFAULT_LOOP } from "../../lib/agent/loop.ts";
import { paramsToSchema } from "../../lib/agent/tool-schema.ts";

const mkTools = (n) => {
  const base = [
    { name: "web.search", description: "search the web for facts prices news", schema: paramsToSchema("query:string"), risk: "read" },
    { name: "web.read", description: "read a web page", schema: paramsToSchema("url:string"), risk: "read" },
    { name: "verify.facts", description: "verify numbers", schema: paramsToSchema("claims:string"), risk: "read" },
    { name: "tools.search", description: "find any tool", schema: paramsToSchema("query:string"), risk: "read" },
    { name: "composio.search", description: "find composio tool", schema: paramsToSchema("query:string"), risk: "read" },
    { name: "composio.run", description: "run composio tool", schema: paramsToSchema("tool:string"), risk: "write" },
    { name: "mail.list", description: "list inbox email", schema: paramsToSchema(""), risk: "read" },
    { name: "mail.send", description: "send email", schema: paramsToSchema("to:string"), risk: "write" },
    { name: "calendar.list", description: "list calendar events meeting", schema: paramsToSchema(""), risk: "read" },
    { name: "video.render", description: "render video", schema: paramsToSchema(""), risk: "write" },
    { name: "shop.search", description: "search products to buy", schema: paramsToSchema("q:string"), risk: "read" },
  ];
  for (let i = base.length; i < n; i++) base.push({ name: `composio_app${i}.TOOL_${i}`, description: `app ${i} action number ${i} with a fairly long description to weigh the prompt down`, schema: paramsToSchema("a:string, b?:string, c?:number"), risk: i % 2 ? "read" : "write" });
  return base;
};

test("classify: lookup / simple / heavy", () => {
  assert.equal(classifyTask("MrBeast ke subscribers kitne hai"), "lookup");
  assert.equal(classifyTask("Delhi se USA flight price 30 December"), "lookup");
  assert.equal(classifyTask("email bhej do Rahul ko"), "simple");
  assert.equal(classifyTask("poori research report banao competitors par"), "heavy");
});

test("selectTools: lookup carries a small relevant set, escape hatches stay", () => {
  const all = mkTools(220);
  const sel = selectTools(all, "MrBeast subscribers kitne hai", "lookup");
  assert.ok(sel.length <= FAST_BUDGET.lookup.maxTools, `${sel.length}`);
  for (const core of ["web.search", "web.read", "verify.facts", "tools.search", "composio.search", "composio.run"]) assert.ok(sel.some((t) => t.name === core), core);
  const before = payloadChars("S".repeat(20000), all);
  const after = payloadChars("S".repeat(20000), sel);
  assert.ok(after < before * 0.55, `payload ${before} -> ${after}`);
});

test("selectTools: email+calendar job keeps mail and calendar tools", () => {
  const sel = selectTools(mkTools(220), "inbox check karo aur kal ki meeting batao, phir email reply bhej do", "simple");
  assert.ok(sel.some((t) => t.name === "mail.list"));
  assert.ok(sel.some((t) => t.name === "mail.send"));
  assert.ok(sel.some((t) => t.name === "calendar.list"));
});

test("promptSections: lookup skips shopping/artifact manuals", () => {
  assert.deepEqual(promptSections("subscribers kitne hai", "lookup"), { artifact: false, feed: false, shop: false });
  assert.equal(promptSections("best headphones under 5000 buy karo", "simple").shop, true);
  assert.equal(promptSections("website banao meri dukaan ke liye", "heavy").artifact, true);
});

test("isParallelSafe: reads together, writes and screen tools never", () => {
  assert.equal(isParallelSafe("mail.list", "read"), true);
  assert.equal(isParallelSafe("calendar.list", "read"), true);
  assert.equal(isParallelSafe("mail.send", "write"), false);
  assert.equal(isParallelSafe("browser.run", "read"), false);
  assert.equal(isParallelSafe("terminal.run", "read"), false);
  assert.equal(isParallelSafe("web.search", undefined), false);
});

const U = () => ({ inTok: 10, outTok: 5, cacheRead: 0, cacheWrite: 0 });
function harness(script, toolDelay = 60) {
  const log = { tools: [], started: [] };
  const queue = [...script];
  let steer = null;
  const deps = {
    model: "m", now: Date.now, sleep: async () => {},
    emit: () => {}, save: async () => {}, shouldStop: async () => false,
    summarize: async () => "S",
    steer: async () => { const s = steer; steer = null; return s; },
    callModel: async () => { const n = queue.shift(); if (n instanceof Error) throw n; return n; },
    runTool: async (name) => { log.started.push(Date.now()); await new Promise((r) => setTimeout(r, toolDelay)); log.tools.push(name); return { ok: true, text: `ok:${name} 531M` }; },
  };
  const tools = mkTools(11);
  const opts = { ...DEFAULT_LOOP, tools, system: { stable: "S", volatile: "V" }, deadline: Date.now() + 60000 };
  return { deps, opts, log, setSteer: (s) => { steer = s; } };
}
const use = (...calls) => ({ text: "", calls: calls.map(([name, input], i) => ({ id: `c${i}`, name, input })), stop: "tool_use", usage: U() });
const say = (text) => ({ text, calls: [], stop: "end", usage: U() });

test("loop: email + calendar + search reads run in parallel, not one by one", async () => {
  const h = harness([use(["mail.list", {}], ["calendar.list", {}], ["web.search", { query: "x" }]), say("Done 531M")], 80);
  const t0 = Date.now();
  const r = await runLoop(newState("inbox aur meeting check karo"), h.deps, h.opts);
  const ms = Date.now() - t0;
  assert.equal(r.status, "done");
  assert.equal(h.log.tools.length, 3);
  assert.ok(ms < 200, `3x80ms reads took ${ms}ms (sequential would be >=240ms)`);
});

test("loop: a write in the same step is never parallelised with reads", async () => {
  const h = harness([use(["mail.send", { to: "a@b.c" }], ["mail.list", {}]), say("Done")], 60);
  const r = await runLoop(newState("email bhejo"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.deepEqual(h.log.tools, ["mail.send", "mail.list"]); // strict order kept
  assert.ok(h.log.started[1] - h.log.started[0] >= 55, "read waited for the write, not parallel");
});

test("loop: steered abort cancels the stale answer and follows the new instruction", async () => {
  const err = new Error("Owner redirected"); err.code = "steered";
  const h = harness([err, say("New instruction done")], 10);
  h.setSteer("ruko, pehle ye karo");
  const r = await runLoop(newState("purana kaam"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.match(r.text, /New instruction/);
});

test("loop: owner stop during model call ends the run", async () => {
  const err = new Error("Owner stopped"); err.code = "owner_stopped";
  const h = harness([err], 10);
  const r = await runLoop(newState("kaam"), h.deps, h.opts);
  assert.equal(r.status, "stopped");
});

test("loop: reserve tool called by name unlocks on demand and runs (power never removed)", async () => {
  const h = harness([use(["video.render", {}]), say("Video done")], 5);
  h.opts.tools = h.opts.tools.filter((t) => t.name !== "video.render");
  h.opts.reserveTools = [{ name: "video.render", description: "render", schema: paramsToSchema(""), risk: "write" }];
  const r = await runLoop(newState("video banao"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.deepEqual(h.log.tools, ["video.render"]);
});

test("loop: tools.search result unlocks the named reserve tool for the next round", async () => {
  const offered = [];
  const h = harness([use(["tools.search", { query: "video" }]), use(["video.render", {}]), say("Done")], 5);
  h.opts.tools = [...h.opts.tools.filter((t) => t.name !== "video.render"),
    { name: "tools.search", description: "find", schema: paramsToSchema("query:string"), risk: "read" }];
  h.opts.reserveTools = [{ name: "video.render", description: "render", schema: paramsToSchema(""), risk: "write" }];
  const origCall = h.deps.callModel;
  h.deps.callModel = async (req) => { offered.push(req.tools.map((t) => t.name)); return origCall(req); };
  const origRun = h.deps.runTool;
  h.deps.runTool = async (name, input, o) => name === "tools.search" ? { ok: true, text: "Use video.render for this" } : origRun(name, input, o);
  const r = await runLoop(newState("video chahie"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.ok(!offered[0].includes("video.render"), "fast start: not offered up front");
  assert.ok(offered[1].includes("video.render"), "unlocked after search");
});
