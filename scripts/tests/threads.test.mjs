import test from "node:test";
import assert from "node:assert/strict";
import { MAIN, threadsOf, messagesOf, otherThreadsBrief, threadOf } from "../../lib/threads.ts";

const m = (role, content, at, thread) => ({ role, content, at, ...(thread ? { thread } : {}) });
const chat = {
  messages: [
    m("user", "Find leads in Delhi", 1), m("assistant", "Found 12 leads.", 2),                // old chat: no tag = main
    m("user", "Draft Monday email", 3, "tA"), m("assistant", "Here is the draft.", 4, "tA"),
    m("user", "Research headphones\nplease", 5, "tB"),
    m("assistant", "x", 6, "ghost"),                                                          // tagged, but never saved in `threads`
  ],
  threads: [{ id: "tA", title: "", at: 3 }, { id: "tB", title: "Gear research", at: 5 }],
};

test("old messages (no tag) are the main conversation", () => {
  assert.equal(threadOf(chat.messages[0]), MAIN);
  assert.deepEqual(messagesOf(chat, MAIN).map((x) => x.at), [1, 2]);
});

test("each thread only sees its own messages", () => {
  assert.deepEqual(messagesOf(chat, "tA").map((x) => x.at), [3, 4]);
  assert.deepEqual(messagesOf(chat, "tB").map((x) => x.at), [5]);
});

test("threadsOf: main first, then newest; titles come from the first message unless renamed; unsaved threads still appear", () => {
  const t = threadsOf(chat);
  assert.equal(t[0].id, MAIN);
  assert.equal(t[0].title, "Main");
  const byId = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.equal(byId.tA.title, "Draft Monday email");
  assert.equal(byId.tB.title, "Gear research");
  assert.ok(byId.ghost);
  assert.deepEqual(t.slice(1).map((x) => x.id), ["ghost", "tB", "tA"]);
});

test("a chat with no threads has exactly one: main", () => {
  assert.deepEqual(threadsOf({ messages: [m("user", "hi", 1)] }).map((x) => x.id), [MAIN]);
  assert.deepEqual(threadsOf({ messages: [] }).map((x) => x.id), [MAIN]);
});

test("brief for the model lists the OTHER threads with their last reply, never the open one", () => {
  const b = otherThreadsBrief(chat, "tA");
  assert.match(b, /Found 12 leads/);
  assert.doesNotMatch(b, /Here is the draft/);
  assert.equal(otherThreadsBrief({ messages: [m("user", "hi", 1)] }, MAIN), "");
});

test("a reply with no tag (written by the server) stays in the conversation you asked in", () => {
  const c = {
    messages: [
      m("user", "old question", 1), m("assistant", "old answer", 2),
      m("user", "Run the computer task", 3, "tB"),
      m("assistant", "Done: the task finished.", 4),            // server wrote it without a tag
      m("user", "back in main", 5), m("assistant", "main answer", 6),
    ],
    threads: [{ id: "tB", title: "", at: 3 }],
  };
  assert.deepEqual(messagesOf(c, "tB").map((x) => x.at), [3, 4]);
  assert.deepEqual(messagesOf(c, MAIN).map((x) => x.at), [1, 2, 5, 6]);
});
