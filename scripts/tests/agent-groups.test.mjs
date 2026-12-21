// Prince, 21 Dec 2026: team system removed, GROUP system instead.
// Agent alone by default; drag buddy onto buddy = group; members keep own
// memory/tools/browser; @member / @everyone routing; max 6; never silent.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GROUP_MAX, autoGroupName, cleanGroupSteps, cleanMemberIds, clusterLayout,
  fallbackSteps, groupStatusLine, isGroupChat, memberBrowserKey, needsBrowser,
  parseGroupMentions, planMerge,
} from "../../lib/agent-group-core.ts";

const src = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const members = [
  { id: "a1", name: "Main", role: "personal agent" },
  { id: "a2", name: "Inbox Manager", role: "email" },
  { id: "a3", name: "Marketing", role: "content marketing" },
];

test("no-team-default: a normal chat is a single agent, never in a group", () => {
  assert.equal(isGroupChat({}), false);
  assert.equal(isGroupChat({ kind: "agent" }), false);
  assert.equal(isGroupChat({ main: true, agentName: "Main" }), false);
  assert.equal(isGroupChat({ kind: "group", groupMembers: ["a1"] }), false); // needs 2+
  assert.equal(isGroupChat({ kind: "group", groupMembers: ["a1", "a2"] }), true);
});

test("create: drag agent onto agent makes a group of the two", () => {
  assert.deepEqual(planMerge({ id: "a2" }, { id: "a1" }), { action: "create", memberIds: ["a1", "a2"] });
  assert.deepEqual(planMerge({ id: "a1" }, { id: "a1" }), { action: "noop", reason: "same" });
});

test("merge/add: drag agent onto group adds it, max 6, no duplicates", () => {
  const group = { id: "g1", kind: "group", groupMembers: ["a1", "a2"] };
  assert.deepEqual(planMerge({ id: "a3" }, group), { action: "add", groupId: "g1", memberIds: ["a1", "a2", "a3"], dropped: [], fromGroup: false });
  assert.deepEqual(planMerge(group, { id: "a3" }), { action: "add", groupId: "g1", memberIds: ["a1", "a2", "a3"], dropped: [], fromGroup: false });
  assert.equal(planMerge({ id: "a2" }, group).action, "noop"); // already member
  const full = { id: "g2", kind: "group", groupMembers: ["1", "2", "3", "4", "5", "6"] };
  assert.equal(planMerge({ id: "a9" }, full).action, "full");
  assert.equal(cleanMemberIds(["a", "a", "b", "", "c", "d", "e", "f", "g", "h"]).length, GROUP_MAX);
});

test("remove: dropping a member keeps the group valid at 2+, agents untouched", () => {
  const after = cleanMemberIds(["a1", "a2", "a3"].filter((id) => id !== "a3"));
  assert.deepEqual(after, ["a1", "a2"]);
  assert.equal(isGroupChat({ kind: "group", groupMembers: after }), true);
});

test("auto name + cluster layout: every buddy face visible for 2-6", () => {
  assert.equal(autoGroupName(["Main", "Marketing"]), "Main + Marketing");
  assert.equal(autoGroupName(["Main", "Marketing", "Inbox Manager"]), "Main, Marketing +1");
  for (let n = 2; n <= 6; n++) {
    const layout = clusterLayout(n);
    assert.equal(layout.length, n);
    for (const p of layout) { assert.ok(p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1 && p.s >= 0.4); }
  }
  // 3 = one top, two bottom (Grok Offsite-crew style)
  const three = clusterLayout(3);
  assert.ok(three[0].y < three[1].y && three[1].x < three[2].x);
});

test("@routing: @member, multiword names, @everyone, email is not a mention", () => {
  assert.deepEqual(parseGroupMentions("@Inbox Manager ye mail dekho", members), { ids: ["a2"], everyone: false });
  assert.deepEqual(parseGroupMentions("@Main aur @Marketing dono karo", members).ids.sort(), ["a1", "a3"]);
  assert.equal(parseGroupMentions("@everyone launch plan banao", members).everyone, true);
  assert.deepEqual(parseGroupMentions("prince@example.com ko bhejo", members), { ids: [], everyone: false });
  assert.deepEqual(parseGroupMentions("bas kaam bata raha hu", members), { ids: [], everyone: false });
});

test("own-browser session keys: every member gets a different key", () => {
  const keys = members.map((m) => memberBrowserKey(m.id));
  assert.equal(new Set(keys).size, members.length);
  assert.equal(memberBrowserKey("a1"), "agent:a1");
});

test("planner steps are validated against real members, caps enforced", () => {
  const steps = cleanGroupSteps({ steps: [
    { member: "Marketing", task: "Post draft karo", after: [], browser: false },
    { member: "Ghost Agent", task: "invented member", after: [] },
    { member: "Inbox Manager", task: "Gmail par leads ki website check karo", after: [0] },
    { member: "Main", task: "", after: [] },
  ] }, members, "goal");
  assert.equal(steps.length, 2);
  assert.equal(steps[0].memberId, "a3");
  assert.deepEqual(steps[1].after, [0]);
  assert.equal(steps[1].browser, true); // website work -> own browser
  // garbage planner -> single best-fit owner, never silence
  const fb = cleanGroupSteps("nonsense", members, "inbox check karo");
  assert.equal(fb.length, 1);
  assert.equal(fb[0].memberId, "a2");
});

test("fallback split: listed steps parallel, phir-sequence serial, one job one owner", () => {
  const listed = fallbackSteps("1. Inbox check karo\n2. Marketing post banao", members);
  assert.equal(listed.length, 2);
  assert.deepEqual(listed[1].after, []);
  const serial = fallbackSteps("Pehle leads ki website research karo phir unko email draft karo", members);
  assert.equal(serial.length, 2);
  assert.deepEqual(serial[1].after, [0]);
  const single = fallbackSteps("aaj ka plan batao", members);
  assert.equal(single.length, 1);
});

test("browser detection + status line", () => {
  assert.equal(needsBrowser("competitors ki website par prices check karo"), true);
  assert.equal(needsBrowser("ek chhota sa paragraph likho"), false);
  assert.match(groupStatusLine(members, { a3: "working" }), /Marketing working/);
  assert.match(groupStatusLine(members, {}), /3 agents/);
});

test("dashboard wiring: team surfaces gone, group system in", () => {
  const page = src("app/dashboard/page.tsx");
  assert.ok(!page.includes("TeamPanel"), "TeamPanel removed");
  assert.ok(!page.includes("runTeamGoal"), "old team engine not called");
  assert.ok(!page.includes("mainChatContext"), "Main has no all-bots context");
  assert.ok(!page.includes("coopPrompt"), "cooperation prompt removed");
  assert.ok(page.includes("runGroup"), "group brain wired");
  assert.ok(page.includes("handleMergeChats"), "drag merge wired");
  assert.ok(page.includes("runPcTask(member,"), "member browser work runs on member's own chat/browser");
  const header = src("components/dashboard/ChatHeader.tsx");
  assert.ok(!header.includes('"Team"'), "Team button removed from header");
  assert.ok(header.includes("GroupCluster"), "group cluster in header");
  const sidebar = src("components/dashboard/Sidebar.tsx");
  assert.ok(sidebar.includes("data-drop-id"), "drag targets in list");
  assert.ok(sidebar.includes("New group"), "New Group picker present");
  const thread = src("components/dashboard/ChatThread.tsx");
  assert.ok(!thread.includes("TeamEvents"), "team events removed from thread");
  assert.ok(thread.includes("grp-speaker"), "group speaker buddy+name rendered");
});
