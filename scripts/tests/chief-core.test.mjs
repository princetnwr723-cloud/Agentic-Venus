import test from "node:test";
import assert from "node:assert/strict";
import { canHandOver, handOverNote, handOverTask, pickBackup } from "../../lib/chief-core.ts";

const M = (id, tool, cat = "x") => ({ id, name: id[0].toUpperCase() + id.slice(1), title: "t", cat, tool, color: "teal", skill: "s" });
const chief = M("chief", "think", "Leadership");
const hunter = M("hunter", "pc", "Sales"), intel = M("intel", "pc", "Sales"), sage = M("sage", "research", "Research"), quill = M("quill", "think", "Content");

test("the backup is the same kind of worker first (and the same department), never the one that failed", () => {
  assert.equal(pickBackup(hunter, [chief, hunter, intel, sage]).id, "intel");
  assert.equal(pickBackup(hunter, [chief, hunter, sage, quill]).id, "sage");   // no other browser worker: a researcher stands in
  assert.equal(pickBackup(quill, [chief, quill]).id, "chief");                  // nobody else: the Chief itself
  assert.equal(pickBackup(hunter, [hunter]), null);
});

test("a step is handed over once, and never after a stop by the owner or a 24 hour timeout", () => {
  assert.equal(canHandOver({ member: "hunter", task: "t", status: "failed" }, {}), true);
  assert.equal(canHandOver({ member: "hunter", task: "t", status: "failed", attempts: 2 }, {}), false);
  assert.equal(canHandOver({ member: "hunter", task: "t", status: "failed" }, { stopped: true }), false);
  assert.equal(canHandOver({ member: "hunter", task: "t", status: "failed" }, { tooOld: true }), false);
});

test("the hand-over text keeps the task, says what failed and is bounded", () => {
  const t = handOverTask("Find 10 leads in Hisar", "Hunter", "Sage", "The site blocked the browser\n\n".repeat(50));
  assert.match(t, /^Find 10 leads in Hisar/); assert.match(t, /HAND-OVER: Hunter could not finish/); assert.match(t, /You are Sage/);
  assert.ok(t.length <= 1800);
  assert.match(handOverNote("Hunter", "Sage", 2), /Step 2: Hunter got stuck/);
});
