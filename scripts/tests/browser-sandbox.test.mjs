// Guards for the browser-only sandbox: no desktop, no recording, big screen, stuck guard, one Chrome.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { PC_RUNNER_SOURCE } from "../../lib/pc-runner-script.ts";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("the runner is valid JavaScript and scales the screen picture", () => {
  fs.writeFileSync("/tmp/_runner_check.mjs", PC_RUNNER_SOURCE);
  const r = spawnSync("node", ["--check", "/tmp/_runner_check.mjs"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(PC_RUNNER_SOURCE, /SCALE/);
  assert.match(PC_RUNNER_SOURCE, /sameN/); // stuck guard
});

test("no screen recording unless asked for, and no live card in the chat", () => {
  assert.match(read("lib/pc-agent.ts"), /proof: false/);
  assert.match(read("lib/pc-runner-server.ts"), /proof === true/);
  assert.doesNotMatch(read("components/dashboard/ChatThread.tsx"), /<LiveComputerCard/);
});

test("Chrome is always brought back and the desktop is never shown", () => {
  for (const f of ["lib/e2b-server.ts", "e2b-template/session.sh"]) {
    assert.match(read(f), /chrome-restart\.lock/, f);
    assert.match(read(f), /remote-debugging-port=9222/, f);
  }
  assert.match(read("lib/e2b-server.ts"), /pkill -x xfdesktop/);
  assert.match(read("lib/e2b-server.ts"), /resolution: \[1920, 1080\]/);
});

test("the agent sees browser tools, not a computer", () => {
  assert.match(read("lib/tools/mission.ts"), /name: "browser\.run"/);
  assert.doesNotMatch(read("lib/tools/mission.ts"), /name: "pc\.run"/);
  assert.doesNotMatch(PC_RUNNER_SOURCE, /xfce4-terminal|"thunar"/);
});

test("saved logins are sealed before they leave the sandbox", () => {
  const s = read("lib/browser-profile.ts");
  assert.match(s, /seal\(b64/);
  assert.match(s, /--password-store=basic|Cookies/);
});
