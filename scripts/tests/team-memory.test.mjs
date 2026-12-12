// Team memory v2: what is stored, what is recalled for a task, what is forgotten, and that secrets never get in.
import test from "node:test";
import assert from "node:assert/strict";
import { addMems, classify, episodeLine, forgetMems, makeMem, memBlock, memId, ownerForget, ownerRemember, parseMemLine, recall, touch, MAX_MEMS } from "../../lib/team-memory-core.ts";
import { parseReply } from "../../lib/group-core.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 12);
const mk = (text, o = {}) => makeMem(text, { now: NOW, ...o });

test("owner says remember / forget in English and Hinglish", () => {
  assert.equal(ownerRemember("remember that our brand tone is warm and short"), "our brand tone is warm and short");
  assert.equal(ownerRemember("yaad rakho ki mera business dental software hai"), "mera business dental software hai");
  assert.equal(ownerRemember("@chief remember: pricing page is /pricing"), "pricing page is /pricing");
  assert.equal(ownerRemember("please remember my password is hunter2hunter2"), null, "secrets are never saved");
  assert.equal(ownerRemember("what do you remember about me"), null);
  assert.equal(ownerForget("forget that old pricing"), "old pricing");
  assert.equal(ownerForget("bhool jao purana tone"), "purana tone");
});

test("secrets and noise never become memories", () => {
  assert.equal(mk("api key is sk-abcdefghijklmnopqrstuvwxyz0123456789"), null);
  assert.equal(mk("ok"), null);
  assert.ok(mk("the owner sells dental software to clinics"));
});

test("kinds are guessed and ids are stable", () => {
  assert.equal(classify("owner prefers short replies"), "preference");
  assert.equal(classify("we decided to launch on Monday"), "decision");
  assert.equal(classify("reach Sam at sam@acme.com"), "contact");
  assert.equal(memId("Same Sentence!"), memId("same sentence"));
});

test("near-duplicates merge and gain weight instead of piling up", () => {
  let l = addMems([], [mk("the owner sells dental software to small clinics")], NOW);
  l = addMems(l, [mk("owner sells dental software to small clinics in India")], NOW + 1);
  assert.equal(l.length, 1);
  assert.ok(l[0].weight >= 3);
  assert.ok(l[0].text.includes("India"), "the longer wording wins");
});

test("the list is capped and pinned items survive", () => {
  let l = [mk("pinned fact that must stay forever", { pinned: true, weight: 5 })];
  for (let i = 0; i < MAX_MEMS + 30; i++) l = addMems(l, [mk(`filler number ${i} about topic ${i * 7919} zzz${i}`, { weight: 1 })], NOW + i);
  assert.equal(l.length, MAX_MEMS);
  assert.ok(l.some((m) => m.pinned));
});

test("recall puts the memory that fits the task first, within the budget", () => {
  const l = addMems([], [
    mk("owner prefers short replies without emojis", { kind: "preference", weight: 4, src: "owner" }),
    mk("competitor Northstar sells an entry plan for 79 dollars", { kind: "fact" }),
    mk("the clinic newsletter goes out every Friday", { kind: "fact" }),
    mk("Radar: checked competitor pricing -> Northstar entry plan 79", { kind: "episode", who: "radar" }),
    mk("Sam from Acme prefers WhatsApp", { kind: "contact" }),
  ], NOW);
  const r = recall(l, "check Northstar competitor pricing again", "radar", { now: NOW });
  assert.ok(r.picked.some((m) => m.text.includes("Northstar")), "relevant fact recalled");
  assert.ok(r.picked.some((m) => m.kind === "episode"), "past work recalled");
  assert.ok(r.picked.some((m) => m.kind === "preference"), "strong preferences are always on");
  assert.ok(!r.picked.some((m) => m.text.includes("newsletter")), "unrelated memory is left out");
  assert.match(r.block, /WHAT THE TEAM KNOWS/);
  assert.match(r.block, /PAST WORK/);
  const tiny = recall(l, "Northstar competitor pricing", "radar", { now: NOW, budget: 90 });
  assert.ok(tiny.block.length < 400);
});

test("private memories of one member stay private; episodes are shared", () => {
  const l = [mk("Hunter private note about lead source apollo", { who: "hunter" }), mk("Hunter: found leads from apollo -> 40 clinics", { kind: "episode", who: "hunter" })];
  const r = recall(l, "apollo leads", "quill", { now: NOW });
  assert.ok(!r.picked.some((m) => m.kind === "fact"));
  assert.ok(r.picked.some((m) => m.kind === "episode"));
});

test("old episodes fade, preferences do not", () => {
  const old = mk("Radar: checked pricing -> nothing", { kind: "episode", now: NOW - 90 * DAY });
  const pref = mk("owner prefers formal tone in emails", { kind: "preference", now: NOW - 90 * DAY, weight: 4 });
  const r = recall([old, pref], "pricing", "radar", { now: NOW });
  assert.ok(r.picked.some((m) => m.id === pref.id));
});

test("forget removes matches, never pinned items", () => {
  const l = [mk("old pricing is 79 dollars"), mk("tone is warm"), mk("old pricing page lives at /pricing", { pinned: true })];
  const r = forgetMems(l, "old pricing");
  assert.equal(r.removed.length, 1);
  assert.ok(r.list.some((m) => m.pinned));
});

test("touch counts use", () => {
  const m = mk("owner likes short answers always");
  assert.equal(touch([m], [m.id], NOW + 5)[0].uses, 1);
});

test("MEM lines are read from replies and stripped from the text", () => {
  assert.deepEqual(parseMemLine("MEM: preference | owner wants short replies"), { kind: "preference", text: "owner wants short replies" });
  assert.equal(parseMemLine("MEM: password is abcd1234abcd1234key"), null);
  const p = parseReply("Done, 3 leads.\nMEM: fact | the owner sells dental software\nNOTE: likes tables", [{ id: "hunter", name: "Hunter" }], "hunter");
  assert.equal(p.text, "Done, 3 leads.");
  assert.equal(p.mems.length, 1);
  assert.equal(p.mems[0].kind, "fact");
  assert.equal(p.notes.length, 1);
});

test("episodes are one line; untrusted runs keep only the fact that they ran", () => {
  assert.match(episodeLine("Radar", "check pricing", "Northstar cut the entry plan to $59"), /^Radar: check pricing -> Northstar/);
  assert.equal(episodeLine("Radar", "check pricing", null), "Radar did: check pricing");
  assert.match(episodeLine("Radar", "check pricing", null, false), /did not finish/);
  assert.ok(memBlock([]) === "");
});
