// MCP v2: chat picker, per-chat tools, write gate, Claude-written video storyboard, image results. Server actions are faked.
import test from "node:test";
import assert from "node:assert/strict";
import { NATIVE_SPECS, runNative, isNative, WRITE_OFF } from "../../lib/mcp/native.ts";
import { handleRpc } from "../../lib/mcp/rpc.ts";
import { listable, toNative, fromNative } from "../../lib/mcp/names.ts";

const chatInfo = (id, extra = {}) => ({ id, name: "Sales bot", provider: "openai", model: "gpt-x", messages: 3, lastAt: 1700000000000, lastText: "hi", pc: "on", code: true, repo: "a/b", connected: ["google"], team: ["chief"], ...extra });
function deps(log = []) {
  const rec = (n) => async (...a) => { log.push([n, ...a.slice(1)]); return n === "screenshot" ? { mediaType: "image/png", data: "AAAA" } : n === "code" ? { text: "ok code" } : n === "startVideo" ? "v123" : n === "groupMembers" ? [{ id: "chief", name: "Chief", title: "Lead", tool: "think" }, { id: "hunter", name: "Hunter", title: "Leads", tool: "pc" }] : n === "groupMsgs" ? [{ id: "1", at: 1, from: "you", text: "find leads", kind: "say" }] : n === "groupState" ? { pins: ["launch 5 Dec"], memory: { chief: ["likes short"] }, working: { hunter: "scraping" }, running: [] } : n === "chatDetail" ? { ...chatInfo(a[1]), recent: [{ role: "user", content: "yo" }] } : n === "listChats" ? [chatInfo("c1"), chatInfo("c2", { name: "Other", pc: "none" })] : `done ${n}`; };
  return Object.fromEntries(["groupMembers", "groupMsgs", "groupState", "groupPost", "groupSave", "groupWorking", "listChats", "chatDetail", "screenshot", "pcAction", "shell", "shellOutput", "code", "browser", "roster", "startVideo"].map((n) => [n, rec(n)]));
}
const run = (name, args, write = true, log = []) => runNative(name, args, { uid: "u1", write, deps: deps(log) });

test("every native tool name survives the MCP name round trip", () => {
  for (const s of NATIVE_SPECS) { assert.equal(listable(s.name), true, s.name); assert.equal(fromNative(toNative(s.name)), s.name); assert.equal(isNative(s.name), true); }
  assert.equal(runNative("web.search", {}, { uid: "u", write: true, deps: deps() }) instanceof Promise, true);
});

test("venus.chats lists every chat with its id; needs no chat argument", async () => {
  const r = await run("venus.chats", {});
  assert.equal(r.isError, false);
  assert.match(r.text, /c1/); assert.match(r.text, /c2/); assert.match(r.text, /Sales bot/); assert.match(r.text, /computer none/);
});

test("a chat-bound tool without a valid chat tells Claude to pick one", async () => {
  for (const bad of [undefined, "", "mcp", "../x", "a b", "x".repeat(65)]) {
    const r = await run("computer.screenshot", bad === undefined ? {} : { chat: bad });
    assert.equal(r.isError, true, String(bad));
    assert.match(r.text, /venus__chats/);
  }
});

test("venus.chat, screenshot (image result), shell, action", async () => {
  const log = [];
  assert.match((await run("venus.chat", { chat: "c1" }, false, log)).text, /Selected chat/);
  const shot = await run("computer.screenshot", { chat: "c1" }, false, log);
  assert.equal(shot.image.mediaType, "image/png");
  assert.equal((await run("computer.shell", { chat: "c1", command: "ls" }, true, log)).text, "done shell");
  const a = await run("computer.act", { chat: "c1", type: "click", x: 10, y: "20", text: "t", bogus: 1 }, true, log);
  assert.equal(a.isError, false);
  const act = log.find((l) => l[0] === "pcAction");
  assert.deepEqual(act[2], { type: "click", text: "t", x: 10, y: 20 });
  assert.equal((await run("computer.act", { chat: "c1", type: "format_disk" })).isError, true);
});

test("write tools are refused when Actions is OFF; read tools still work", async () => {
  for (const [n, a] of [["computer.shell", { command: "ls" }], ["computer.act", { type: "key", keys: "a" }]]) {
    const r = await run(n, { chat: "c1", ...a }, false);
    assert.equal(r.isError, true, n); assert.equal(r.text, WRITE_OFF);
  }
  assert.equal((await run("team.roster", { chat: "c1" }, false)).isError, false);
});

test("browser.run needs no chat and drops unsafe ops (no secret/login ops)", async () => {
  const log = [];
  await run("browser.run", { url: "https://example.com", ops: [{ op: "click_label", label: "x" }, { op: "secret", id: 1, field: "password" }, "x"] }, false, log);
  // the fake records [name, ...args after uid]: the browser action is called as browser(uid, url, ops)
  const call = log.find((l) => l[0] === "browser");
  assert.equal(call[1], "https://example.com");
  assert.deepEqual(call[2], [{ op: "click_label", label: "x" }]);
  assert.equal((await run("browser.run", {}, false)).isError, true);
});

test("rpc: an image result is sent as image content; other media types are dropped", async () => {
  const mk = (image) => ({ info: { name: "t", version: "1" }, listTools: async () => [], callTool: async () => ({ text: "hi", isError: false, image }) });
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x", arguments: {} } };
  const ok = await handleRpc(call, mk({ mediaType: "image/png", data: "QUJD" }));
  assert.deepEqual(ok.result.content[1], { type: "image", data: "QUJD", mimeType: "image/png" });
  const bad = await handleRpc(call, mk({ mediaType: "image/svg+xml", data: "x" }));
  assert.equal(bad.result.content.length, 1);
});

test("group chat: read shows members, pins, notes, status and messages", async () => {
  const r = await run("group.read", { chat: "c1" }, false);
  assert.equal(r.isError, false);
  for (const t of [/chief: Chief/, /working: scraping/, /launch 5 Dec/, /likes short/, /Owner: find leads/]) assert.match(r.text, t);
});

test("group chat: post as a member strips control lines, saves notes and pins, refuses secrets and strangers", async () => {
  const log = [];
  const ok = await run("group.post", { chat: "c1", member: "Hunter", text: "Found 12 clinics.\nNOTE: owner wants Pune only\nPIN: budget is 5k\nHANDOFF: chief | summarise this", note: "likes csv", kind: "result", to: ["chief", "nobody"] }, true, log);
  assert.equal(ok.isError, false); assert.match(ok.text, /HANDOFF/);
  const post = log.find((l) => l[0] === "groupPost")[2];
  assert.deepEqual(post, { from: "hunter", text: "Found 12 clinics.", kind: "result", to: ["chief"] });
  const save = log.find((l) => l[0] === "groupSave");
  assert.deepEqual(save.slice(2), ["hunter", ["likes csv", "owner wants Pune only"], ["budget is 5k"]]);
  assert.equal((await run("group.post", { chat: "c1", member: "ghost", text: "hi" })).isError, true);
  assert.equal((await run("group.post", { chat: "c1", member: "chief", text: "my key is sk-abcdefghijklmnop1234" })).isError, true);
  assert.equal((await run("group.post", { chat: "c1", member: "chief", text: "" })).isError, true);
  const own = await run("group.post", { chat: "c1", member: "you", text: "@everyone hello" }, true, log);
  assert.equal(own.isError, false);
  assert.equal(log.filter((l) => l[0] === "groupPost").pop()[2].from, "you");
});

test("group chat: working status set and cleared; writes need Actions ON", async () => {
  const log = [];
  await run("group.working", { chat: "c1", member: "hunter", text: "scraping" }, true, log);
  await run("group.working", { chat: "c1", member: "hunter", text: "" }, true, log);
  const w = log.filter((l) => l[0] === "groupWorking");
  assert.deepEqual([w[0][3], w[1][3]], ["scraping", null]);
  assert.equal((await run("group.post", { chat: "c1", member: "chief", text: "hi" }, false)).text, WRITE_OFF);
  assert.equal((await run("group.working", { chat: "c1", member: "chief" }, false)).text, WRITE_OFF);
});
