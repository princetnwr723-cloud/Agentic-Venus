// Chat / run / queue / redirect / stop / gesture race regressions (Area A bug hunt).
// Real store, loop, slice and pure chat helpers — no network, fake Firestore.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeDb } from "./helpers/fake-db.mjs";
import { createStore } from "../../lib/agent/store.ts";
import { DEFAULT_LOOP, newState, resolvePending, runLoop } from "../../lib/agent/loop.ts";
import { runSliceCore } from "../../lib/agent/slice.ts";
import { planTick } from "../../lib/agent/actions.ts";
import { endWork, mergeServerMessages, pushWork, setWorkLabel, uniqueMessageTimes } from "../../lib/chat-run-core.ts";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const runDoc = (over = {}) => ({
  id: "r1", chatId: "c1", task: "t", provider: "anthropic", model: "m", keyRef: "vault:k", fallbacks: [],
  status: "queued", round: 0, createdAt: 1, updatedAt: 1, lease: null, pending: null, reply: null,
  usage: { inTok: 0, outTok: 0, cacheRead: 0, cacheWrite: 0 }, costMicros: 0, calls: 0, compactions: 0,
  tainted: false, stateVer: 0, stateChunks: 0, maxRounds: 40, slices: 0, ...over,
});
const storeWith = async (over = {}) => {
  const { db } = fakeDb();
  const S = createStore(db);
  await S.createRun("u1", runDoc(over));
  return S;
};

// ---------------------------------------------------------------- message identity
test("messages stamped in the same millisecond get distinct, increasing times", () => {
  const out = uniqueMessageTimes([{ at: 100 }], [{ at: 100, c: "user" }, { at: 100, c: "agent" }, { at: 90, c: "late" }]);
  assert.deepEqual(out.map((m) => m.at), [101, 102, 103]);
  assert.deepEqual(uniqueMessageTimes([], [{ at: 5 }]).map((m) => m.at), [5]);
});

test("server merge keeps a same-millisecond message and takes over a changed reaction", () => {
  const local = [{ role: "user", content: "hi", at: 100 }, { role: "assistant", content: "draft", at: 101 }];
  const server = [
    { role: "user", content: "hi", at: 100, reaction: "🔥" },
    { role: "assistant", content: "final", at: 100 },
  ];
  const merged = mergeServerMessages(local, server);
  assert.equal(merged.changed, true);
  assert.equal(merged.messages.length, 3);
  assert.equal(merged.messages.find((m) => m.content === "hi").reaction, "🔥");
  assert.ok(merged.messages.some((m) => m.content === "final"));
  assert.equal(mergeServerMessages(local, local).changed, false);
});

// ---------------------------------------------------------------- work stack
test("ending one owner never erases another owner's running work", () => {
  let stack = pushWork([], { label: "chat", startedAt: 1, steps: ["chat"], owner: "chat" });
  stack = pushWork(stack, { label: "pc", startedAt: 2, steps: ["pc"], owner: "pc" });
  stack = setWorkLabel(stack, "chat", "understood");
  assert.equal(stack[0].label, "understood");
  const after = endWork(stack, "chat");
  assert.equal(after.empty, false);
  assert.equal(after.stack[0].owner, "pc");
  assert.equal(endWork(after.stack, "pc").empty, true);
});

// ---------------------------------------------------------------- store races
test("same client request creates one run, however many times it is retried", async () => {
  const { db } = fakeDb();
  const S = createStore(db);
  const [a, b] = await Promise.all([S.createRunIfAbsent("u1", runDoc()), S.createRunIfAbsent("u1", runDoc())]);
  assert.equal([a.created, b.created].filter(Boolean).length, 1);
  assert.equal(a.run.id, b.run.id);
});

test("two redirects before the next step are both kept, and consumed exactly once", async () => {
  const S = await storeWith({ status: "running" });
  await Promise.all([S.appendSteer("u1", "r1", "first: check mail"), S.appendSteer("u1", "r1", "second: then summarise")]);
  const taken = await S.consumeSteer("u1", "r1");
  assert.match(taken, /first: check mail/);
  assert.match(taken, /second: then summarise/);
  assert.equal(await S.consumeSteer("u1", "r1"), null);
  // a redirect landing after the take is not erased
  await S.appendSteer("u1", "r1", "third");
  assert.equal(await S.consumeSteer("u1", "r1"), "third");
});

test("stop vs lease claim: a stopped queued run cannot be resurrected by a slice", async () => {
  const S = await storeWith({ status: "queued" });
  const stopped = await S.stopRun("u1", "r1");
  assert.equal(stopped.ended, true);
  assert.equal(await S.claimLease("u1", "r1", "w1", 60_000), null);
  assert.equal((await S.getRun("u1", "r1")).status, "stopped");
});

test("stop on a running run asks it to stop after the current step", async () => {
  const S = await storeWith({ status: "running", lease: { owner: "w", until: Date.now() + 60_000 } });
  const stopped = await S.stopRun("u1", "r1");
  assert.equal(stopped.ended, false);
  assert.equal((await S.getRun("u1", "r1")).stopRequested, true);
});

test("a card answered from two tabs is answered exactly once (first answer wins)", async () => {
  const pending = { id: "p1", kind: "approve_tool", name: "mail.send", summary: "send", toolUseId: "t1", expiresAt: Date.now() + 60_000 };
  const S = await storeWith({ status: "paused", pending });
  const [a, b] = await Promise.all([
    S.claimReply("u1", "r1", "p1", { action: "approve" }),
    S.claimReply("u1", "r1", "p1", { action: "deny" }),
  ]);
  assert.equal([a, b].filter(Boolean).length, 1);
  assert.equal((await S.getRun("u1", "r1")).reply.action, "approve");
});

test("double Continue grants the extra cost allowance once", async () => {
  const S = await storeWith({ status: "budget", costExtra: 0, error: { code: "cost", message: "cap" } });
  const [a, b] = await Promise.all([S.continueBudget("u1", "r1", true), S.continueBudget("u1", "r1", true)]);
  assert.equal([a, b].filter(Boolean).length, 1);
  const run = await S.getRun("u1", "r1");
  assert.equal(run.status, "queued");
  assert.equal(run.costExtra, 1);
});

test("tick never overwrites an answer the owner already gave with a timeout", () => {
  const pending = { id: "p1", kind: "ask_user", summary: "?", toolUseId: "t1", expiresAt: 10 };
  assert.deepEqual(planTick({ status: "paused", pending, reply: { action: "answer", text: "yes" } }, null, 100), { do: "resume" });
  assert.equal(planTick({ status: "paused", pending, reply: null }, null, 100).do, "answer");
});

// ---------------------------------------------------------------- loop races
function harness(script, extraDeps = {}) {
  const calls = [], tools = [], events = [];
  const deps = {
    callModel: async (req) => { calls.push(req); return script.shift() ?? { text: "done", calls: [], stop: "end", usage: { inTok: 1, outTok: 1, cacheRead: 0, cacheWrite: 0 } }; },
    runTool: async (name, input) => { tools.push({ name, input }); return { ok: true, text: "ok" }; },
    summarize: async () => "summary",
    emit: async (e) => events.push(e),
    save: async () => {},
    shouldStop: async () => false,
    now: () => 1_700_000_000_000,
    sleep: async () => {},
    model: "m",
    ...extraDeps,
  };
  const opts = {
    ...DEFAULT_LOOP,
    tools: [
      { name: "web.search", description: "", schema: { type: "object", properties: { q: { type: "string" } } }, risk: "read" },
      { name: "mail.send", description: "", schema: { type: "object", properties: { to: { type: "string" } } }, risk: "write" },
    ],
    system: { stable: "s", volatile: "" },
    deadline: 1_700_000_000_000 + 600_000,
  };
  return { deps, opts, calls, tools, events };
}
const use = (...calls) => ({ text: "", calls: calls.map(([name, input, id]) => ({ id, name, input })), stop: "tool_use", usage: { inTok: 1, outTok: 1, cacheRead: 0, cacheWrite: 0 } });
const say = (text) => ({ text, calls: [], stop: "end", usage: { inTok: 1, outTok: 1, cacheRead: 0, cacheWrite: 0 } });

test("redirect mid-task cancels the still-queued old-plan tools", async () => {
  let steer = null;
  const h = harness(
    [use(["web.search", { q: "a" }, "t1"], ["mail.send", { to: "x@y.z" }, "t2"]), say("summarised instead")],
    {
      steer: async () => { const t = steer; steer = null; return t; },
      runTool: async (name, input) => { h.tools.push({ name, input }); steer = "stop, summarise now"; return { ok: true, text: "ok" }; },
    },
  );
  const r = await runLoop(newState("research then mail"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.deepEqual(h.tools.map((t) => t.name), ["web.search"], "the queued mail.send from the old plan never ran");
  assert.match(JSON.stringify(h.calls.at(-1).messages), /NEW INSTRUCTION FROM THE OWNER/);
  assert.match(JSON.stringify(h.calls.at(-1).messages), /Cancelled: the owner redirected/);
});

test("stop asked while the final answer was written is honoured", async () => {
  let stop = false;
  const h = harness([say("final answer")], {
    shouldStop: async () => stop,
    callModel: async (req) => { h.calls.push(req); stop = true; return say("final answer"); },
  });
  const r = await runLoop(newState("task"), h.deps, h.opts);
  assert.equal(r.status, "stopped");
});

test("duplicate tool-call ids from the model do not drop a call", async () => {
  const h = harness([use(["web.search", { q: "a" }, "same"], ["web.search", { q: "b" }, "same"]), say("both done")]);
  const r = await runLoop(newState("search twice"), h.deps, h.opts);
  assert.equal(r.status, "done");
  assert.deepEqual(h.tools.map((t) => t.input.q), ["a", "b"]);
});

test("an approved action started before a crash is not run again on resume", async () => {
  const s = newState("send mail");
  s.queue = [{ id: "t1", name: "mail.send", input: { to: "x@y.z" } }];
  s.inflight = "t1";
  s.pending = { id: "p1", kind: "approve_tool", name: "mail.send", summary: "send", toolUseId: "t1", args: { to: "x@y.z" }, expiresAt: Date.now() + 60_000 };
  let ran = 0;
  const h = harness([], { runTool: async () => { ran++; return { ok: true, text: "sent" }; } });
  await resolvePending(s, h.deps, { action: "approve" });
  assert.equal(ran, 0);
  assert.match(s.turnResults[0].content, /may or may not have happened/);
  assert.equal(s.queue.length, 0);
  assert.equal(s.pending, null);
});

test("cost-cap pause keeps the temporary key so Continue can resume", async () => {
  const { db } = fakeDb();
  const S = createStore(db);
  const run = runDoc({ status: "running", tempKey: "agent.tmp.x" });
  await S.createRun("u1", run);
  let cleaned = 0;
  const state = newState("task");
  state.costMicros = 10_000_000;
  const h = harness([say("never")]);
  const out = await runSliceCore({
    S, run, uid: "u1", runId: "r1", startedAt: Date.now(), state, deps: h.deps,
    opts: { ...h.opts, maxCostMicros: 1 },
    emit: async () => {}, finish: (patch, wake) => S.release("u1", "r1", patch, wake),
    cleanup: async () => { cleaned++; },
    io: { postToChat: async () => {}, notify: () => {}, kick: () => {}, afterDone: () => {}, link: "https://x" },
  });
  assert.equal(out.status, "budget");
  assert.equal(cleaned, 0, "temp key must survive until the run really ends");
});

// ---------------------------------------------------------------- wiring (source-level)
test("dashboard: synchronous per-chat submit lock, idempotent handover, no stale-base streaming", () => {
  const page = src("app/dashboard/page.tsx");
  assert.match(page, /submitLockRef\.current\.has\(chatId\)/);
  assert.match(page, /clientRequestId: requestId/);
  assert.match(page, /MAX_CHAT_MESSAGE_CHARS/);
  assert.ok(!page.includes("messages: [...base,"), "streaming must not overwrite messages that arrived meanwhile");
  assert.match(page, /key=\{`\$\{activeChat\.id\}:\$\{activeThread\}`\}/, "thread state resets per chat/thread");
  assert.match(page, /approvalQueue/, "approvals queue instead of overwriting");
});

test("gestures: second finger cannot hijack, copy only claims success when it copied", () => {
  const thread = src("components/dashboard/ChatThread.tsx");
  assert.match(thread, /if \(drag\.current\) return; \/\/ a second finger/);
  assert.match(thread, /copyText\(plainText\)\.then\(\(ok\)/);
  assert.match(thread, /canRetry: Boolean\(onRetry\) && !busy/);
});
