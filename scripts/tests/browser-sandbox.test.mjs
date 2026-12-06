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

test("the new-tab page ships inside the bundle and matches the template copy", async () => {
  const { NEWTAB_HTML } = await import("../../lib/browser-newtab-html.ts");
  assert.equal(NEWTAB_HTML, read("e2b-template/newtab/index.html"));
  const { NEWTAB_AVATAR_CSS } = await import("../../lib/browser-newtab-html.ts");
  assert.equal(NEWTAB_AVATAR_CSS, read("e2b-template/newtab/avatar.css"));
  // the policy in the template file and in the server code carry the same keys
  const policy = JSON.parse(read("e2b-template/chrome-policy.json"));
  const code = read("lib/browser-newtab.ts");
  for (const k of Object.keys(policy)) assert.ok(code.includes(k + ":"), "policy key missing in lib/browser-newtab.ts: " + k);
  // the page script itself is valid JavaScript
  const js = /<script>([\s\S]*?)<\/script>\s*<\/body>/.exec(NEWTAB_HTML)[1];
  fs.writeFileSync("/tmp/_ntp.js", js);
  assert.equal(spawnSync("node", ["--check", "/tmp/_ntp.js"]).status, 0);
});

test("a task starts at once: no silent waits, no filler steps", () => {
  const dash = read("app/dashboard/page.tsx");
  assert.doesNotMatch(dash, /pushStep\(chatId, "🌐 Opening the browser/);
  const agent = read("lib/pc-agent.ts");
  assert.match(agent, /LIST_TASK/); // the contract model call only for counted-list tasks
  assert.match(agent, /before\?: Promise<unknown>/); // browser setup runs at the same time as the contract step
  const runner = read("lib/pc-runner-script.ts");
  assert.match(runner, /job\.proof \? \["xdotool", "scrot", "ffmpeg"\] : \["xdotool", "scrot"\]/); // ffmpeg only for recordings
  assert.match(runner, /Promise\.all\(\[api\("\/api\/identity"/);
});
