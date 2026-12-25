// Agent machine executors: chat=user key only, tool=Composio (PC asleep),
// browser=E2B wake + honest stub, plan gate, metering, calm English errors,
// no fake success. All network + Firestore faked; no secret values used.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createExecutors, callModel, planGateFull, meteringPatch, pullJobKey,
  toolRisk, PLAN_CAPS, MESSAGES, weekStartUtc,
} from "../../services/agent-machine/executors.mjs";
import { runJob, planGate } from "../../services/agent-machine/routing.mjs";

const NOW = Date.UTC(2026, 11, 25, 10, 0, 0); // Thu 25 Dec 2026
const OWNER_ENV = { COMPOSIO_API_KEY: "owner-composio", E2B_API_KEY: "e2b_owner",
  FIREBASE_PROJECT_ID: "p", ROUTINE_RUNNER_SECRET: "test-runner-secret" };
const PLAN = { plan: "pro", status: "active", accessUntil: NOW + 86_400_000 };

function fakeStore(docs = {}) {
  const patches = [], deletes = [];
  return { patches, deletes,
    getDoc: async (env, path) => docs[path] ?? null,
    patchDoc: async (env, path, obj) => { patches.push({ path, obj }); docs[path] = { ...(docs[path] ?? {}), ...obj }; },
    deleteDoc: async (env, path) => { deletes.push(path); delete docs[path]; } };
}
const storeFor = (extra = {}) => fakeStore({
  "users/u1/billing/plan": { ...PLAN },
  "users/u1/billing/usage": { tokenWeekStart: weekStartUtc(NOW), tokensWeek: 100,
    windowStart: NOW - 1000, pcSeconds: 60 },
  ...extra });
const job = (prompt, extra = {}) => ({ id: "j1", uid: "u1", chatId: "c1", prompt,
  path: "users/u1/jobs/j1", ...extra });
const jsonRes = (status, data) => ({ status, ok: status < 300, json: async () => data });
const cred = (provider = "openai", model = "gpt-4o-mini") =>
  async () => ({ provider, model, apiKey: "user-key-123" });
const make = (deps = {}) => createExecutors({ now: () => NOW, store: storeFor(),
  resolveUserKey: cred(), ...deps });

test("plan caps mirror lib/plan-limits.ts (Prince's exact numbers)", () => {
  const src = readFileSync(new URL("../../lib/plan-limits.ts", import.meta.url), "utf8");
  for (const n of ["20_000_000", "50_000_000", "100_000_000"])
    assert.ok(src.includes(n), n);
  assert.equal(PLAN_CAPS.pro.tokensPerWeek, 20_000_000);
  assert.equal(PLAN_CAPS.plus.cloudHoursPerMonth, 60);
  assert.equal(PLAN_CAPS.max.trialTokens, 10_000_000);
  assert.equal(PLAN_CAPS.max.trialCloudHours, 5);
});

test("chat: user key to OpenAI, usage metered, PC never woken", async () => {
  const calls = [];
  const store = storeFor();
  const ex = make({ store, fetchFn: async (url, init) => {
    calls.push({ url, init });
    return jsonRes(200, { choices: [{ message: { content: "Hello!" } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 } });
  } });
  const out = await runJob(job("hi"), ex, OWNER_ENV);
  assert.equal(out.state, "done"); assert.equal(out.result, "Hello!");
  assert.equal(out.tokensUsed, 15); assert.equal(out.cloudSecondsUsed, 0);
  assert.equal(calls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(calls[0].init.headers.authorization, "Bearer user-key-123");
  assert.ok(!calls.some((c) => String(c.url).includes("e2b")), "chat must not wake PC");
  const usage = store.patches.find((p) => p.path.endsWith("billing/usage"));
  assert.equal(usage.obj.tokensWeek, 115);
  assert.equal(usage.obj.pcSeconds, 60, "chat burns no cloud seconds");
});

test("chat: anthropic / gemini / openrouter shapes", async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (url.includes("anthropic")) return jsonRes(200,
      { content: [{ type: "text", text: "A" }], usage: { input_tokens: 3, output_tokens: 2 } });
    if (url.includes("generativelanguage")) return jsonRes(200,
      { candidates: [{ content: { parts: [{ text: "G" }] } }],
        usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 } });
    return jsonRes(200, { choices: [{ message: { content: "O" } }], usage: {} });
  };
  const a = await callModel({ provider: "anthropic", model: "claude-sonnet-5", apiKey: "k" },
    job("hi"), { fetchFn });
  assert.equal(a.text, "A"); assert.equal(a.tokensUsed, 5);
  assert.equal(seen[0].headers["x-api-key"], "k");
  const g = await callModel({ provider: "gemini", model: "gemini-2.0-flash", apiKey: "k" },
    job("hi"), { fetchFn });
  assert.equal(g.text, "G"); assert.equal(g.tokensUsed, 5);
  assert.equal(seen[1].headers["x-goog-api-key"], "k");
  const o = await callModel({ provider: "openrouter", model: "openai/gpt-4o-mini", apiKey: "k" },
    job("hi"), { fetchFn });
  assert.equal(o.text, "O"); assert.equal(o.estimated, true, "no usage = honest estimate");
  assert.ok(seen[2].url.startsWith("https://openrouter.ai/api/v1/"));
});

test("no user key = calm fail, owner keys never used as model key", async () => {
  let fetched = false;
  const ex = make({ resolveUserKey: async () => null,
    fetchFn: async () => { fetched = true; return jsonRes(200, {}); } });
  const out = await runJob(job("hi"), ex, OWNER_ENV);
  assert.equal(out.state, "failed");
  assert.equal(out.error, MESSAGES.noUserKey);
  assert.equal(fetched, false);
});

test("provider 401/429/empty = calm English, raw body never forwarded", async () => {
  for (const [status, msg] of [[401, MESSAGES.keyRejected], [429, MESSAGES.modelLimit]]) {
    const ex = make({ fetchFn: async () =>
      jsonRes(status, { error: { message: "raw secret-ish detail user-key-123" } }) });
    const out = await runJob(job("hi"), ex, OWNER_ENV);
    assert.equal(out.state, "failed"); assert.equal(out.error, msg);
    assert.ok(!out.error.includes("user-key-123"));
  }
  const ex = make({ fetchFn: async () =>
    jsonRes(200, { choices: [{ message: { content: "  " } }] }) });
  assert.equal((await runJob(job("hi"), ex, OWNER_ENV)).state, "failed");
});

test("plan gate: free refused, trial token cap, cloud cap browser-only, 80% warn", () => {
  assert.equal(planGateFull(null, {}, "chat", NOW).ok, false);
  assert.equal(planGateFull({ plan: "pro", status: "active", accessUntil: NOW - 1 }, {}, "chat", NOW).ok, false);
  assert.equal(planGateFull({ plan: "pro", state: "active" }, {}, "chat", NOW).ok, true);
  const trial = { ...PLAN, trialing: true, trialEndsAt: NOW + 1000 };
  assert.equal(planGateFull(trial, { trialTokens: 5_000_000 }, "chat", NOW).code, "tokens");
  const cloudFull = { windowStart: NOW - 1000, pcSeconds: 30 * 3600,
    tokenWeekStart: weekStartUtc(NOW), tokensWeek: 0 };
  assert.equal(planGateFull(PLAN, cloudFull, "browser", NOW).code, "cloud_hours");
  assert.equal(planGateFull(PLAN, cloudFull, "chat", NOW).ok, true, "chat never burns cloud");
  assert.equal(planGateFull(PLAN, cloudFull, "tool", NOW).ok, true);
  const warn = planGateFull(PLAN, { tokenWeekStart: weekStartUtc(NOW),
    tokensWeek: 17_000_000, windowStart: NOW }, "chat", NOW);
  assert.equal(warn.ok, true); assert.equal(warn.warn80, true);
  // routing planGate accepts both doc shapes
  assert.equal(planGate(PLAN, NOW).ok, true);
  assert.equal(planGate({ plan: "pro", state: "active" }, NOW).ok, true);
  assert.equal(planGate({ plan: "pro", status: "ended", accessUntil: NOW + 9999 }, NOW).ok, false);
});

test("metering patch: week/month rolls + trial totals", () => {
  const p = meteringPatch({ tokenWeekStart: 1, tokensWeek: 999, windowStart: 1,
    pcSeconds: 999, tokens: 999, trialTokens: 10 },
    { tokensUsed: 50, cloudSecondsUsed: 30, trialing: true }, NOW);
  assert.equal(p.tokensWeek, 50); assert.equal(p.pcSeconds, 30);
  assert.equal(p.trialTokens, 60); assert.equal(p.tokenWeekStart, weekStartUtc(NOW));
});

test("jobKey: sealed user key pulled once, doc deleted, wrong uid fails", async () => {
  // Seal exactly like the app/bridge contract: HKDF(ROUTINE_RUNNER_SECRET).
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(OWNER_ENV.ROUTINE_RUNNER_SECRET),
    "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("agenticvenus-jobkey-salt"),
      info: enc.encode("agenticvenus-jobkey-v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode("u1:j1") }, key, enc.encode("sk-user")));
  const store = storeFor({ "users/u1/jobKeys/j1": { provider: "openai", model: "gpt-4o-mini",
    iv: Buffer.from(iv).toString("base64"), ct: Buffer.from(ct).toString("base64") } });
  const got = await pullJobKey(OWNER_ENV, "u1", "j1", store);
  assert.deepEqual(got, { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-user" });
  assert.deepEqual(store.deletes, ["users/u1/jobKeys/j1"]);
  assert.equal(await pullJobKey(OWNER_ENV, "u1", "j1", store), null, "one-time only");
});

function composioFetch(calls, { tool = "GMAIL_FETCH_EMAILS", data = { emails: [{ subject: "Hi" }] } } = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u.includes("api.openai.com")) {
      const body = JSON.parse(init.body);
      const isPlan = JSON.stringify(body).includes("Pick exactly ONE tool");
      return jsonRes(200, { choices: [{ message: { content: isPlan
        ? JSON.stringify({ toolkit: "gmail", tool, arguments: { max_results: 5 } })
        : "You have 1 email: Hi." } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    }
    if (u.includes("/connected_accounts"))
      return jsonRes(200, { items: [{ id: "acc1", toolkit: { slug: "gmail" }, status: "ACTIVE" }] });
    if (u.includes("/tools/execute/"))
      return jsonRes(200, { successful: true, data });
    if (u.includes("/tools?"))
      return jsonRes(200, { items: [{ slug: tool, description: "Fetch emails",
        tags: ["important"], input_parameters: { properties: { max_results: {} } } }] });
    throw new Error("unexpected " + u);
  };
}

test("tool: Composio read runs with owner key, PC asleep, result summarized", async () => {
  const calls = [];
  const ex = make({ fetchFn: composioFetch(calls) });
  const out = await runJob(job("check my email inbox"), ex, OWNER_ENV);
  assert.equal(out.state, "done"); assert.match(out.result, /1 email/);
  assert.equal(out.cloudSecondsUsed, 0);
  const exec = calls.find((c) => c.url.includes("/tools/execute/GMAIL_FETCH_EMAILS"));
  assert.ok(exec); assert.equal(exec.init.headers["x-api-key"], "owner-composio");
  assert.equal(JSON.parse(exec.init.body).connected_account_id, "acc1");
  assert.ok(!calls.some((c) => c.url.includes("e2b")), "tool lane must not wake PC");
  assert.equal(out.tokensUsed, 30, "plan + summary model calls both metered");
});

test("tool: write tool blocked without approval, runs with approvedTool", async () => {
  assert.equal(toolRisk("GMAIL_SEND_EMAIL", "gmail"), "write");
  assert.equal(toolRisk("GMAIL_FETCH_EMAILS", "gmail"), "read");
  const calls = [];
  const ex = make({ fetchFn: composioFetch(calls, { tool: "GMAIL_SEND_EMAIL" }) });
  const blocked = await runJob(job("send an email to Ravi"), ex, OWNER_ENV);
  assert.equal(blocked.state, "failed"); assert.match(blocked.error, /needs your OK/);
  assert.ok(!calls.some((c) => c.url.includes("/tools/execute/")), "nothing sent");
  const ok = await runJob(job("send an email to Ravi", { approvedTool: "GMAIL_SEND_EMAIL" }),
    ex, OWNER_ENV);
  assert.equal(ok.state, "done");
});

test("tool: no COMPOSIO_API_KEY in tijori = calm setup fail", async () => {
  const ex = make({ fetchFn: async () => { throw new Error("must not fetch"); } });
  const out = await runJob(job("check my email"), ex, { ...OWNER_ENV, COMPOSIO_API_KEY: "" });
  assert.equal(out.state, "failed"); assert.equal(out.error, MESSAGES.composioNotSetUp);
});

test("browser: E2B starts, stub fails honestly, paused, seconds metered", async () => {
  const calls = []; const store = storeFor();
  const ex = make({ store, fetchFn: async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/sandboxes")) return jsonRes(201, { sandboxID: "sb1" });
    if (String(url).endsWith("/pause")) return jsonRes(200, {});
    throw new Error("unexpected " + url);
  } });
  const out = await runJob(job("book a flight to Delhi"), ex, OWNER_ENV);
  assert.equal(out.state, "failed", "stub must never claim done");
  assert.equal(out.error, MESSAGES.browserLoopPending);
  assert.equal(out.sandboxId, "sb1");
  assert.ok(out.cloudSecondsUsed >= 1);
  const create = calls.find((c) => c.url.endsWith("/sandboxes"));
  assert.equal(create.init.headers["x-api-key"], "e2b_owner");
  const body = JSON.parse(create.init.body);
  assert.equal(body.envs.VENUS_MODEL_API_KEY, "user-key-123", "user key inside PC only");
  assert.ok(!JSON.stringify(body).includes("e2b_owner"), "owner key never enters PC");
  assert.ok(calls.some((c) => c.url.endsWith("/sandboxes/sb1/pause")), "paused, no burn");
  const usage = store.patches.find((p) => p.path.endsWith("billing/usage"));
  assert.ok(usage.obj.pcSeconds > 60, "cloud seconds folded into usage");
});

test("browser: wired loop result is real done; missing E2B key calm-fails", async () => {
  const ex = make({ browserLoop: async ({ sandboxId }) =>
      ({ result: `Options ready on ${sandboxId}`, tokensUsed: 42 }),
    fetchFn: async (url) => String(url).endsWith("/sandboxes")
      ? jsonRes(201, { sandboxID: "sb2" }) : jsonRes(200, {}) });
  const out = await runJob(job("book a flight"), ex, OWNER_ENV);
  assert.equal(out.state, "done"); assert.match(out.result, /sb2/);
  assert.equal(out.tokensUsed, 42); assert.ok(out.cloudSecondsUsed >= 1);
  const noKey = await runJob(job("book a flight"), make({ fetchFn: async () => jsonRes(200, {}) }),
    { ...OWNER_ENV, E2B_API_KEY: "" });
  assert.equal(noKey.state, "failed"); assert.equal(noKey.error, MESSAGES.e2bNotSetUp);
});
