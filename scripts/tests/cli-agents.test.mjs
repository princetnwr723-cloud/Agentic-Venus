// The local coding agents (the person's own Claude Code / Codex / OpenCode), tested against fake tools. No network, no real login.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const A = require("../../desktop/lib/cli-agents.js");

const root = mkdtempSync(join(tmpdir(), "agents-"));
const bin = join(root, "bin"); mkdirSync(bin);
const work = join(root, "work"); mkdirSync(work);
const log = join(root, "log.json");

// One fake tool script used for both names. It records how it was started, then behaves like the real tool's output.
const fake = (name) => `#!/usr/bin/env node
const fs = require("fs");
const a = process.argv.slice(2);
const name = ${JSON.stringify(name)};
if (a[0] === "--version") { console.log(name === "claude" ? "2.1.0 (Claude Code)" : name === "codex" ? "codex-cli 0.9.0" : "1.19.5"); process.exit(0); }
const statusCmd = name === "claude" ? a[0] === "auth" && a[1] === "status" : name === "codex" ? a[0] === "login" && a[1] === "status" : a[0] === "auth" && a[1] === "list";
if (statusCmd) {
  if (process.env.FAKE_LOGGED_OUT) { console.log(name === "claude" ? '{"loggedIn":false}' : name === "codex" ? "Not logged in" : "0 credentials"); process.exit(name === "opencode" ? 0 : 1); }
  console.log(name === "claude" ? JSON.stringify({ loggedIn: true, email: "me@example.com", authMethod: "oauth" }) : name === "codex" ? "Logged in using ChatGPT (key sk-abcdef123456789)" : "OpenAI  oauth / Anthropic  api (sk-abcdef123456789)");
  process.exit(0);
}
if ((name === "claude" && a[0] === "-p") || (name === "codex" && a[0] === "exec") || (name === "opencode" && a[0] === "run")) {
  let s = ""; process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => {
    fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a, cwd: process.cwd(), stdin: s, hasSecret: "VENUS_SECRET" in process.env, hasElectron: "ELECTRON_RUN_AS_NODE" in process.env, permission: process.env.OPENCODE_PERMISSION || null, configContent: process.env.OPENCODE_CONFIG_CONTENT || null }));
    if (s.includes("SLEEP")) { setTimeout(() => {}, 60000); return; }
    if (s.includes("FAIL")) { console.error("boom: bad things (sk-realkey1234567890)"); process.exit(2); }
    const out = (o) => console.log(JSON.stringify(o));
    if (name === "claude") {
      out({ type: "system", subtype: "init" });
      out({ type: "assistant", message: { content: [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Bash", input: { command: "ls -la" } }] } });
      console.log("not json, ignored");
      out({ type: "result", subtype: "success", is_error: false, result: "ok", duration_ms: 2400 });
    } else if (name === "opencode") {
      out({ type: "step_start", part: { type: "step-start" } });
      out({ type: "tool_use", part: { type: "tool", tool: "bash", state: { input: { command: "ls -la" } } } });
      out({ type: "text", part: { type: "text", text: "Sorted." } });
      out({ type: "step_finish", part: { type: "step-finish", reason: "stop" } });
    } else {
      out({ type: "thread.started" });
      out({ type: "item.started", item: { type: "command_execution", command: "bash -lc ls" } });
      out({ type: "item.completed", item: { type: "agent_message", text: "All good." } });
      out({ type: "turn.completed", usage: {} });
    }
  });
} else process.exit(64);
`;
for (const n of ["claude", "codex", "opencode"]) { const p = join(bin, n); writeFileSync(p, fake(n)); chmodSync(p, 0o755); }
const base = { extraDirs: [bin], env: { ...process.env, PATH: process.env.PATH, FAKE_LOG: log } };
const read = () => JSON.parse(readFileSync(log, "utf8"));
const collect = async (run) => { const ev = []; const r = run(ev); const res = await r.done; return { ev, res }; };

test("finds a tool in the usual folders and skips files that cannot run", () => {
  assert.equal(A.findBinary("claude", { extraDirs: [bin] }), join(bin, "claude"));
  assert.equal(A.findBinary("not-a-real-tool-xyz", { extraDirs: [bin] }), null);
  writeFileSync(join(bin, "plainfile"), "x"); chmodSync(join(bin, "plainfile"), 0o644);
  assert.equal(A.findBinary("plainfile", { extraDirs: [bin], env: { PATH: "" }, home: root }), null);
});

test("status: not installed, signed in (with a hidden key), signed out", async () => {
  const none = await A.status("claude", { extraDirs: [], env: { PATH: "" }, home: join(root, "nohome") });
  assert.equal(none.installed, false);
  const c = await A.status("claude", base);
  assert.deepEqual([c.installed, c.loggedIn, c.version], [true, true, "2.1.0 (Claude Code)"]);
  assert.match(c.detail, /me@example\.com/);
  const x = await A.status("codex", base);
  assert.equal(x.loggedIn, true);
  assert.doesNotMatch(x.detail, /abcdef123456789/, "a key the tool prints is never shown");
  const out = await A.status("claude", { ...base, env: { ...base.env, FAKE_LOGGED_OUT: "1" } });
  assert.deepEqual([out.installed, out.loggedIn], [true, false]);
  await assert.rejects(A.status("nope"), /Unknown/);
});

test("the commands are the safe ones: two modes only, no skip-everything flags", () => {
  const all = ["claude", "codex", "opencode"].flatMap((id) => A.MODES.map((m) => A.buildRun(id, m))).flat().join(" ");
  assert.doesNotMatch(all, /dangerously|bypass|skip-permissions|danger-full-access|full-auto|--auto/);
  assert.match(A.buildRun("claude", "read").join(" "), /--permission-mode plan/);
  assert.match(A.buildRun("claude", "edit").join(" "), /--permission-mode acceptEdits/);
  assert.match(A.buildRun("codex", "read").join(" "), /--sandbox read-only/);
  assert.match(A.buildRun("codex", "edit").join(" "), /--sandbox workspace-write/);
  assert.match(A.buildRun("opencode", "read").join(" "), /run --format json --agent plan/);
  assert.match(A.buildRun("opencode", "edit").join(" "), /run --format json --agent build/);
  assert.throws(() => A.buildRun("claude", "full"), /mode/i);
  assert.throws(() => A.buildRun("other", "read"), /Unknown/);
});

test("a Claude Code run: prompt only via stdin, folder only via cwd, our secrets stay home", async () => {
  const prompt = `explain "this" ; rm -rf / && $(whoami) --dangerously-skip-permissions`;
  const { ev, res } = await collect((events) => A.startRun({ ...base, agent: "claude", cwd: work, prompt, mode: "read", onEvent: (e) => events.push(e), env: { ...base.env, VENUS_SECRET: "s3cret", ELECTRON_RUN_AS_NODE: "1" } }));
  assert.equal(res.ok, true);
  assert.deepEqual(ev.map((e) => e.type), ["text", "tool", "done"]);
  assert.equal(ev[1].text, "Bash: ls -la");
  assert.equal(ev[2].text, "Done in 2s");
  const r = read();
  assert.equal(r.stdin, prompt);
  assert.ok(!r.args.join(" ").includes("rm -rf"), "nothing typed reaches the command line");
  assert.equal(r.cwd, require("fs").realpathSync(work));
  assert.equal(r.hasSecret, false); assert.equal(r.hasElectron, false);
});

test("a Codex run in edit mode", async () => {
  const { ev, res } = await collect((events) => A.startRun({ ...base, agent: "codex", cwd: work, prompt: "fix it", mode: "edit", onEvent: (e) => events.push(e) }));
  assert.equal(res.ok, true);
  assert.deepEqual(ev.map((e) => [e.type, e.text]), [["tool", "$ bash -lc ls"], ["text", "All good."], ["done", "Done"]]);
  const r = read();
  assert.deepEqual(r.args.slice(0, 2), ["exec", "--json"]);
  assert.ok(r.args.includes("workspace-write") && r.args.at(-1) === "-");
  assert.equal(r.stdin, "fix it");
});

test("bad input is refused before anything starts", () => {
  const ok = { ...base, agent: "claude", cwd: work, prompt: "hi", mode: "read" };
  assert.throws(() => A.startRun({ ...ok, prompt: "   " }), /Write what/);
  assert.throws(() => A.startRun({ ...ok, prompt: "x".repeat(20001) }), /too long/);
  assert.throws(() => A.startRun({ ...ok, cwd: join(root, "missing") }), /folder/);
  assert.throws(() => A.startRun({ ...ok, cwd: join(bin, "claude") }), /folder/, "a file is not a folder");
  assert.throws(() => A.startRun({ ...ok, mode: "everything" }), /mode/i);
  assert.throws(() => A.startRun({ ...ok, agent: "bash" }), /Unknown/);
  assert.throws(() => A.startRun({ ...ok, extraDirs: [], env: { PATH: "" }, home: join(root, "nohome") }), /not installed/);
});

test("a failing tool gives a short, key-free error", async () => {
  const { ev, res } = await collect((events) => A.startRun({ ...base, agent: "claude", cwd: work, prompt: "FAIL", onEvent: (e) => events.push(e) }));
  assert.equal(res.ok, false);
  assert.equal(ev.at(-1).type, "error");
  assert.match(ev.at(-1).text, /boom/);
  assert.doesNotMatch(ev.at(-1).text, /realkey/);
});

test("cancel and time limit stop the tool", async () => {
  const events = [];
  const r = A.startRun({ ...base, agent: "codex", cwd: work, prompt: "SLEEP", onEvent: (e) => events.push(e) });
  await new Promise((s) => setTimeout(s, 400));
  const t0 = Date.now(); r.cancel();
  const res = await r.done;
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(res.ok, false);
  assert.deepEqual(events.at(-1), { type: "note", text: "Stopped." });

  const ev2 = [];
  const r2 = A.startRun({ ...base, agent: "claude", cwd: work, prompt: "SLEEP", timeoutMs: 400, onEvent: (e) => ev2.push(e) });
  await r2.done;
  assert.match(ev2.at(-1).text, /too long/);
  assert.equal(ev2.at(-1).type, "error");
});

test("output lines from both tools are read, unknown lines are ignored", () => {
  assert.deepEqual(A.parseClaude({ type: "system" }), []);
  assert.deepEqual(A.parseClaude({ type: "result", is_error: true, result: "Credit balance too low" }), [{ type: "error", text: "Credit balance too low" }]);
  assert.equal(A.parseClaude({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "a.ts" } }] } })[0].text, "Edit: a.ts");
  assert.deepEqual(A.parseCodex({ type: "turn.failed", error: { message: "usage limit" } }), [{ type: "error", text: "usage limit" }]);
  assert.deepEqual(A.parseCodex({ type: "item.completed", item: { type: "reasoning", text: "hmm" } }), []);
  assert.deepEqual(A.parseCodex({ type: "item.completed", item: { type: "file_change", changes: [{ path: "x.js", kind: "update" }] } }), [{ type: "tool", text: "update x.js" }]);
  assert.deepEqual(A.parseCodex(null), []);
});

test("secrets are scrubbed from anything shown", () => {
  assert.equal(A.scrub("key sk-ant-api03-abcdefghij1234 and Bearer abcdefghijklmnop1234"), "key sk-… and Bearer …");
  assert.doesNotMatch(A.scrub("eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc"), /eyJ/);
});

test("on Windows, .cmd launchers are started only with plain options", () => {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const s = A.spawnSpec("C:\\Users\\a b\\npm\\claude.cmd", ["-p", "--max-turns", "25"]);
    assert.match(s.cmd, /cmd/i); assert.equal(s.options.windowsVerbatimArguments, true);
    assert.throws(() => A.spawnSpec("C:\\x\\claude.cmd", ["-p", "a&calc"]), /shell characters/);
    assert.throws(() => A.spawnSpec("C:\\x&y\\claude.cmd", ["-p"]), /shell characters/);
    assert.equal(A.spawnSpec("C:\\x\\claude.exe", ["-p"]).cmd, "C:\\x\\claude.exe");
  } finally { Object.defineProperty(process, "platform", real); }
});

test("OpenCode status: provider named means connected, empty list means not, keys never shown", async () => {
  const o = await A.status("opencode", base);
  assert.deepEqual([o.installed, o.loggedIn, o.version], [true, true, "1.19.5"]);
  assert.match(o.detail, /OpenAI/);
  assert.doesNotMatch(o.detail, /abcdef123456789/);
  const out = await A.status("opencode", { ...base, env: { ...base.env, FAKE_LOGGED_OUT: "1" } });
  assert.deepEqual([out.installed, out.loggedIn], [true, false], "auth list exits 0 even when empty");
  const none = await A.status("opencode", { extraDirs: [], env: { PATH: "" }, home: join(root, "nohome") });
  assert.equal(none.installed, false);
  assert.match(none.install, /opencode\.ai\/install/);
});

test("an OpenCode look-only run: plan agent, deny permissions, prompt only via stdin", async () => {
  const prompt = `explain "this" ; rm -rf / --dangerously-skip-permissions`;
  const { ev, res } = await collect((events) => A.startRun({ ...base, agent: "opencode", cwd: work, prompt, mode: "read", onEvent: (e) => events.push(e), env: { ...base.env, OPENCODE_CONFIG_CONTENT: '{"permission":{"edit":"allow"}}' } }));
  assert.equal(res.ok, true);
  assert.deepEqual(ev.map((e) => [e.type, e.text]), [["tool", "bash: ls -la"], ["text", "Sorted."], ["done", "Done"]]);
  const r = read();
  assert.equal(r.stdin, prompt);
  assert.ok(!r.args.join(" ").includes("rm -rf"), "nothing typed reaches the command line");
  assert.deepEqual(r.args, ["run", "--format", "json", "--agent", "plan"]);
  assert.equal(JSON.parse(r.permission).edit, "deny");
  assert.equal(JSON.parse(r.permission).bash, "deny");
  assert.equal(r.configContent, null, "a stray config override is not passed on");
});

test("an OpenCode edit run uses the build agent and no deny override", async () => {
  const { res } = await collect((events) => A.startRun({ ...base, agent: "opencode", cwd: work, prompt: "fix it", mode: "edit", onEvent: (e) => events.push(e) }));
  assert.equal(res.ok, true);
  const r = read();
  assert.deepEqual(r.args, ["run", "--format", "json", "--agent", "build"]);
  assert.equal(r.permission, null);
});

test("OpenCode output lines are read, unknown lines ignored, sign-in opens a fixed terminal command", () => {
  assert.deepEqual(A.parseOpenCode({ type: "step_start", part: {} }), []);
  assert.deepEqual(A.parseOpenCode({ type: "error", error: { message: "usage limit" } }), [{ type: "error", text: "usage limit" }]);
  assert.equal(A.parseOpenCode({ type: "tool_use", part: { tool: "edit", state: { input: { filePath: "a.ts" } } } })[0].text, "edit: a.ts");
  assert.deepEqual(A.parseOpenCode(null), []);
  const mac = A.terminalSpec("/opt/homebrew/bin/opencode", ["auth", "login"], "darwin");
  assert.equal(mac.cmd, "osascript");
  assert.match(mac.args.join(" "), /opencode auth login/);
  const win = A.terminalSpec("C:\\npm\\opencode.cmd", ["auth", "login"], "win32");
  assert.match(win.cmd, /cmd/i);
  assert.throws(() => A.terminalSpec('/tmp/x"; rm -rf /; echo "/opencode', ["auth", "login"], "darwin"), /shell characters/);
});
