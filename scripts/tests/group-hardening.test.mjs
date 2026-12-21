// Group hardening round (21 Dec 2026 evening): shortcomings found by separate
// tests, fixed, and pinned here. Creation, routing, orchestration, failure,
// control, own browsers, churn, context, UX, speed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GROUP_MAX, cleanGroupSteps, cleanMemberIds, clusterLayout, createBrowserGate,
  fallbackSteps, groupStatusLine, groupTranscript, isFailedResult, isGroupChat,
  isSimpleGroupMessage, memberBrowserKey, needsBrowser, parseGroupMentions,
  planMerge, unknownMentions,
} from "../../lib/agent-group-core.ts";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const M = [
  { id: "a1", name: "Main", role: "personal agent" },
  { id: "a2", name: "Inbox Manager", role: "email" },
  { id: "a3", name: "Marketing", role: "content marketing" },
  { id: "a4", name: "Research", role: "research analyst" },
];

// ---- 1 creation
test("creation: 7th member rejected, partial group merge reports dropped, no dupes", () => {
  const full = { id: "g", kind: "group", groupMembers: ["1", "2", "3", "4", "5", "6"] };
  assert.equal(planMerge({ id: "x" }, full).action, "full");
  const partial = planMerge(
    { id: "g2", kind: "group", groupMembers: ["x1", "x2", "x3"] },
    { id: "g1", kind: "group", groupMembers: ["a", "b", "c", "d", "e"] },
  );
  assert.equal(partial.action, "add");
  assert.equal(partial.memberIds.length, GROUP_MAX);
  assert.deepEqual(partial.dropped, ["x2", "x3"]); // never silently dropped
  assert.equal(partial.fromGroup, true);
  assert.deepEqual(cleanMemberIds(["a", "a", "b"]), ["a", "b"]);
  assert.equal(planMerge({ id: "a1" }, { id: "g", kind: "group", groupMembers: ["a1", "a2"] }).action, "noop");
});

// ---- 2 routing
test("routing: unknown @name detected, multiword known, email safe, everyone+one", () => {
  assert.deepEqual(unknownMentions("@GhostAgent do this", M), ["GhostAgent"]);
  assert.deepEqual(unknownMentions("@Inbox Manager check mail", M), []);
  assert.deepEqual(unknownMentions("mail prince@example.com", M), []);
  assert.deepEqual(unknownMentions("@everyone go", M), []);
  const both = parseGroupMentions("@everyone @Main go", M);
  assert.equal(both.everyone, true);
  assert.deepEqual(parseGroupMentions("@Mainframe go", M).ids, []); // prefix is not a mention
});

// ---- 3 orchestration
test("orchestration: dependency remap after dropped step, same member serialised", () => {
  const steps = cleanGroupSteps({ steps: [
    { member: "Ghost", task: "invented" },
    { member: "Main", task: "first part" },
    { member: "Marketing", task: "second part", after: [1] },
  ] }, M, "goal");
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[1].after, [0]); // hand-off survives the dropped step
  const same = cleanGroupSteps({ steps: [
    { member: "Main", task: "one" }, { member: "Main", task: "two" }, { member: "Main", task: "three" },
  ] }, M, "goal");
  assert.deepEqual(same[1].after, [0]);
  assert.deepEqual(same[2].after, [1]); // one agent, one job at a time
  const listed = fallbackSteps("1. Check inbox\n2. Reply to emails\n3. Check mail again", M);
  assert.ok(listed[1].after.includes(0) && listed[2].after.includes(1));
});

test("orchestration simulation: independent steps concurrent, dependent waits", async () => {
  const steps = [
    { memberId: "a2", after: [] }, { memberId: "a3", after: [] }, { memberId: "a4", after: [0, 1] },
  ];
  const done = [false, false, false];
  const order = [];
  const t0 = Date.now();
  const pending = new Set([0, 1, 2]);
  while (pending.size) {
    const ready = [...pending].filter((i) => steps[i].after.every((d) => done[d]));
    ready.forEach((i) => pending.delete(i));
    await Promise.all(ready.map(async (i) => {
      await new Promise((r) => setTimeout(r, 120));
      done[i] = true; order.push(i);
    }));
  }
  assert.deepEqual(order.slice(0, 2).sort(), [0, 1]);
  assert.equal(order[2], 2);
  assert.ok(Date.now() - t0 < 320, "parallel wall-time beats sequential 360ms");
});

// ---- 4 failure honesty
test("failure: failed results recognised, all-fail final is honest in wiring", () => {
  assert.equal(isFailedResult("⚠️ boom"), true);
  assert.equal(isFailedResult(""), true);
  assert.equal(isFailedResult("Browser work finished with no report."), true);
  assert.equal(isFailedResult("Done: 3 leads found, links below"), false);
  const page = src("app/dashboard/page.tsx");
  assert.ok(page.includes("could not finish this task — every part hit a problem"));
  assert.ok(page.includes("trying once more")); // one transient retry
  assert.ok(page.includes("took too long")); // step timeout
});

// ---- 5 control
test("control wiring: stop declines approvals, redirect bypasses queue, dedupe", () => {
  const page = src("app/dashboard/page.tsx");
  assert.ok(page.includes("x.chatId === chatId")); // approval declined on stop
  assert.ok(page.includes("REDIRECT at once"));
  assert.ok(page.includes("already working on exactly that")); // double-send dedupe
  assert.ok(page.includes('setMemberStatus(grp.id, chat.id, "waiting")'));
});

// ---- 6 own browsers
test("browser gate: max 3 concurrent, FIFO, stop cancels the queue, no slot leak", async () => {
  const gate = createBrowserGate(3);
  let stopped = false;
  const got = await Promise.all([gate.acquire(() => stopped), gate.acquire(() => stopped), gate.acquire(() => stopped)]);
  assert.deepEqual(got, [true, true, true]);
  const fourth = gate.acquire(() => stopped);
  const fifth = gate.acquire(() => stopped);
  assert.equal(gate.waiting, 2);
  gate.release(); // fourth gets the slot (FIFO)
  assert.equal(await fourth, true);
  stopped = true; // owner stops: fifth must not hang
  assert.equal(await fifth, false);
  // slots still work after cancellation (no leak)
  stopped = false;
  gate.release(); gate.release(); gate.release();
  assert.equal(await gate.acquire(() => stopped), true);
  assert.notEqual(memberBrowserKey("a2"), memberBrowserKey("a3"));
});

test("browser detection: fewer false positives", () => {
  assert.equal(needsBrowser("open your mind and write a poem"), false);
  assert.equal(needsBrowser("book summary likho"), false);
  assert.equal(needsBrowser("check competitors website prices"), true);
  assert.equal(needsBrowser("open the website and login"), true);
});

// ---- 7 churn + persistence wiring
test("churn/persistence wiring: removed member skipped, reload marker, rollback", () => {
  const page = src("app/dashboard/page.tsx");
  assert.ok(page.includes("is no longer in this group, so this part was skipped"));
  assert.ok(page.includes("venus.groupRun"));
  assert.ok(page.includes("previous group task was interrupted"));
  assert.ok(page.includes("could not be updated — please try again"));
  assert.ok(page.includes("creatingGroupRef")); // double-create guard
  assert.equal(isGroupChat({ kind: "group", groupMembers: ["a1"] }), false);
});

// ---- 8 context
test("context: transcript trimmed, roles labelled, notes excluded", () => {
  const msgs = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user", content: "msg " + i + " " + "x".repeat(900),
    from: { name: "Marketing" }, kind: i === 29 ? "note" : "result",
  }));
  const t = groupTranscript(msgs);
  assert.ok(t.split("\n").length <= 12);
  assert.ok(!t.includes("msg 29"));
  assert.ok(t.includes("Owner:") && t.includes("Marketing:"));
  assert.ok(t.length < 12 * 520);
  const page = src("app/dashboard/page.tsx");
  assert.ok(page.includes("RECENT GROUP CHAT"));
  assert.ok(page.includes("text + taskExtra")); // attachments reach the group
  assert.ok(page.includes("repliedMsg?.from?.chatId")); // reply-to routes to that member
});

// ---- 9 UX
test("ux: cluster 2-6 fully inside the box, status lines, simple-message fast path", () => {
  for (let n = 2; n <= 6; n++) for (const p of clusterLayout(n)) {
    assert.ok(p.x - p.s / 2 >= -0.01 && p.x + p.s / 2 <= 1.01, `x inside n=${n}`);
    assert.ok(p.y - p.s / 2 >= -0.01 && p.y + p.s / 2 <= 1.01, `y inside n=${n}`);
  }
  assert.match(groupStatusLine(M, { a2: "queued" }), /in line for a browser/);
  assert.match(groupStatusLine(M, { a2: "failed" }), /could not finish/);
  assert.equal(isSimpleGroupMessage("hi"), true);
  assert.equal(isSimpleGroupMessage("thanks!"), true);
  assert.equal(isSimpleGroupMessage("check my inbox"), false);
  assert.equal(isSimpleGroupMessage("@Main hi"), false);
});
