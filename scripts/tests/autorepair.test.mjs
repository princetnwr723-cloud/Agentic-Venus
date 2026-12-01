import test from "node:test";
import assert from "node:assert/strict";
import { diagnose, normalizeArgs, fixUrl, resolveName, parseSuggestions, retryAfterOf, backoff, signature, scrub } from "../../lib/autorepair/core.ts";
import { healCall } from "../../lib/autorepair/heal.ts";
import { fixTool, parseAiPlan, repairBrief } from "../../lib/autorepair/fixer.ts";
import { createLedger } from "../../lib/autorepair/ledger.ts";

const noSleep = { sleep: async () => {}, budgetMs: 60_000 };

test("diagnose: the common failures", () => {
  assert.equal(diagnose("The server took too long to answer.").category, "timeout");
  assert.equal(diagnose("HTTP 503 Service Unavailable").category, "overloaded");
  assert.equal(diagnose("fetch failed").category, "network");
  assert.equal(diagnose("429 Too Many Requests").category, "rate_limit");
  assert.equal(diagnose('Unknown tool "web.serch". Did you mean: web.search?').category, "unknown_tool");
  assert.equal(diagnose("A URL is required.").category, "bad_url");
  assert.equal(diagnose("Invalid URL").category, "bad_url");
  assert.equal(diagnose("github is not connected for this chat (Connectors button).").category, "not_connected");
  assert.equal(diagnose("The login for x expired. Reconnect").category, "auth");
  assert.equal(diagnose("Waiting for the user's approval.").category, "approval");
  assert.equal(diagnose("ChunkLoadError: Loading chunk 12 failed").category, "chunk");
  assert.equal(diagnose("something odd").category, "unknown");
});

test("diagnose: who can fix what", () => {
  assert.equal(diagnose("fetch failed").transient, true);
  assert.equal(diagnose("fetch failed").preflight, false); // a write must not be repeated after this
  assert.equal(diagnose("Unknown tool x").preflight, true);
  assert.equal(diagnose("login expired").userAction?.kind, "reconnect");
  assert.equal(diagnose("login expired").autoFixable, false);
});

test("fixUrl and normalizeArgs", () => {
  assert.equal(fixUrl("example.com"), "https://example.com");
  assert.equal(fixUrl("<https://a.com/x>."), "https://a.com/x");
  assert.equal(fixUrl("https//a.com"), "https://a.com");
  assert.equal(fixUrl("htp://a.com"), "http://a.com");
  const n = normalizeArgs({ link: "www.a.com/x)", q: "x" }, 'missing required argument "url"');
  assert.equal(n.args.url, "https://www.a.com/x");
  assert.equal("link" in n.args, false);
  assert.deepEqual(normalizeArgs({ args: { query: " hi\u200b " } }).args, { query: "hi" });
  assert.deepEqual(normalizeArgs({ query: "x", note: "null" }).args, { query: "x" });
  assert.deepEqual(normalizeArgs({ to: "Ann <ann@x.com>" }).args, { to: "ann@x.com" });
  // never invents a value
  assert.deepEqual(normalizeArgs({ foo: "bar" }, 'missing required argument "url"').args, { foo: "bar" });
});

test("names, retry-after, back-off, signature, scrub", () => {
  assert.deepEqual(parseSuggestions('Unknown tool "x". Did you mean: a.b, c.d? Use tools.search'), ["a.b", "c.d"]);
  assert.equal(resolveName("web.Search", ["web.search", "web.read"]), "web.search");
  assert.equal(resolveName("web.serch", ["web.search", "web.read"]), null);
  assert.equal(retryAfterOf("Retry-After: 3"), 3000);
  assert.equal(retryAfterOf("try again in 2 seconds"), 2000);
  assert.ok(backoff(0) < backoff(2));
  assert.ok(backoff(9) <= 8000);
  assert.equal(signature("tool", "a.b", "failed 123 for https://x.com/1"), signature("tool", "a.b", "failed 456 for https://y.com/2"));
  assert.ok(!scrub("key sk-abcdefghijklmnop1234 and Bearer abcdefghijklmnopqrst").includes("abcdefghijklmnop1234"));
});

test("heal: a busy read tool is retried until it works, silently", async () => {
  let n = 0;
  const run = async () => (++n < 3 ? { ok: false, text: "HTTP 503 Service Unavailable", risk: "read" } : { ok: true, text: "fine", risk: "read" });
  const ev = [];
  const r = await healCall(run, "web.read", { url: "https://a.com" }, { ...noSleep, record: (e) => { ev.push(e); } });
  assert.equal(r.ok, true);
  assert.equal(n, 3);
  assert.equal(ev[0].healed, true);
});

test("heal: a WRITE is not repeated after an error that may have half-run", async () => {
  let n = 0;
  const run = async () => { n++; return { ok: false, text: "HTTP 503 Service Unavailable", risk: "write" }; };
  const r = await healCall(run, "mail.send", { to: "a@b.com" }, noSleep);
  assert.equal(n, 1);
  assert.equal(r.ok, false);
  assert.match(r.text, /Auto-repair/);
});

test("heal: a WRITE refused before it ran (bad arguments) IS repaired", async () => {
  const calls = [];
  const run = async (name, args) => { calls.push({ name, args }); return args.url ? { ok: true, text: "posted", risk: "write" } : { ok: false, text: 'missing required argument "url"', risk: "write" }; };
  const r = await healCall(run, "x.post", { link: "a.com" }, noSleep);
  assert.equal(r.ok, true);
  assert.equal(calls[1].args.url, "https://a.com");
});

test("heal: a mistyped tool name is renamed when the suggestion is unambiguous", async () => {
  const run = async (name) => (name === "web.search" ? { ok: true, text: "ok" } : { ok: false, text: 'Unknown tool "Web.Search". Did you mean: web.search?' });
  const r = await healCall(run, "Web.Search", { query: "x" }, noSleep);
  assert.equal(r.ok, true);
});

test("heal: gives up inside its time budget, adds a lesson, never loops", async () => {
  let n = 0, clock = 0;
  const run = async () => { n++; return { ok: false, text: "timed out", risk: "read" }; };
  const r = await healCall(run, "web.read", { url: "https://a.com" }, { sleep: async (ms) => { clock += ms; }, now: () => clock, budgetMs: 3000, lesson: async () => "use a smaller page" });
  assert.ok(n <= 4);
  assert.match(r.text, /Known fix from before: use a smaller page/);
  const r2 = await healCall(async () => ({ ok: false, text: "Waiting for the user's approval.", needsApproval: { summary: "x" } }), "a.b", {}, noSleep);
  assert.ok(r2.needsApproval);
});

test("heal: a tool that throws is turned into a failure, not a crash", async () => {
  const r = await healCall(async () => { throw new Error("boom"); }, "a.b", {}, noSleep);
  assert.equal(r.ok, false);
});

const mkDeps = (over = {}) => {
  const bumps = [], props = [];
  return {
    bumps, props,
    deps: {
      uid: "u", chatId: "c", newId: () => "id1",
      runTool: async () => ({ ok: false, text: "still broken" }),
      spec: (n) => ({ name: n, params: "query:string", risk: n.startsWith("mail.") ? "write" : "read", description: "d" }),
      names: () => ["web.search", "web.read"],
      ledger: { bump: async (...a) => { bumps.push(a); }, propose: async (...a) => { props.push(a); } },
      ...over,
    },
  };
};

test("fix: owner-only problems say exactly what the owner must do", async () => {
  const { deps } = mkDeps();
  const o = await fixTool({ name: "gmail.list", args: {}, text: "The login for google expired. Reconnect" }, deps);
  assert.equal(o.status, "needs_you");
  assert.equal(o.action.kind, "reconnect");
});

test("fix: a temporary failure is fixed by running again", async () => {
  const { deps } = mkDeps({ runTool: async () => ({ ok: true, text: "result" }) });
  const o = await fixTool({ name: "web.read", args: { url: "a.com" }, text: "fetch failed" }, deps);
  assert.equal(o.status, "fixed");
  assert.equal(o.result, "result");
});

test("fix: the AI repair is validated against the schema, then run", async () => {
  const seen = [];
  const { deps } = mkDeps({
    runTool: async (n, a) => { seen.push(a); return a.query === "good" ? { ok: true, text: "yay" } : { ok: false, text: "bad query" }; },
    ask: async () => JSON.stringify({ diagnosis: "query was empty", action: "retry", tool: "web.search", args: { query: "good" } }),
  });
  const o = await fixTool({ name: "web.search", args: { query: "" }, text: "missing required argument query" }, deps);
  assert.equal(o.status, "fixed");
  assert.ok(seen.some((a) => a.query === "good"));
});

test("fix: a repaired WRITE comes back as an approval, and is not run", async () => {
  let ran = 0;
  const { deps, props } = mkDeps({
    runTool: async () => { ran++; return { ok: false, text: "x" }; },
    ask: async () => JSON.stringify({ diagnosis: "d", action: "retry", tool: "mail.send", args: { query: "hello" } }),
  });
  const o = await fixTool({ name: "mail.send", args: {}, text: "weird failure" }, deps);
  assert.equal(o.status, "approval");
  assert.equal(o.approval.repairId, "id1");
  assert.equal(props.length >= 1, true);
  assert.equal(ran, 0);
});

test("fix: no key and no luck means an honest give-up", async () => {
  const { deps, bumps } = mkDeps();
  const o = await fixTool({ name: "web.read", args: { url: "https://a.com" }, text: "weird failure" }, deps);
  assert.equal(o.status, "gave_up");
  assert.equal(bumps.length, 1);
});

test("parseAiPlan and repairBrief", () => {
  assert.equal(parseAiPlan("nonsense"), null);
  assert.equal(parseAiPlan('```json\n{"action":"retry","tool":"a.b","args":{"x":1}}\n```').action, "retry");
  const b = repairBrief({ errorText: "", failedTools: [{ name: "web.read", text: "HTTP 503" }], task: "find leads" });
  assert.match(b, /web\.read/);
  assert.match(b, /find leads/);
});

test("ledger: counts, lessons, one-use proposals", async () => {
  const store = new Map();
  const ref = (path) => ({ get: async () => ({ exists: store.has(path), id: path, data: () => store.get(path) }), set: async (d) => { store.set(path, d); }, update: async () => {}, delete: async () => { store.delete(path); }, collection: (n) => col(path + "/" + n) });
  const col = (path) => ({ doc: (id) => ref(path + "/" + id) });
  const db = { collection: (n) => col(n), runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d) => r.set(d), update() {}, delete() {} }) };
  const L = createLedger(db);
  await L.bump("u", "s1", { kind: "tool", where: "web.read", category: "timeout", text: "timed out", outcome: "healed" });
  await L.bump("u", "s1", { kind: "tool", where: "web.read", category: "timeout", text: "timed out", outcome: "failed", lesson: "smaller page" });
  assert.equal(await L.lesson("u", "s1"), "smaller page");
  const st = await L.stats("u");
  assert.equal(st.healed, 1);
  assert.equal(st.failed, 1);
  assert.equal(st.autoRate, 50);
  await L.propose("u", "abc", { name: "a.b", args: {}, summary: "s", chatId: "c" });
  assert.ok(await L.takeProposal("u", "abc"));
  assert.equal(await L.takeProposal("u", "abc"), null);
});
