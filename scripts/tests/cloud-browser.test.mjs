import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addressFromInput,
  cleanFileName,
  isSandboxCreateFallbackError,
  isTemplateMissingError,
  isTemplateShapeError,
  templateCandidates,
  shellQuote,
  startJobScript,
  tabAfterClose,
  uploadChunkScript,
} from "../../lib/cloud-browser-core.ts";
import { startScript, checkScript, formatResult } from "../../lib/terminal-core.ts";
import { downloadInChunks, uploadFileInChunks } from "../../components/dashboard/pc/api.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cloud-browser-"));
const sh = (script) => spawnSync("bash", ["-c", script], { encoding: "utf8", timeout: 20_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("startJobScript: a second start while running does not rerun or clobber the job", async () => {
  const dir = tmp();
  const counter = path.join(dir, "count");
  const script = `echo run >> ${counter}; sleep 1; echo done`;
  const first = sh(startJobScript("codesetup", script, dir));
  assert.match(first.stdout, /started/);
  const second = sh(startJobScript("codesetup", "echo WRONG >> " + counter, dir));
  assert.match(second.stdout, /already-running/);
  for (let i = 0; i < 50 && !fs.existsSync(path.join(dir, "codesetup.exit")); i++) await sleep(100);
  assert.equal(fs.readFileSync(counter, "utf8").trim().split("\n").length, 1);
  assert.match(fs.readFileSync(path.join(dir, "codesetup.log"), "utf8"), /done/);
  // After it finished, starting again works.
  const third = sh(startJobScript("codesetup", script, dir));
  assert.match(third.stdout, /started/);
  for (let i = 0; i < 50 && fs.readFileSync(counter, "utf8").trim().split("\n").length < 2; i++) await sleep(100);
  assert.equal(fs.readFileSync(counter, "utf8").trim().split("\n").length, 2);
});

test("terminal startScript: duplicate start reports the running job; stale exit is ignored", async () => {
  const dir = tmp();
  const counter = path.join(dir, "count");
  const run = (id, cmd, waitS = 0) => formatResult(id, execFileSync("bash", ["-c", startScript(id, cmd, dir, { dir, waitS })], { encoding: "utf8", timeout: 20_000 }));
  assert.match(run("tdup", `echo run >> ${counter}; sleep 1; echo end`), /Still running/);
  assert.match(run("tdup", `echo WRONG >> ${counter}`), /Still running/);
  const done = formatResult("tdup", execFileSync("bash", ["-c", checkScript("tdup", 10, dir)], { encoding: "utf8", timeout: 20_000 }));
  assert.match(done, /exit code 0/);
  assert.equal(fs.readFileSync(counter, "utf8").trim(), "run");
  // A leftover .exit from a previous run must not be reported for the next command.
  fs.writeFileSync(path.join(dir, "tdup.exit"), "99\n");
  assert.match(run("tdup", "echo fresh", 10), /exit code 0\.\nfresh/);
});

test("uploadChunkScript: duplicate chunks and a lost final reply are idempotent", () => {
  const dir = tmp();
  const guard = `P=${shellQuote(dir)};`;
  const name = "report.pdf";
  const tempName = `.${name}.venus-upload-test1234`;
  const chunk = (offset, total, data) => {
    fs.writeFileSync(path.join(dir, tempName + ".part"), data);
    return sh(uploadChunkScript({ guard, name, tempName, offset, total, chunkLength: Buffer.byteLength(data) }));
  };
  assert.equal(chunk(0, 11, "hello ").status, 0);
  assert.equal(chunk(0, 11, "hello ").status, 0, "re-sent first chunk");
  assert.equal(chunk(6, 11, "world").status, 0);
  assert.equal(fs.readFileSync(path.join(dir, name), "utf8"), "hello world");
  const again = chunk(6, 11, "world");
  assert.equal(again.status, 0, "re-sent final chunk after move");
  assert.match(again.stdout, /already-saved/);
  assert.equal(fs.readFileSync(path.join(dir, name), "utf8"), "hello world");
  // A genuinely out-of-sync chunk still fails loudly.
  assert.equal(chunk(3, 11, "xyz").status, 7);
  // Empty file.
  const empty = (() => {
    fs.writeFileSync(path.join(dir, ".empty.txt.venus-upload-test1234.part"), "");
    return sh(uploadChunkScript({ guard, name: "empty.txt", tempName: ".empty.txt.venus-upload-test1234", offset: 0, total: 0, chunkLength: 0 }));
  })();
  assert.equal(empty.status, 0);
  assert.equal(fs.readFileSync(path.join(dir, "empty.txt"), "utf8"), "");
});

test("cleanFileName keeps the extension when shortening a long name", () => {
  const long = "a".repeat(200) + ".pdf";
  const cleaned = cleanFileName(long);
  assert.equal(cleaned.length, 120);
  assert.ok(cleaned.endsWith(".pdf"));
  assert.equal(cleanFileName("my report (final).docx"), "my report (final).docx");
  assert.throws(() => cleanFileName("..."), /Bad file name/);
});

test("addressFromInput validates instead of navigating to a truncated or broken address", () => {
  assert.equal(addressFromInput("example.com"), "https://example.com");
  assert.equal(addressFromInput("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(addressFromInput("172.16.0.5:8080"), "http://172.16.0.5:8080");
  assert.equal(addressFromInput("hello world"), "https://www.google.com/search?q=hello%20world");
  assert.throws(() => addressFromInput("https://exa mple.com"), /does not look right/);
  assert.throws(() => addressFromInput("https://example.com/" + "a".repeat(2100)), /too long/);
  assert.throws(() => addressFromInput("javascript:alert(1)"), /Only http/);
  assert.throws(() => addressFromInput("file:///etc/passwd"), /Only http/);
});

test("create fallback only for refused options, never for ambiguous failures", () => {
  assert.equal(isSandboxCreateFallbackError("lifecycle is not supported"), true);
  assert.equal(isSandboxCreateFallbackError("unknown field: autoPause"), true);
  assert.equal(isSandboxCreateFallbackError("fetch failed: network timeout"), false);
  assert.equal(isSandboxCreateFallbackError("502 Bad Gateway"), false);
  assert.equal(isSandboxCreateFallbackError("rate limit exceeded"), false);
  assert.equal(isTemplateShapeError("template must be a string"), true);
  assert.equal(isTemplateShapeError("connection reset"), false);
});

test("tabAfterClose picks the neighbour, shellQuote survives apostrophes", () => {
  const tabs = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.equal(tabAfterClose(tabs, "b"), "c");
  assert.equal(tabAfterClose(tabs, "c"), "b");
  assert.equal(tabAfterClose([{ id: "a" }], "a"), "");
  const out = execFileSync("bash", ["-c", `printf %s ${shellQuote("it's a 'test' $(echo hacked)")}`], { encoding: "utf8" });
  assert.equal(out, "it's a 'test' $(echo hacked)");
});

test("upload retries one chunk; download refuses a file that changed size", async () => {
  let calls = 0;
  await uploadFileInChunks(new Blob(["hello"]), async () => {
    calls++;
    if (calls < 3) throw new Error("network drop");
  }, undefined, 0);
  assert.equal(calls, 3);
  await assert.rejects(
    downloadInChunks(5, async () => ({ data: Buffer.from("hello").toString("base64"), size: 9 })),
    /changed while downloading/,
  );
});

test("no self-matching pkill remains in the shell stop / profile restore paths", () => {
  const shellRoute = read("app/api/e2b/shell/route.ts");
  assert.doesNotMatch(shellRoute, /pkill -TERM -f '\/tmp\/jobs\//);
  assert.match(shellRoute, /shellStop/);
  const profile = read("lib/browser-profile.ts");
  assert.doesNotMatch(profile, /touch \/tmp\/chrome-restart\.lock; pkill -f 'remote-debugging-port=9222'/);
  assert.match(profile, /\[r\]emote-debugging-port=9222/);
  assert.match(profile, /Cookies-wal/);
  const server = read("lib/e2b-server.ts");
  assert.match(server, /kill -TERM -- -\$P/);
  assert.match(server, /sandboxPaused/);
  assert.match(server, /keepTimeout/);
});

test("tab polling cannot wake or keep awake a paused browser; create validates first", () => {
  const tabs = read("app/api/e2b/tabs/route.ts");
  assert.match(tabs, /sandboxPaused\(apiKey, sandboxId\)/);
  assert.match(tabs, /keepTimeout: true/);
  const create = read("app/api/e2b/create/route.ts");
  assert.ok(create.indexOf("Invalid recovery path") < create.indexOf("await createSandbox"), "validation before creation");
  assert.match(create, /machineConfigured/);
  const fsRoute = read("app/api/e2b/fs/route.ts");
  assert.match(fsRoute, /insideParent\(r\)\} rm -rf/);
  assert.match(fsRoute, /insideParent\(r\)\} SRC=/);
  assert.doesNotMatch(fsRoute, /\.slice\(0, 400\)/);
});

test("template missing on E2B: recognised, and candidates fall back plan -> shared -> default", () => {
  assert.equal(isTemplateMissingError("SandboxError: 404: template 'agenticvenus-browser' not found"), true);
  assert.equal(isTemplateMissingError("template does not exist"), true);
  assert.equal(isTemplateMissingError("connection reset"), false);
  assert.equal(isTemplateMissingError("template must be a string"), false);
  assert.deepEqual(templateCandidates("big", "shared"), ["big", "shared", ""]);
  assert.deepEqual(templateCandidates("", "shared"), ["shared", ""]);
  assert.deepEqual(templateCandidates("same", "same"), ["same", ""]);
  assert.deepEqual(templateCandidates("", ""), [""]);
  // a template already known missing is not tried again
  assert.deepEqual(templateCandidates("big", "shared", new Set(["big"])), ["shared", ""]);
  assert.deepEqual(templateCandidates("big", "shared", new Set(["big", "shared"])), [""]);
  const server = read("lib/e2b-server.ts");
  assert.match(server, /isTemplateMissingError/);
  assert.match(server, /badTemplates\.set/);
  assert.match(server, /templateFallback/);
});
