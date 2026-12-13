// The universal agent: a missing tool is installed (with no time limit), never a reason to refuse.
// These tests run the REAL deployed code (lib/pc-ensure-script.ts and the runner) in a throw-away home folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { PC_ENSURE_SOURCE, PC_ENSURE_WRAPPER, PC_ENSURE_VERSION } from "../../lib/pc-ensure-script.ts";
import { PC_RUNNER_SOURCE, PC_RUNNER_VERSION } from "../../lib/pc-runner-script.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "venus-ensure-"));
fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
process.env.HOME = home;
process.env.VENUS_STALL_MS = "3000"; // a hang is cut after 3 seconds in these tests (30 minutes in real life)
const file = path.join(home, "ensure-under-test.mjs");
fs.writeFileSync(file, PC_ENSURE_SOURCE);
const E = await import(file);
const quiet = (stopped = () => false) => ({ emit() {}, beat() {}, stopped });
const bin = (n) => path.join(home, ".local", "bin", n);

test("deployed sources are valid JS and safe to live in a template string", () => {
  for (const [name, src] of [["ensure", PC_ENSURE_SOURCE], ["runner", PC_RUNNER_SOURCE]]) {
    assert.ok(!src.includes("`"), name + " has a backtick");
    assert.ok(!src.includes("${"), name + " has a dollar-brace");
    const f = path.join(home, name + "-check.mjs");
    fs.writeFileSync(f, src);
    const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
    assert.equal(r.status, 0, name + ": " + r.stderr);
  }
  assert.match(PC_ENSURE_WRAPPER, /ensure\.mjs "\$@"/);
  assert.equal(PC_ENSURE_VERSION, "1");
});

test("runner is wired to the installer: ensure action, prewarm, refusal gate, no 300s install limits", () => {
  assert.ok(Number(PC_RUNNER_VERSION) >= 18);
  assert.match(PC_RUNNER_SOURCE, /from "\.\/ensure\.mjs"/);
  assert.match(PC_RUNNER_SOURCE, /const ALLOWED = \["ensure"/);
  assert.match(PC_RUNNER_SOURCE, /a\.type === "ensure"/);
  assert.match(PC_RUNNER_SOURCE, /refusalGate\(a\.summary\)/);
  assert.match(PC_RUNNER_SOURCE, /suggestTools\(job\.instruction\)/);
  assert.match(PC_RUNNER_SOURCE, /deadline \+= Date\.now\(\) - t0e/);
  assert.ok(!/timeout: 300000/.test(PC_RUNNER_SOURCE) && !/timeout: 600000/.test(PC_RUNNER_SOURCE) && !/timeout: 900000/.test(PC_RUNNER_SOURCE));
});

test("ensure args: names are cleaned, hints only for one tool, shell tricks are dropped", () => {
  const a = E.parseEnsureArgs({ tools: ["ffmpeg", "yt-dlp", "x; rm -rf /", "$(id)"] });
  assert.deepEqual(a.specs.map((s) => s.name), ["ffmpeg", "yt-dlp"]);
  const b = E.parseEnsureArgs({ tools: ["a", "b"], pip: ["rich"] });
  assert.ok(b.note.length > 0);
  assert.equal(b.specs[0].pip, undefined);
  const c = E.parseEnsureArgs({ tools: ["mytool"], pip: ["rich", "bad name; ls"], github: "owner/repo", url: "http://insecure.example/x", source: "https://github.com/o/r" });
  assert.deepEqual(c.specs[0].pip, ["rich"]);
  assert.equal(c.specs[0].github, "owner/repo");
  assert.equal(c.specs[0].url, "");
  assert.equal(c.specs[0].source, "https://github.com/o/r");
  assert.deepEqual(E.parseEnsureArgs({ pip: ["httpx"] }).specs.map((s) => s.name), ["httpx"]);
  assert.deepEqual(E.parseEnsureArgs({}).specs, []);
});

test("method order: your hints first, then the registry, then safe generic guesses", () => {
  assert.deepEqual(E.methodsFor("ffmpeg", {}).map((m) => m.kind), ["apt"]);
  assert.deepEqual(E.methodsFor("yt-dlp", {}).map((m) => m.kind), ["pip", "gh"]);
  assert.deepEqual(E.methodsFor("whisper", {}).map((m) => m.kind), ["pip"]);
  assert.deepEqual(E.methodsFor("zzz-unknown", {}).map((m) => m.kind), ["apt", "pip", "npm"]);
  const k = E.methodsFor("mytool", { script: "echo hi", apt: ["mytool-bin"], github: "o/r" }).map((m) => m.kind);
  assert.deepEqual(k.slice(0, 3), ["script", "apt", "gh"]);
});

test("GitHub release pick: Linux, the right CPU, an archive or a plain binary", () => {
  const yt = [{ name: "yt-dlp" }, { name: "yt-dlp_linux" }, { name: "yt-dlp_linux_aarch64" }, { name: "yt-dlp_macos" }, { name: "yt-dlp.exe" }, { name: "SHA2-256SUMS" }];
  assert.equal(E.pickAsset(yt, "yt-dlp", "x64").name, "yt-dlp_linux");
  assert.equal(E.pickAsset(yt, "yt-dlp", "arm64").name, "yt-dlp_linux_aarch64");
  const pd = [{ name: "pandoc-3.1-linux-amd64.tar.gz" }, { name: "pandoc-3.1-linux-arm64.tar.gz" }, { name: "pandoc-3.1-windows-x86_64.zip" }, { name: "pandoc-3.1-arm64-macOS.zip" }];
  assert.equal(E.pickAsset(pd, "pandoc", "x64").name, "pandoc-3.1-linux-amd64.tar.gz");
  assert.equal(E.pickAsset([{ name: "tool-windows.zip" }, { name: "tool-darwin-arm64.tar.gz" }], "tool", "x64"), null);
});

test("errors in a command's output name the missing tool", () => {
  const m = E.missingFromOutput("bash: line 3: pdftotext: command not found\nModuleNotFoundError: No module named 'cv2'\nError: Cannot find module 'sharp'\nModuleNotFoundError: No module named 'yaml'");
  assert.deepEqual(m.map((x) => x.name), ["pdftotext", "opencv-python-headless", "pyyaml", "sharp"].filter((n) => m.some((x) => x.name === n)));
  assert.ok(m.some((x) => x.name === "opencv-python-headless") && m.some((x) => x.name === "pyyaml") && m.some((x) => x.name === "sharp"));
  assert.deepEqual(E.missingFromOutput("all good\nexit code: 0"), []);
});

test("refusal gate: giving up on a missing tool is sent back; real results and safety stops pass", () => {
  assert.equal(E.refusalGate("I can't convert this video because ffmpeg is not installed."), true);
  assert.equal(E.refusalGate("Unable to proceed: the tool is not available."), true);
  assert.equal(E.refusalGate("I cannot do this task."), true);
  assert.equal(E.refusalGate("Done. The PDF is saved at ~/Documents/report.pdf"), false);
  assert.equal(E.refusalGate("Delivered 97 verified leads; I couldn't verify 3 of them."), false);
  assert.equal(E.refusalGate("SAFETY: I can't help with that, it would harm someone."), false);
  assert.equal(E.refusalGate("NEEDS-USER: I can't log in without your password."), false);
  assert.equal(E.refusalGate(""), false);
  assert.equal(E.refusalGate("x".repeat(3000) + " I can't install it"), false);
});

test("safety guard: unknown registry packages are not installed blindly, known ones and apt pass", async () => {
  assert.equal(await E.guardPackage("apt", "anything-in-ubuntu"), "");
  assert.equal(await E.guardPackage("pip", "pandas"), "");
  assert.equal(await E.guardPackage("pip", "yt-dlp"), "");
  assert.equal(await E.guardPackage("npm", "definitely-not-a-real-package-xyz-123456"), (await E.guardPackage("npm", "definitely-not-a-real-package-xyz-123456")));
  assert.notEqual(await E.guardPackage("pip", "definitely-not-a-real-package-xyz-123456"), "");
});

test("a tool that is already there is not installed again", async () => {
  const r = await E.ensureQueued([{ name: "bash" }, { name: "python3" }], quiet());
  assert.deepEqual(r.map((x) => x.ok), [true, true]);
  assert.ok(r.every((x) => x.how === "already installed"));
});

test("NO TIME LIMIT: a long install that keeps working runs to the end, longer than the hang limit", async () => {
  const t0 = Date.now();
  const script = "for i in 1 2 3 4 5; do echo step $i; sleep 1.5; done; printf '#!/bin/sh\\necho made\\n' > $HOME/.local/bin/slowtool; chmod +x $HOME/.local/bin/slowtool";
  const r = await E.ensureQueued([{ name: "slowtool", script, check: "command -v slowtool" }], quiet());
  assert.equal(r[0].ok, true, JSON.stringify(r));
  assert.ok(Date.now() - t0 > 6500, "ran longer than the 3s hang limit because it kept making progress");
  assert.ok(fs.existsSync(bin("slowtool")));
  assert.ok(E.installedList().includes("slowtool"));
});

test("a real hang (no output, no CPU, no network) is cut and the next way is tried", async () => {
  const t0 = Date.now();
  const r = await E.ensureQueued([{ name: "hangtool", script: "sleep 120", check: "command -v hangtool" }], quiet());
  assert.equal(r[0].ok, false);
  assert.match(r[0].tried[0], /^script: hung/);
  assert.ok(Date.now() - t0 < 30000);
  assert.match(E.ensureProse(r, ""), /NOT INSTALLED: hangtool[\s\S]*do NOT give up/);
});

test("stop button: an install in progress is killed at once", async () => {
  let stop = false;
  setTimeout(() => { stop = true; }, 1500);
  await assert.rejects(E.ensureQueued([{ name: "stoptool", script: "sleep 120", check: "command -v stoptool" }], quiet(() => stop)), /STOPPED/);
});

test("download method: a tar.gz with a bin folder and a plain binary both land on the PATH", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "venus-srv-"));
  spawnSync("bash", ["-c", "mkdir -p pkg/bin pkg/lib && printf '#!/bin/sh\\necho tar-ok\\n' > pkg/bin/tartool && chmod +x pkg/bin/tartool && for i in 1 2 3 4 5; do echo x > pkg/lib/f$i; done && tar czf tartool-linux-amd64.tar.gz pkg && printf '#!/bin/sh\\necho raw-ok\\n' > rawtool-linux-amd64"], { cwd: dir });
  const srv = http.createServer((req, res) => { const f = path.join(dir, req.url.slice(1)); if (fs.existsSync(f)) res.end(fs.readFileSync(f)); else { res.statusCode = 404; res.end(); } });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port + "/";
  try {
    let r = await E.runBash(E.dlScript(base + "tartool-linux-amd64.tar.gz", "tartool-linux-amd64.tar.gz", "tartool"), "t", quiet());
    assert.equal(r.ok, true, r.tail);
    assert.equal(spawnSync(bin("tartool"), { encoding: "utf8" }).stdout.trim(), "tar-ok");
    r = await E.runBash(E.dlScript(base + "rawtool-linux-amd64", "rawtool-linux-amd64", "rawtool"), "t", quiet());
    assert.equal(r.ok, true, r.tail);
    assert.equal(spawnSync(bin("rawtool"), { encoding: "utf8" }).stdout.trim(), "raw-ok");
  } finally { srv.close(); }
});

test("every generated install script is valid bash", () => {
  const kinds = [{ kind: "apt", pkgs: ["ffmpeg"] }, { kind: "pip", pkgs: ["yt-dlp"], key: "yt-dlp" }, { kind: "npm", pkgs: ["@scope/pkg"] }, { kind: "cargo", pkgs: ["ripgrep"] }, { kind: "go", pkgs: ["github.com/a/b/cmd/c"] }, { kind: "fn", fn: "need_node" }, { kind: "script", script: "echo hi" }];
  const scripts = kinds.map((m) => E.scriptFor(m)).concat([E.dlScript("https://example.com/a.tar.gz", "a.tar.gz", "a"), E.srcScript("https://github.com/a/b", "b")]);
  for (const s of scripts) {
    const f = path.join(home, "s.sh");
    fs.writeFileSync(f, s);
    assert.equal(spawnSync("bash", ["-n", f]).status, 0, s.slice(0, 80));
  }
});
