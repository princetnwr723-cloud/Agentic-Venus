"use strict";
// Runs the person's OWN, unmodified, locally installed coding agents (Claude Code and Codex) on this PC.
//
// How the plans are used: the person signs in inside the official tool itself (`claude auth login`, `codex login`), exactly as in a
// terminal. The tool keeps its own login. AgenticVenus never sees, copies, stores or forwards that login, and it never changes
// the tool. That is the use both companies allow ("an end user signing in to the unmodified binary with their own plan").
// Usage is counted against the person's own plan or key, never against AgenticVenus.
//
// Safety rules (do not loosen without thinking):
//  * Nothing here is reachable from a website. Only the app's own local window calls it (see main.js).
//  * Only two modes: "read" (analyze, no changes) and "edit" (may change files inside the chosen folder). No "full access" /
//    "skip all permission prompts" mode exists.
//  * The prompt goes in through stdin and the folder through the process working directory, never through the command line,
//    so nothing the person types can become a command-line option or a shell command.
//  * Our own secrets (VENUS_*) and Electron variables are not passed on to the tool.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const AGENTS = {
  claude: { id: "claude", label: "Claude Code", bin: "claude", help: "https://code.claude.com/docs", loginArgs: ["auth", "login"], logoutArgs: ["auth", "logout"], statusArgs: ["auth", "status"] },
  codex: { id: "codex", label: "Codex", bin: "codex", help: "https://developers.openai.com/codex", loginArgs: ["login"], logoutArgs: ["logout"], statusArgs: ["login", "status"] },
};
const MODES = ["read", "edit"];
const MAX_PROMPT = 20_000;
const MAX_EMITTED = 400_000; // characters shown per run, then the run is stopped
const RUN_TIMEOUT_MS = 20 * 60_000;
const LOGIN_TIMEOUT_MS = 5 * 60_000;

// ---------------------------------------------------------------- finding the tool
// A desktop app does not inherit the shell PATH on macOS/Linux, so the usual install folders are searched too.
function searchDirs({ env = process.env, platform = process.platform, home = os.homedir(), extraDirs = [] } = {}) {
  const sep = platform === "win32" ? ";" : ":";
  const fromPath = String(env.PATH || env.Path || "").split(sep).filter(Boolean);
  const common = platform === "win32"
    ? [env.APPDATA && path.join(env.APPDATA, "npm"), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", "claude"), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"), path.join(home, ".local", "bin"), path.join(home, ".claude", "local")]
    : [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), path.join(home, ".npm-global", "bin"), path.join(home, ".cargo", "bin"), path.join(home, ".bun", "bin"), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin"];
  return [...extraDirs, ...fromPath, ...common.filter(Boolean)];
}

function findBinary(name, opts = {}) {
  const platform = opts.platform || process.platform;
  const exts = platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of searchDirs(opts)) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        if (!fs.statSync(p).isFile()) continue;
        if (platform !== "win32") fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch { /* not here */ }
    }
  }
  return null;
}

// ---------------------------------------------------------------- starting it safely
const isShim = (file) => process.platform === "win32" && /\.(cmd|bat)$/i.test(file);
const BAD_FOR_SHIM = /["%&|<>^\r\n]/;

/** Windows cannot start .cmd/.bat files directly. The arguments we pass are fixed words, and are refused if they contain shell characters. */
function spawnSpec(file, args) {
  if (!isShim(file)) return { cmd: file, args, options: {} };
  for (const a of [file, ...args]) if (BAD_FOR_SHIM.test(a)) throw new Error("Refusing to start the tool: its path or options contain shell characters.");
  const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
  return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${[file, ...args].map(q).join(" ")}"`], options: { windowsVerbatimArguments: true } };
}

function cleanEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/^VENUS_/i.test(k) || /^ELECTRON_/i.test(k) || k === "NODE_OPTIONS") continue;
    out[k] = v;
  }
  out.NO_COLOR = "1";
  return out;
}

function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
    else { child.kill("SIGTERM"); setTimeout(() => { try { if (child.exitCode === null) child.kill("SIGKILL"); } catch { /* gone */ } }, 3000).unref(); }
  } catch { /* already gone */ }
}

/** Never show a key, even one the tool printed by mistake. */
const scrub = (s) => String(s || "")
  .replace(/\bsk-[A-Za-z0-9_\-*.]{6,}/g, "sk-…")
  .replace(/\b(Bearer|bearer)\s+[A-Za-z0-9._\-]{12,}/g, "Bearer …")
  .replace(/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]*/g, "…");

function capture(file, args, { timeoutMs = 8000, env, cwd, input } = {}) {
  return new Promise((resolve) => {
    let spec;
    try { spec = spawnSpec(file, args); } catch (e) { return resolve({ code: null, stdout: "", stderr: e.message, timedOut: false, error: e }); }
    let out = "", err = "", timedOut = false, settled = false;
    let child;
    const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ stdout: out, stderr: err, timedOut, ...r }); };
    try { child = spawn(spec.cmd, spec.args, { ...spec.options, cwd, env: cleanEnv(env), stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); }
    catch (e) { return resolve({ code: null, stdout: "", stderr: String(e.message || e), timedOut: false, error: e }); }
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.stdout.on("data", (d) => { if (out.length < 200_000) out += d; });
    child.stderr.on("data", (d) => { if (err.length < 200_000) err += d; });
    child.on("error", (e) => finish({ code: null, error: e }));
    child.on("close", (code) => finish({ code }));
    child.stdin.on("error", () => { /* the tool may not read stdin */ });
    child.stdin.end(input || "");
  });
}

// ---------------------------------------------------------------- status
function describe(id, out) {
  const text = scrub(out).trim();
  if (id === "claude") {
    try {
      const j = JSON.parse(text);
      const bits = [j.email || (j.account && j.account.email), j.subscriptionType || j.plan, j.authMethod].filter((x) => typeof x === "string" && x && x.length < 80);
      return bits.join(" · ");
    } catch { return text.split(/\r?\n/)[0].slice(0, 120); }
  }
  return (text.split(/\r?\n/).find(Boolean) || "").slice(0, 120);
}

async function status(id, opts = {}) {
  const a = AGENTS[id];
  if (!a) throw new Error("Unknown tool.");
  const file = findBinary(a.bin, opts);
  if (!file) return { id, label: a.label, installed: false, loggedIn: false, version: "", detail: "", help: a.help };
  const v = await capture(file, ["--version"], { env: opts.env });
  const version = scrub(v.stdout || v.stderr).trim().split(/\r?\n/)[0].slice(0, 60);
  if (v.code !== 0 && !version) return { id, label: a.label, installed: true, working: false, loggedIn: false, version: "", detail: "It is installed but does not start. Reinstall it, then try again.", help: a.help };
  const s = await capture(file, a.statusArgs, { env: opts.env });
  const loggedIn = s.code === 0 && !s.timedOut && !/not logged in|logged out/i.test(s.stdout + s.stderr);
  return { id, label: a.label, installed: true, working: true, loggedIn, version, detail: loggedIn ? describe(id, s.stdout || s.stderr) : "", help: a.help };
}

// ---------------------------------------------------------------- sign in / out (the tool's own flow)
let loginChild = null;
function loginActive() { return Boolean(loginChild); }

/** Runs `claude auth login` / `codex login`. The tool opens the browser and keeps the login itself. Resolves when it ends. */
function signIn(id, opts = {}) {
  const a = AGENTS[id];
  if (!a) return Promise.reject(new Error("Unknown tool."));
  if (loginChild) return Promise.reject(new Error("A sign-in is already open. Finish or close it first."));
  const file = findBinary(a.bin, opts);
  if (!file) return Promise.reject(new Error(`${a.label} is not installed.`));
  return new Promise((resolve, reject) => {
    let spec;
    try { spec = spawnSpec(file, a.loginArgs); } catch (e) { return reject(e); }
    let child, err = "";
    try { child = spawn(spec.cmd, spec.args, { ...spec.options, env: cleanEnv(opts.env), stdio: ["ignore", "ignore", "pipe"], windowsHide: true }); }
    catch (e) { return reject(e); }
    loginChild = child;
    const timer = setTimeout(() => killTree(child), LOGIN_TIMEOUT_MS);
    child.stderr.on("data", (d) => { if (err.length < 4000) err += d; });
    child.on("error", (e) => { clearTimeout(timer); loginChild = null; reject(e); });
    child.on("close", (code) => { clearTimeout(timer); loginChild = null; code === 0 ? resolve() : reject(new Error(scrub(err).trim().split(/\r?\n/).pop() || "Sign-in did not finish.")); });
  });
}
function cancelSignIn() { if (loginChild) killTree(loginChild); }

async function signOut(id, opts = {}) {
  const a = AGENTS[id];
  if (!a) throw new Error("Unknown tool.");
  const file = findBinary(a.bin, opts);
  if (!file) return;
  await capture(file, a.logoutArgs, { env: opts.env, timeoutMs: 15000 });
}

// ---------------------------------------------------------------- reading what the tool prints
const clip = (s, n = 8000) => { const t = String(s ?? ""); return t.length > n ? t.slice(0, n) + "…" : t; };
const brief = (x, n = 200) => clip(typeof x === "string" ? x : JSON.stringify(x), n).replace(/\s+/g, " ");

/** One JSON line from `claude -p --output-format stream-json` -> zero or more { type: text|tool|done|error, text } events. */
function parseClaude(o) {
  if (!o || typeof o !== "object") return [];
  if (o.type === "assistant" && o.message && Array.isArray(o.message.content)) {
    const ev = [];
    for (const c of o.message.content) {
      if (c && c.type === "text" && c.text) ev.push({ type: "text", text: clip(c.text) });
      else if (c && c.type === "tool_use") {
        const i = c.input || {};
        ev.push({ type: "tool", text: `${c.name}${i.command ? `: ${brief(i.command)}` : i.file_path ? `: ${brief(i.file_path)}` : i.pattern ? `: ${brief(i.pattern)}` : i.path ? `: ${brief(i.path)}` : ""}` });
      }
    }
    return ev;
  }
  if (o.type === "result") {
    if (o.is_error || (o.subtype && o.subtype !== "success")) return [{ type: "error", text: clip(scrub(o.result || o.error || o.subtype || "The run failed."), 1000) }];
    const secs = Number.isFinite(o.duration_ms) ? Math.round(o.duration_ms / 1000) : null;
    return [{ type: "done", text: secs !== null ? `Done in ${secs}s` : "Done" }];
  }
  return [];
}

/** One JSON line from `codex exec --json`. */
function parseCodex(o) {
  if (!o || typeof o !== "object") return [];
  const it = o.item || {};
  if (o.type === "item.completed" && it.type === "agent_message" && it.text) return [{ type: "text", text: clip(it.text) }];
  if (o.type === "item.started" && it.type === "command_execution" && it.command) return [{ type: "tool", text: `$ ${brief(it.command)}` }];
  if (o.type === "item.completed" && it.type === "command_execution" && Number.isFinite(it.exit_code) && it.exit_code !== 0) return [{ type: "tool", text: `exit code ${it.exit_code}` }];
  if (o.type === "item.completed" && it.type === "file_change" && Array.isArray(it.changes)) return it.changes.slice(0, 20).map((c) => ({ type: "tool", text: `${c.kind || "changed"} ${brief(c.path || "")}` }));
  if (o.type === "turn.completed") return [{ type: "done", text: "Done" }];
  if (o.type === "turn.failed") return [{ type: "error", text: clip(scrub((o.error && o.error.message) || "The run failed."), 1000) }];
  if (o.type === "error" && o.message) return [{ type: "error", text: clip(scrub(o.message), 1000) }];
  return [];
}
const PARSERS = { claude: parseClaude, codex: parseCodex };

// ---------------------------------------------------------------- running a task
function buildRun(id, mode) {
  if (!MODES.includes(mode)) throw new Error("Unknown mode.");
  if (id === "claude") return ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", mode === "edit" ? "acceptEdits" : "plan", "--max-turns", "25"];
  if (id === "codex") return ["exec", "--json", "--skip-git-repo-check", "--sandbox", mode === "edit" ? "workspace-write" : "read-only", "-"];
  throw new Error("Unknown tool.");
}

/**
 * Starts one task. `cwd` must already be a folder the person picked. Returns { done, cancel }.
 * onEvent gets { type: "text"|"tool"|"done"|"error"|"note", text }.
 */
function startRun({ agent, cwd, prompt, mode = "read", onEvent, timeoutMs = RUN_TIMEOUT_MS, ...opts }) {
  const a = AGENTS[agent];
  if (!a) throw new Error("Unknown tool.");
  const text = String(prompt || "").trim();
  if (!text) throw new Error("Write what you want done first.");
  if (text.length > MAX_PROMPT) throw new Error(`That is too long (limit ${MAX_PROMPT} characters).`);
  let st;
  try { st = fs.statSync(cwd); } catch { st = null; }
  if (!st || !st.isDirectory()) throw new Error("Pick a folder first.");
  const file = findBinary(a.bin, opts);
  if (!file) throw new Error(`${a.label} is not installed.`);
  const spec = spawnSpec(file, buildRun(agent, mode));

  const parse = PARSERS[agent];
  let child, buf = "", errTail = "", emitted = 0, sawEnd = false, stopped = null, settled = false;
  const emit = (ev) => {
    if (ev.type === "done" || ev.type === "error") sawEnd = true;
    emitted += (ev.text || "").length;
    try { onEvent && onEvent(ev); } catch { /* the window may be closed */ }
    if (emitted > MAX_EMITTED && !stopped) { stopped = "That run printed too much, so it was stopped."; killTree(child); }
  };

  const done = new Promise((resolve) => {
    const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); resolve(r); };
    try { child = spawn(spec.cmd, spec.args, { ...spec.options, cwd, env: cleanEnv(opts.env), stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); }
    catch (e) { emit({ type: "error", text: `Could not start ${a.label}: ${scrub(e.message)}` }); return finish({ ok: false, code: null }); }
    const timer = setTimeout(() => { stopped = "That run took too long, so it was stopped."; killTree(child); }, timeoutMs);

    const line = (l) => {
      const s = l.trim();
      if (!s) return;
      let o;
      try { o = JSON.parse(s); } catch { return; } // the tools print only JSON here; anything else is not worth showing
      for (const ev of parse(o)) emit(ev);
    };
    child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } if (buf.length > 1_000_000) buf = ""; });
    child.stderr.on("data", (d) => { errTail = (errTail + d).slice(-2000); });
    child.stdin.on("error", () => { /* it closed early */ });
    child.on("error", (e) => { emit({ type: "error", text: `Could not start ${a.label}: ${scrub(e.message)}` }); finish({ ok: false, code: null }); });
    child.on("close", (code) => {
      if (buf.trim()) line(buf);
      if (stopped) emit({ type: stopped === "Stopped." ? "note" : "error", text: stopped });
      else if (code !== 0 && !sawEnd) emit({ type: "error", text: scrub(errTail).trim().split(/\r?\n/).slice(-3).join(" ") || `${a.label} stopped with code ${code}.` });
      else if (!sawEnd) emit({ type: "done", text: "Done" });
      finish({ ok: code === 0 && !stopped, code });
    });
    child.stdin.end(text);
  });

  return { done, cancel: () => { if (!stopped) stopped = "Stopped."; killTree(child); } };
}

module.exports = { AGENTS, MODES, findBinary, searchDirs, spawnSpec, cleanEnv, scrub, capture, status, signIn, cancelSignIn, loginActive, signOut, parseClaude, parseCodex, buildRun, startRun };
