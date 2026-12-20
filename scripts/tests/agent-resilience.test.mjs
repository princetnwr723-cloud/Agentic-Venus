// Phase 1 fail-handling: 3-route fallback, checkpoint resume, smart retry cap,
// human only when truly needed, evidence check of the final answer.
import test from "node:test";
import assert from "node:assert/strict";
import { runLoop, resolvePending, newState, DEFAULT_LOOP } from "../../lib/agent/loop.ts";
import { paramsToSchema } from "../../lib/agent/tool-schema.ts";
import {
  callSignature, extractClaims, fallbackNote, fallbackRoutes, humanNeededFor, looksEmpty,
  recordAttempt, repeatBlock, routeKindOf, unsupportedClaims,
} from "../../lib/agent/resilience-core.ts";

const AVAILABLE = ["web.search", "web.read", "browser.run", "composio.search", "tools.search", "verify.facts", "mail.send"];

test("routes: browser -> search -> read, search -> read -> browser, read -> browser -> search, tool -> finder -> search", () => {
  assert.deepEqual(fallbackRoutes("browser.run", "page timed out", AVAILABLE), ["web.search", "web.read"]);
  assert.deepEqual(fallbackRoutes("web.search", "all search sources failed", AVAILABLE), ["web.read", "browser.run"]);
  assert.deepEqual(fallbackRoutes("web.read", "HTTP 403", AVAILABLE), ["browser.run", "web.search"]);
  assert.deepEqual(fallbackRoutes("mail.send", "HTTP 500", AVAILABLE), ["composio.search", "web.search"]);
  assert.equal(routeKindOf("browser.run"), "browser");
  assert.equal(routeKindOf("web.search"), "search");
});

test("routes: only tools the run really has are named, and bad args look the value up", () => {
  assert.deepEqual(fallbackRoutes("browser.run", "timeout", ["web.read"]), ["web.read"]);
  assert.deepEqual(fallbackRoutes("browser.run", "timeout", []), []);
  assert.deepEqual(fallbackRoutes("mail.send", 'missing required argument "to"', AVAILABLE), ["web.search", "web.read"]);
  const note = fallbackNote("browser.run", "timeout", AVAILABLE);
  assert.match(note, /Route 2: web\.search/);
  assert.match(note, /Route 3: web\.read/);
  assert.match(note, /Do NOT repeat the same call unchanged/);
});

test("human only when truly needed: captcha/OTP/approval/login/reconnect, never for a plain failure", () => {
  assert.equal(humanNeededFor("Please complete the captcha").kind, "captcha");
  assert.match(humanNeededFor("captcha").instruction, /another route or source/);
  assert.equal(humanNeededFor("Enter the one-time code sent to you").kind, "otp");
  assert.equal(humanNeededFor("Waiting for the user's approval.").kind, "approval");
  assert.equal(humanNeededFor("Login required to continue").kind, "login");
  assert.equal(humanNeededFor("gmail is not connected for this chat").kind, "reconnect");
  assert.equal(humanNeededFor("HTTP 500 internal server error"), null);
  assert.match(fallbackNote("web.read", "captcha wall", AVAILABLE), /request_takeover/);
  // a safety block is never routed around
  assert.equal(fallbackNote("mail.send", "BLOCKED by auto-review: no. Do not try it again", AVAILABLE), "");
});

test("attempt cap: same exact call fails twice max, a write succeeds once, polls are exempt, no secret in the signature", () => {
  const a = {};
  recordAttempt(a, "web.search", { query: "x" }, false);
  assert.equal(repeatBlock(a, "web.search", { query: "x" }, "read"), null);
  recordAttempt(a, "web.search", { query: "x" }, false);
  assert.match(repeatBlock(a, "web.search", { query: "x" }, "read"), /already failed 2 times/);
  assert.equal(repeatBlock(a, "web.search", { query: "y" }, "read"), null); // a changed call may run
  recordAttempt(a, "mail.send", { to: "a@b.c", body: "hi" }, true);
  assert.match(repeatBlock(a, "mail.send", { to: "a@b.c", body: "hi" }, "write"), /already succeeded once/);
  for (let i = 0; i < 5; i++) recordAttempt(a, "browser.status", {}, false);
  assert.equal(repeatBlock(a, "browser.status", {}, "read"), null);
  assert.ok(!callSignature("x.y", { key: "sk-secret-value" }).includes("secret"));
  // re-running a terminal command after a fix, and rewriting a file, are normal work
  for (let i = 0; i < 3; i++) recordAttempt(a, "terminal.run", { command: "npm test" }, false);
  assert.equal(repeatBlock(a, "terminal.run", { command: "npm test" }, "write"), null);
  recordAttempt(a, "file.create", { path: "a.md", content: "x" }, true);
  assert.equal(repeatBlock(a, "file.create", { path: "a.md", content: "x" }, "write"), null);
  assert.equal(looksEmpty("No results."), true);
  assert.equal(looksEmpty("1. A real result https://example.com with plenty of text about it"), false);
});

test("evidence: supported numbers/links pass, invented ones are caught, task and maths count as evidence", () => {
  const msgs = [{ role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "Price ₹1,000 at https://example.com/item, rated 4.5, 2000 users" }] }];
  assert.deepEqual(unsupportedClaims("It costs ₹1000: https://example.com/item", "find the price", msgs), []);
  assert.deepEqual(unsupportedClaims("It costs ₹999", "find the price", msgs).map((c) => c.text), ["₹999"]);
  assert.deepEqual(unsupportedClaims("See https://example.com/invented/deep/page", "x", msgs).length, 1);
  assert.deepEqual(unsupportedClaims("Your budget is ₹5000", "my budget is 5000 rupees", []), []);
  assert.deepEqual(unsupportedClaims("2 × 500 = 1000 in total", "calculate", []).filter((c) => c.kind === "number"), []);
  assert.deepEqual(extractClaims("Done in 2026, 3 steps. ```code 123456 https://x.example/a```"), []);
  const lakh = [{ role: "user", content: [{ type: "tool_result", toolUseId: "t", content: "salary 150000 per year" }] }];
  assert.deepEqual(unsupportedClaims("Salary is ₹1.5 lakh", "x", lakh), []);
  assert.deepEqual(unsupportedClaims("Rated 4.9/5 by everyone", "x", msgs).map((c) => c.text), ["4.9/5"]);
  assert.deepEqual(unsupportedClaims("GST: 18% of ₹1000 = ₹180, total ₹1180", "add GST to 1000", []), []);
});

// ---------- loop integration ----------
const U = () => ({ inTok: 10, outTok: 5, cacheRead: 0, cacheWrite: 0 });
const say = (text) => ({ text, calls: [], stop: "end", usage: U() });
const use = (...calls) => ({ text: "", calls: calls.map(([name, input, id], i) => ({ id: id ?? `c${i}`, name, input })), stop: "tool_use", usage: U() });
const TOOLS = [
  { name: "web.search", description: "s", schema: paramsToSchema("query:string"), risk: "read" },
  { name: "web.read", description: "r", schema: paramsToSchema("url:string"), risk: "read" },
  { name: "browser.run", description: "b", schema: paramsToSchema("task:string"), risk: "write" },
  { name: "mail.send", description: "m", schema: paramsToSchema("to:string, body:string"), risk: "write" },
];
function harness({ script = [], tools = {} } = {}) {
  const log = { events: [], tools: [], calls: [] };
  const queue = [...script];
  let clock = 1_000_000;
  const deps = {
    model: "claude-sonnet-4-5", now: () => clock, sleep: async (ms) => { clock += ms; },
    emit: (e) => { log.events.push(e); }, save: async (s) => { JSON.stringify(s); },
    shouldStop: async () => false, summarize: async () => "SUMMARY",
    callModel: async (req) => {
      log.calls.push(JSON.parse(JSON.stringify(req)));
      const next = queue.shift();
      if (!next) throw new Error("script ran out");
      return next;
    },
    runTool: async (name, input, o) => {
      log.tools.push({ name, input, ...o });
      const t = tools[name];
      return t ? t(input, o) : { ok: true, text: `ok:${name}` };
    },
  };
  const opts = { ...DEFAULT_LOOP, tools: TOOLS, system: { stable: "S", volatile: "V" }, deadline: clock + 60_000 };
  return { deps, opts, log };
}
const seenByModel = (h) => JSON.stringify(h.log.calls.map((c) => c.messages));

test("loop: a failing call gets its fallback routes, and the exact repeat is blocked instead of looping", async () => {
  const h = harness({
    script: [
      use(["web.search", { query: "x" }, "a"]),
      use(["web.search", { query: "x" }, "b"]),
      use(["web.search", { query: "x" }, "c"]),
      say("I could not find it after trying."),
    ],
    tools: { "web.search": () => ({ ok: false, text: "All search sources failed" }) },
  });
  const r = await runLoop(newState("find x"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.equal(h.log.tools.length, 2); // third identical call never ran
  assert.match(seenByModel(h), /Route 2: web\.read/);
  assert.match(seenByModel(h), /Route 3: browser\.run/);
  assert.match(seenByModel(h), /already failed 2 times/);
});

test("loop: checkpoint resume across slices — a finished write is not done twice", async () => {
  const h = harness({
    script: [
      use(["mail.send", { to: "a@b.c", body: "hi" }, "m1"]), say("Mail sent."),
      use(["mail.send", { to: "a@b.c", body: "hi" }, "m2"]), say("Already sent earlier."),
    ],
    tools: { "mail.send": () => ({ ok: true, text: "sent" }) },
  });
  const s = newState("send the mail");
  assert.equal((await runLoop(s, h.deps, h.opts)).status, "done");
  assert.ok(s.checkpoint.done.includes("mail.send"));
  const saved = JSON.parse(JSON.stringify(s)); // what the next slice loads from the store
  assert.equal((await runLoop(saved, h.deps, h.opts)).status, "done");
  assert.equal(h.log.tools.filter((t) => t.name === "mail.send").length, 1);
  assert.ok(h.log.events.some((e) => /Resumed from checkpoint/.test(e.text)));
  assert.match(seenByModel(h), /already succeeded once/);
});

test("loop: the same question is never asked to the owner twice", async () => {
  const h = harness({
    script: [
      use(["ask_user", { question: "Which city?" }, "q1"]),
      use(["ask_user", { question: "which  city?" }, "q2"]),
      say("Using Delhi, as you said."),
    ],
  });
  const s = newState("plan a trip");
  const first = await runLoop(s, h.deps, h.opts);
  assert.equal(first.status, "paused");
  await resolvePending(s, h.deps, { action: "answer", text: "Delhi" });
  const second = await runLoop(s, h.deps, h.opts);
  assert.equal(second.status, "done");
  assert.match(seenByModel(h), /already asked the owner this exact thing/);
});

test("loop: identical parallel reads run once", async () => {
  const h = harness({
    script: [use(["web.search", { query: "x" }, "a"], ["web.search", { query: "x" }, "b"]), say("Found it.")],
    tools: { "web.search": () => ({ ok: true, text: "result about x" }) },
  });
  assert.equal((await runLoop(newState("find x"), h.deps, h.opts)).status, "done");
  assert.equal(h.log.tools.length, 1);
});

test("loop: evidence check sends an invented price back, the corrected answer passes clean", async () => {
  const h = harness({
    script: [
      use(["web.search", { query: "price" }, "a"]),
      say("It costs ₹999, see https://example.com/item"),
      say("It costs ₹500, see https://example.com/item"),
    ],
    tools: { "web.search": () => ({ ok: true, text: "Price ₹500 at https://example.com/item" }) },
  });
  const r = await runLoop(newState("what is the price?"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.match(r.text, /₹500/);
  assert.ok(!/could not verify/i.test(r.text));
  assert.match(seenByModel(h), /EVIDENCE CHECK/);
});

test("loop: a claim that stays unverified goes out with an honest note, not as fact", async () => {
  const h = harness({ script: [say("It costs ₹999."), say("It costs ₹999."), say("It costs ₹999.")] });
  const r = await runLoop(newState("what is the price?"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.match(r.text, /Note: I could not verify "₹999"/);
});
