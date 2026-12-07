// @mentions of agents: a package name like @types/node in a prompt must not be taken for an agent, and a chat without a name must not crash.
import test from "node:test";
import assert from "node:assert/strict";
import { mentionNames, normName } from "../../lib/mentions.ts";

test("agent mentions are found, packages / emails / paths are not mentions", () => {
  assert.deepEqual(mentionNames("ask @UI_Agent and @Dev-2, please"), ["UI_Agent", "Dev-2"]);
  assert.deepEqual(mentionNames("@Sales check this"), ["Sales"]);
  assert.deepEqual(mentionNames("@डेव मदद करो"), ["डेव"]);
  assert.deepEqual(mentionNames("dependencies: next@14, @types/node, @types/react and @babel/core"), []);
  assert.deepEqual(mentionNames("mail me@site.com or see /home/@scope/x"), []);
  assert.deepEqual(mentionNames("use @types/node then ask @Agent"), ["Agent"]);
  assert.deepEqual(mentionNames(undefined), []);
});

test("normName never throws on a chat without a name", () => {
  assert.equal(normName("UI Agent_2"), "uiagent2");
  assert.equal(normName(undefined), "");
  assert.equal(normName(null), "");
  assert.equal(normName("डेव"), "डेव");
});
