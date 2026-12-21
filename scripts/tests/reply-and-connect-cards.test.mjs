// Prince, 21 Dec: (1) many messages got NO reply; (2) connect cards showed as raw
// composio.connect({...}) code. Every message must end with a visible reply, and every
// connect pattern must become a real card with the raw code stripped.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractConnectCards, embedConnectCards, appSlug } from "../../lib/connect-card-core.ts";
import { isBlankReply, ensureReply, fallbackReply, replyLanguage } from "../../lib/reply-guard-core.ts";
import { runLoop, newState, DEFAULT_LOOP } from "../../lib/agent/loop.ts";
import { runSliceCore } from "../../lib/agent/slice.ts";
import { paramsToSchema } from "../../lib/agent/tool-schema.ts";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

// ---------- Bug 2: text -> Connect cards ----------

test("screenshot case: four apps written as code become four cards, no raw code left", () => {
  const text = [
    "Ye lo connect buttons apne business apps ke liye:",
    "1. Google Workspace (Gmail, Calendar, Drive, Sheets) — Communications ke liye:",
    "```json",
    'composio.connect({"app": "gmail"})',
    "```",
    "2. **GitHub** — Code ke liye:",
    "```json",
    'composio.connect({"app": "github"})',
    "```",
    "3. **Slack** — Team chat ke liye:",
    'composio.connect({"app": "slack"})',
    "4. **Firecrawl** — Research ke liye:",
    "```json",
    'composio.connect({"app": "firecrawl"})',
    "```",
    "Batao bhai, main turant connect button generate kar deta hoon!",
  ].join("\n");
  const { text: clean, cards } = extractConnectCards(text, "chat1");
  assert.deepEqual(cards.map((c) => c.app), ["gmail", "github", "slack", "firecrawl"]);
  assert.equal(cards[0].name, "Gmail");
  assert.equal(cards[0].logo, "/logos/gmail.svg");
  assert.equal(cards[1].logo, "/logos/github.svg");
  assert.equal(cards[3].name, "Firecrawl");
  assert.ok(cards.every((c) => c.chatId === "chat1" && c.v === 1));
  assert.ok(!/composio\.connect/.test(clean), "raw code stripped");
  assert.ok(!/```/.test(clean), "empty fences stripped");
  assert.ok(clean.includes("connect buttons"), "prose kept");
});

test("inline, single quotes, bare string, dedupe, unknown app, proper block anywhere", () => {
  const { text: clean, cards } = extractConnectCards(
    "Pehle ye: composio.connect({'app': 'notion'}) phir composio.connect(\"notion\") dobara, aur composio.connect({\"app\":\"some-new-app\"}).\n" +
    "```composio\n{\"v\":1,\"app\":\"gmail\",\"name\":\"Gmail\",\"logo\":\"/logos/gmail.svg\",\"chatId\":\"c9\"}\n```\nHo gaya.",
    "chat2",
  );
  assert.deepEqual(cards.map((c) => c.app), ["notion", "somenewapp", "gmail"]);
  assert.equal(cards[0].logo, "/logos/notion.svg");
  assert.ok(cards[1].name.length > 0, "unknown app still gets a clean name");
  assert.ok(!/composio/.test(clean));
  assert.ok(clean.includes("Ho gaya."));
});

test("no connect pattern: text untouched, no cards", () => {
  const { text, cards } = extractConnectCards("Normal jawab hai, koi code nahi.", "c");
  assert.equal(text, "Normal jawab hai, koi code nahi.");
  assert.equal(cards.length, 0);
});

test("embedConnectCards rewrites saved text into proper blocks; slug aliases", () => {
  const out = embedConnectCards('Connect karo: composio.connect({"app": "google-sheets"})', "chat3");
  assert.ok(out.includes("```composio"));
  assert.ok(out.includes('"app":"googlesheets"'));
  assert.ok(!out.includes("composio.connect("));
  assert.equal(appSlug("Google Calendar"), "googlecalendar");
  assert.equal(appSlug("gmail"), "gmail");
});

// ---------- Bug 1: never silence ----------

test("blank detection: empty, dots, tool markup; a connect card is a reply", () => {
  assert.ok(isBlankReply(""));
  assert.ok(isBlankReply("…"));
  assert.ok(isBlankReply("  . . .  "));
  assert.ok(isBlankReply('[[TOOL:web.search|{"q":"x"}]]'));
  assert.ok(!isBlankReply("Haan bhai, kar sakta hu."));
  assert.ok(!isBlankReply('```composio\n{"v":1,"app":"gmail","name":"Gmail","logo":"","chatId":"c"}\n```'));
});

test("fallback is always English (system text) and gives a retry path", () => {
  assert.equal(replyLanguage("Kya tum contact kr sakte ho kya unko"), "hinglish"); // detection still works
  const hi = fallbackReply("Kya tum contact kr sakte ho kya unko");
  assert.ok(/send it once more/.test(hi) && /Ask again/.test(hi), hi);
  assert.ok(!/dobara|bhej|Bhai/.test(hi), hi);
  const en = fallbackReply("Can you contact them please");
  assert.equal(en, hi);
  assert.equal(ensureReply("Real answer", "q"), "Real answer");
  assert.ok(/send it once more/.test(ensureReply("…", "Kya hua bhai batao")));
});

const U = () => ({ inTok: 10, outTok: 5, cacheRead: 0, cacheWrite: 0 });
function loopHarness(script) {
  const queue = [...script];
  const deps = {
    model: "gemini-3.5-flash-lite", now: () => 1_000_000, sleep: async () => {},
    emit: () => {}, save: async () => {}, shouldStop: async () => false,
    summarize: async () => "S",
    callModel: async () => queue.shift() ?? { text: "", calls: [], stop: "end", usage: U() },
    runTool: async () => ({ ok: true, text: "ok" }),
  };
  const opts = { ...DEFAULT_LOOP, tools: [{ name: "web.search", description: "s", schema: paramsToSchema("query:string"), risk: "read" }],
    system: { stable: "s", volatile: "" }, deadline: 9_999_999_999 };
  return { deps, opts };
}

test("loop: model answers empty twice, then a direct answer is forced through", async () => {
  const { deps, opts } = loopHarness([
    { text: "", calls: [], stop: "end", usage: U() },
    { text: "…", calls: [], stop: "end", usage: U() },
    { text: "Haan bhai, contact kar sakta hu. Pehle Gmail connect karna hoga.", calls: [], stop: "end", usage: U() },
  ]);
  const res = await runLoop(newState("Kya tum contact kr sakte ho kya unko"), deps, opts);
  assert.equal(res.status, "done");
  assert.ok(res.text.includes("contact kar sakta hu"));
});

test("loop: model stays empty forever -> honest English fallback, never silence/Done.", async () => {
  const { deps, opts } = loopHarness([]);
  const res = await runLoop(newState("Kya tum contact kr sakte ho kya unko"), deps, opts);
  assert.equal(res.status, "done");
  assert.ok(res.text.length > 30 && /send it once more/.test(res.text) && !/dobara|bhej/.test(res.text), res.text);
});

test("slice: a failed run posts a visible reply to the chat", async () => {
  const posted = [];
  const state = newState("Kya tum contact kr sakte ho kya unko");
  const { deps, opts } = loopHarness([]);
  deps.callModel = async () => { const e = new Error("400: bad request"); e.status = 400; throw e; };
  const res = await runSliceCore({
    S: { patchRun: async () => {} }, run: { chatId: "c1", task: state.task, slices: 1, createdAt: 0 },
    uid: "u", runId: "r", startedAt: 0, state, deps, opts,
    emit: () => {}, finish: async () => {}, cleanup: async () => {},
    io: { postToChat: async (t) => posted.push(t), notify: () => {}, kick: () => {}, afterDone: () => {}, link: "" },
  });
  assert.ok(["error", "budget"].includes(res.status), res.status);
  assert.equal(posted.length, 1, "exactly one visible reply posted");
  assert.ok(posted[0].length > 20);
});

test("slice: done answer with written connect code is saved as proper card blocks", async () => {
  const posted = [];
  const state = newState("Gmail connect karo bhai");
  const { deps, opts } = loopHarness([
    { text: 'Ye lo bhai:\n```json\ncomposio.connect({"app": "gmail"})\n```', calls: [], stop: "end", usage: U() },
  ]);
  const res = await runSliceCore({
    S: { patchRun: async () => {} }, run: { chatId: "c7", task: state.task, slices: 1, createdAt: 0 },
    uid: "u", runId: "r", startedAt: 0, state, deps, opts,
    emit: () => {}, finish: async () => {}, cleanup: async () => {},
    io: { postToChat: async (t) => posted.push(t), notify: () => {}, kick: () => {}, afterDone: () => {}, link: "" },
  });
  assert.equal(res.status, "done");
  assert.ok(posted[0].includes("```composio") && posted[0].includes('"app":"gmail"'));
  assert.ok(!posted[0].includes("composio.connect("));
});

test("wiring: prompt forbids writing the call; thread renders cards; submit queues", () => {
  assert.ok(src("lib/tools/prompt.ts").includes("NEVER write composio.connect"));
  assert.ok(src("components/dashboard/ChatThread.tsx").includes("extractConnectCards"));
  assert.ok(src("app/dashboard/page.tsx").includes("submitQueueRef"));
  assert.ok(src("lib/agent/worker.ts").includes("postToChat(fallbackReply"));
});
