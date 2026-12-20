import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const toolbelt = read("lib/pc-toolbelt.ts");
const core = read("lib/sandbox-core.ts");
const setup = read("app/api/computer-setup/route.ts");
const agent = read("lib/pc-agent.ts");
const warm = read("app/api/e2b/warm/route.ts");
const create = read("app/api/e2b/create/route.ts");

test("fast core runs before the toolbelt, downloads in parallel, marks browser-ready", () => {
  assert.ok(toolbelt.indexOf("[0/5] browser fast core") < toolbelt.indexOf("[1/5] system packages"));
  assert.match(toolbelt, /NODE_DL=\$!/);
  assert.match(toolbelt, /CHROME_DL=\$!/);
  assert.match(toolbelt, /touch \/home\/user\/\.browser-ready/);
  assert.match(toolbelt, /BROWSER READY/);
});
test("light status starts the task on Node+Chrome, not the full toolbelt", () => {
  assert.match(core, /export async function browserReady/);
  assert.match(setup, /await browserReady\(sb\)/);
  assert.match(setup, /phase: setupPhase\(st\.log\)/);
});
test("setup starts at creation and on dashboard warm, not at first task", () => {
  assert.match(create, /startCodeSetup\(sb\)/);
  assert.match(warm, /startCodeSetup\(sb\)/);
});
test("client polls fast and shows the honest English phase", () => {
  assert.match(agent, /await sleep\(600\)/);
  assert.match(agent, /Preparing your browser \(first time only\)/);
});
