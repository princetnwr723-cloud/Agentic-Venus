// The chat's terminal on its coding computer (the E2B sandbox where repo.clone puts the code). The agent's commands and the
// ones typed in the Terminal tab run here, and both are written to one log that the tab shows live.
import { getAdminDb } from "@/lib/firebase-admin";
import { exec } from "@/lib/e2b-server";
import { browserControlViolation } from "@/lib/pc-guard";
import { codeSandboxFor } from "@/lib/repo-server";
import { wsRoot } from "@/lib/sandbox-core";
import { checkScript, formatResult, JOB_ID, keepFolder, MAX_COMMAND, parseResult, startScript, stopScript, type TermEntry } from "@/lib/terminal-core";

const MAX_TYPED = 4000;
const entry = (uid: string, chatId: string, id: string) => getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId).collection("terminal").doc(id);
// the log is only a view: a failed write must never fail the command
const note = (uid: string, chatId: string, id: string, patch: Partial<TermEntry>) => entry(uid, chatId, id).set(patch, { merge: true }).then(() => {}, () => {});

async function run(uid: string, chatId: string, id: string, script: string): Promise<string> {
  const { sb } = await codeSandboxFor(uid, chatId);
  const r = await exec(sb, script, 45_000);
  const raw = r.stdout || r.stderr;
  await note(uid, chatId, id, parseResult(raw));
  return raw;
}

async function start(uid: string, chatId: string, command: string, by: TermEntry["by"], o: { timeoutS?: unknown; waitS?: number; cwd?: string }): Promise<{ id: string; raw: string }> {
  const cmd = command.trim(), max = by === "you" ? MAX_TYPED : MAX_COMMAND;
  if (!cmd) throw new Error("Give a command.");
  if (cmd.length > max) throw new Error(`The command is longer than ${max} characters. Save it as a script file and run that file.`);
  const id = "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const blocked = browserControlViolation(cmd);
  await note(uid, chatId, id, { id, command: cmd, by, state: "running", output: "", at: Date.now(), ...(o.cwd ? { cwd: o.cwd } : {}) });
  if (blocked) { await note(uid, chatId, id, { state: "done", exit: 126, output: blocked }); return { id, raw: `EXIT 126\n${blocked}` }; }
  try {
    return { id, raw: await run(uid, chatId, id, startScript(id, keepFolder(cmd), o.cwd || wsRoot(chatId), o)) };
  } catch (e) {
    await note(uid, chatId, id, { state: "lost", output: e instanceof Error ? e.message : "The command could not be started." });
    throw e;
  }
}

async function job(uid: string, chatId: string, id: string, stop: boolean, waitS?: number): Promise<string> {
  if (!JOB_ID.test(id)) throw new Error("Give the job id that terminal.run returned.");
  return run(uid, chatId, id, stop ? stopScript(id) : checkScript(id, waitS));
}

// ---- the agent's tools ----
export async function runCommand(uid: string, chatId: string, command: string, timeoutS?: unknown): Promise<string> {
  const r = await start(uid, chatId, command, "agent", { timeoutS });
  return formatResult(r.id, r.raw);
}
export const jobCommand = async (uid: string, chatId: string, id: string, stop: boolean): Promise<string> => formatResult(id, await job(uid, chatId, id, stop));

// ---- the person, from the Terminal tab (the tab reads the result from the log) ----
export async function typeCommand(uid: string, chatId: string, command: string, cwd?: string): Promise<void> {
  await start(uid, chatId, command, "you", { cwd, waitS: 8, timeoutS: 1800 });
}
export async function followCommand(uid: string, chatId: string, id: string, stop: boolean): Promise<void> {
  await job(uid, chatId, id, stop, 2);
}
