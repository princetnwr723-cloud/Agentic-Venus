import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const code = fs.readFileSync("lib/pc-runner-script.ts", "utf8").replace(/^export /gm, "").replace(/: string\b(?= =)/g, "");
const runner = new Function(code + "\nreturn PC_RUNNER_SOURCE;")();

test("the runner script is valid and is uploaded in parts the computer accepts", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "up-")), "runner.mjs");
  // writeFiles + writeBinary as they are, against a real shell
  const src = fs.readFileSync("lib/sandbox-core.ts", "utf8");
  const part = src.slice(src.indexOf("export async function writeFiles"), src.indexOf("export async function startJob"))
    .replace(/export /g, "").replace(/: (Sb|string|Buffer|Record<string, string>|string\[\])(?=[,)\s=])/g, "");
  let longest = 0;
  const exec = async (_sb, cmd) => { longest = Math.max(longest, cmd.length); execFileSync("bash", ["-c", cmd]); return { exitCode: 0, stdout: "", stderr: "" }; };
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'"; // shellQuote, as lib/sandbox-core.ts imports it
  const writeFiles = new Function("exec", "q", part + "\nreturn writeFiles;")(exec, q);
  await writeFiles({}, { [file]: runner });
  assert.equal(fs.readFileSync(file, "utf8"), runner);
  assert.ok(longest < 100_000, String(longest));
  execFileSync("node", ["--check", file]);
});

test("commands are off for browsing tasks and on for file or code tasks", () => {
  const needs = new Function(/function needsCommands\(task\) \{[\s\S]*?\n\}/.exec(runner)[0] + "\nreturn needsCommands;")();
  for (const t of ["open amazon and find a phone under 15000", "mera week plan karo", "log in to gmail and read the newest mail"]) assert.equal(needs(t), false, t);
  for (const t of ["collect 20 shops and save them as a CSV", "clone the repo and run the build", "download it and convert the video to mp4", "ye PDF file padho"]) assert.equal(needs(t), true, t);
});
