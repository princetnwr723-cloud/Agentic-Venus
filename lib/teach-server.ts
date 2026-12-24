// Server-only. Teach-a-task: starts the recorder inside the owner's cloud computer, turns the recording into a skill, and replays it.
// The decisions live in teach-core.ts (tested); the recorder itself is tested against a real browser. This file only does the I/O.
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import { connect, exec, GONE_PREFIX } from "@/lib/e2b-server";
import { writeFiles, type Sb } from "@/lib/sandbox-core";
import { RDIR } from "@/lib/runner-server";
import { getSkill, listSkills, saveSkillServer, type SkillDoc } from "@/lib/learning";
import { queuePcTask } from "@/lib/pc-start-server";
import { TEACH_RECORDER_SOURCE, TEACH_RECORDER_VERSION } from "@/lib/teach-recorder-script";
import { STEPS_FILE, addProposal, applyFeedback, buildReplayTask, compile, correctionLines, decideProposal, fillValues, parseJsonl, parseStepsFile, readyForRoutine, recordRun, renderInstructions, routineInstructions, stepsFile, summarize, type Param, type StepsDoc } from "@/lib/teach-core";
import { pickE2bKeyFor } from "@/lib/e2b-key-server";

const db = () => getAdminDb();
const userDoc = (uid: string) => db().collection("users").doc(uid);
const sessionRef = (uid: string, chatId: string) => userDoc(uid).collection("teachSessions").doc(chatId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) || "x");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ID_RE = /^t[a-z0-9]{6,20}$/;

type Session = { id: string; name: string; goal: string; fixed: string[]; startedAt: number; sandboxId: string; status: "recording" | "stopped" };

/** The chat's browser (the same one browser.run uses). It must already exist: recording a computer that was never created makes no sense. */
async function sandboxOf(uid: string, chatId: string): Promise<{ sb: Sb; sandboxId: string }> {
  const raw = ((await userDoc(uid).get()).data() as { e2bKey?: string } | undefined)?.e2bKey;
  const e2bKey = await pickE2bKeyFor(uid, raw ? await resolveValue(uid, raw) : "");
  const chat = ((await userDoc(uid).collection("chats").doc(chatId).get()).data() ?? {}) as { pcSandboxId?: string | null };
  if (!chat.pcSandboxId) throw new Error("This chat has no cloud computer yet. Open the Computer panel (or run any computer task once) so it exists, then start teaching again.");
  try { return { sb: await connect(e2bKey, chat.pcSandboxId), sandboxId: chat.pcSandboxId }; }
  catch (e) {
    if (e instanceof Error && e.message.startsWith(GONE_PREFIX)) throw new Error("The cloud computer of this chat was deleted. Run a computer task once to create a new one, then teach again.");
    throw e;
  }
}

const dirOf = (id: string) => `${RDIR}/teach/${id}`;

async function readStatus(sb: Sb, id: string): Promise<string> {
  const r = await exec(sb, `cat ${dirOf(id)}/status 2>/dev/null; echo; echo -n "alive:"; cat ${dirOf(id)}/alive 2>/dev/null`, 8_000).catch(() => null);
  return r?.stdout.trim() ?? "";
}

// ---------------------------------------------------------------- start
export async function startTeach(uid: string, chatId: string, o: { name: string; goal: string; fixed?: string[] }): Promise<string> {
  const name = String(o.name ?? "").trim().slice(0, 60), goal = String(o.goal ?? "").trim().slice(0, 300);
  if (name.length < 3 || goal.length < 8) throw new Error("Give the task a short name and one sentence about what it achieves.");
  const prev = (await sessionRef(uid, chatId).get()).data() as Session | undefined;
  const { sb, sandboxId } = await sandboxOf(uid, chatId);

  if (prev?.status === "recording" && ID_RE.test(prev.id)) {
    const st = await readStatus(sb, prev.id);
    const t = Number(/alive:(\d+)/.exec(st)?.[1] ?? 0);
    if (/recording|starting|installing/.test(st) && Date.now() - t < 20_000) throw new Error(`Already recording "${prev.name}". Finish it with teach.stop or throw it away with teach.cancel.`);
  }
  const busy = await exec(sb, "pgrep -f '[p]c-runner.mjs' >/dev/null && echo busy || echo free", 8_000);
  if (busy.stdout.includes("busy")) throw new Error("The background agent is working on this computer right now. Wait for it to finish (or send /stop), because the recorder would capture the agent's clicks instead of yours.");

  const v = await exec(sb, `cat ${RDIR}/.teachversion 2>/dev/null`, 8_000);
  if (v.stdout.trim() !== TEACH_RECORDER_VERSION) await writeFiles(sb, { [`${RDIR}/teach-recorder.mjs`]: TEACH_RECORDER_SOURCE, [`${RDIR}/.teachversion`]: TEACH_RECORDER_VERSION });
  const id = "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const d = dirOf(id);
  const r = await exec(sb, `mkdir -p ${d} && cd ${RDIR} && (setsid nohup bash -lc 'cd ${RDIR} && node teach-recorder.mjs ${id} > teach/${id}/recorder.log 2>&1' >/dev/null 2>&1 &) ; echo started`, 20_000);
  if (!r.stdout.includes("started")) throw new Error("Could not start the recorder: " + (r.stderr || r.stdout).slice(0, 160));
  const sess: Session = { id, name, goal, fixed: (o.fixed ?? []).map((x) => String(x).slice(0, 40)).slice(0, 10), startedAt: Date.now(), sandboxId, status: "recording" };
  await sessionRef(uid, chatId).set(sess);

  let st = "";
  for (let i = 0; i < 5; i++) { await sleep(1500); st = await readStatus(sb, id); if (/recording|error/.test(st)) break; }
  if (/error/.test(st)) { await sessionRef(uid, chatId).delete().catch(() => {}); throw new Error("The recorder could not start: " + st.split("\n")[0].slice(0, 160)); }
  const ready = /recording/.test(st);
  return `${ready ? "🔴 Recording" : "⏳ The recorder is still getting ready (first time it installs a helper, about a minute). Start in a minute"} for "${name}".\n` +
    `Now open the Computer panel, use the browser there and do the task ONCE, the way you normally do it (click, type, choose). Passwords, OTPs and card numbers are never recorded.\n` +
    `When you are done, tell me "teach stop" (I call teach.stop). Max 30 minutes.`;
}

// ---------------------------------------------------------------- stop -> skill
export async function stopTeach(uid: string, chatId: string, o: { name?: string; goal?: string; fixed?: string[] } = {}): Promise<string> {
  const sess = (await sessionRef(uid, chatId).get()).data() as Session | undefined;
  if (!sess || sess.status !== "recording" || !ID_RE.test(sess.id)) throw new Error("There is no recording to stop. Start one with teach.start.");
  const { sb } = await sandboxOf(uid, chatId);
  const d = dirOf(sess.id);
  await exec(sb, `touch ${d}/stop`, 8_000);
  await sleep(1800);
  const read = await exec(sb, `head -c 600000 ${d}/events.jsonl 2>/dev/null`, 20_000);
  await exec(sb, `rm -rf ${d}`, 8_000).catch(() => null); // the raw recording is removed at once; only the cleaned skill stays
  await sessionRef(uid, chatId).delete().catch(() => {});

  const compiled = compile(parseJsonl(read.stdout), { name: o.name || sess.name, goal: o.goal || sess.goal, fixed: o.fixed ?? sess.fixed });
  await saveSkillServer(uid, chatId, {
    name: compiled.name, description: compiled.description, instructions: compiled.instructions,
    files: { [STEPS_FILE]: stepsFile(compiled.doc) }, source: "taught by the owner on the cloud computer", tags: ["taught", "computer"], trial: false,
  });
  return summarize(compiled);
}

export async function cancelTeach(uid: string, chatId: string): Promise<string> {
  const sess = (await sessionRef(uid, chatId).get()).data() as Session | undefined;
  if (!sess) return "Nothing is being recorded.";
  try {
    const { sb } = await sandboxOf(uid, chatId);
    if (ID_RE.test(sess.id)) await exec(sb, `touch ${dirOf(sess.id)}/stop; sleep 1; rm -rf ${dirOf(sess.id)}`, 12_000);
  } catch { /* the computer is gone: nothing to clean */ }
  await sessionRef(uid, chatId).delete().catch(() => {});
  return `Recording "${sess.name}" thrown away. Nothing was saved.`;
}

// ---------------------------------------------------------------- list / run
type SkillFiles = { name: string; description: string; tags?: string[]; files?: Record<string, string>; uses?: number; wins?: number; fails?: number; disabled?: boolean };

export async function listTaught(uid: string, chatId: string): Promise<string> {
  const all = (await listSkills(uid, chatId)) as SkillFiles[];
  const mine = all.filter((s) => s.tags?.includes("taught"));
  if (!mine.length) return "No taught tasks yet. Teach one with teach.start.";
  return mine.map((s) => {
    const doc = parseStepsFile(s.files?.[STEPS_FILE]);
    const inputs = doc?.params.length ? ` · inputs: ${doc.params.map((p) => p.name).join(", ")}` : "";
    const L = doc?.learn;
    const learned = L ? ` · replays ${L.wins}/${L.runs} ok · ${Object.values(L.hints).flat().length + L.notes.length} correction(s)${L.proposals.length ? ` · ${L.proposals.length} proposal(s) waiting (teach.review)` : ""}${doc && readyForRoutine(doc) ? " · READY: offer the owner a schedule (teach.routine)" : ""}` : "";
    return `• ${s.name}${s.disabled ? " (paused — teach.enable to turn it back on)" : ""} (${doc?.steps.length ?? "?"} steps${inputs}) · ran ${s.uses ?? 0}x, ${s.wins ?? 0} ok, ${s.fails ?? 0} failed${learned}`;
  }).join("\n");
}

export type RunResult = { started: boolean; message: string; missing?: Param[] };

/** Fills the inputs (never guessed), and sends the task to the cloud computer. Missing or malformed inputs come back as a question. */
export async function runTaught(uid: string, chatId: string, o: { name: string; values?: Record<string, unknown>; useSamples?: boolean }): Promise<RunResult> {
  const skill = (await getSkill(uid, chatId, String(o.name ?? ""))) as SkillFiles | null;
  if (!skill || !skill.tags?.includes("taught")) return { started: false, message: `No taught task called "${String(o.name ?? "").slice(0, 60)}". See teach.list.` };
  if (skill.disabled) return { started: false, message: `The taught task "${skill.name}" is paused. Turn it back on first (teach.enable), then run it.` };
  const doc = parseStepsFile(skill.files?.[STEPS_FILE]);
  if (!doc || !doc.steps.length) return { started: false, message: `The task "${skill.name}" has no usable steps. Teach it again.` };
  const f = fillValues(doc.params, o.values, o.useSamples === true);
  if (f.missing.length || f.errors.length) {
    const need = doc.params.filter((p) => f.missing.includes(p.name));
    return {
      started: false, missing: need,
      message: `I need these before I run "${skill.name}":\n` + need.map((p) => `- ${p.name} (${p.kind}, e.g. "${p.sample}")`).join("\n") + (f.errors.length ? `\nProblems: ${f.errors.join("; ")}.` : "") + "\nAsk the owner, then call teach.run again with values.",
    };
  }
  const id = await queuePcTask(uid, chatId, buildReplayTask(doc, skill.name, f.values));
  return { started: true, message: `Started "${skill.name}" on the cloud computer (queue ${id}). Progress and the result come to this chat; anything that sends, pays or deletes asks for approval first.${doc.learn?.rev ? ` It follows ${doc.learn.rev} correction(s) the owner gave.` : ""}` };
}

// ---------------------------------------------------------------- learning: corrections, what the replay noticed, a schedule
async function loadTaught(uid: string, chatId: string, name: string): Promise<{ skill: SkillDoc; doc: StepsDoc }> {
  const skill = await getSkill(uid, chatId, String(name ?? ""));
  if (!skill || !skill.tags?.includes("taught")) throw new Error(`No taught task called "${String(name ?? "").slice(0, 60)}". See teach.list.`);
  const doc = parseStepsFile(skill.files?.[STEPS_FILE]);
  if (!doc || !doc.steps.length) throw new Error(`The task "${skill.name}" has no usable steps. Teach it again.`);
  return { skill, doc };
}
/** Same skill name = a new version (the old one is kept for rollback); the use / win counters stay. */
async function saveTaught(uid: string, chatId: string, skill: SkillDoc, doc: StepsDoc): Promise<void> {
  await saveSkillServer(uid, chatId, { name: skill.name, description: skill.description, instructions: renderInstructions(doc), files: { ...(skill.files ?? {}), [STEPS_FILE]: stepsFile(doc) }, tags: skill.tags, trial: false });
}

/** The OWNER's correction ("the button is called Create invoice now"). Applied at once; every later run follows it. */
export async function feedbackTaught(uid: string, chatId: string, o: { name: string; text: string; step?: number }): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, o.name);
  const r = applyFeedback(doc, { step: o.step, text: o.text });
  if (r.error) return `Not saved: ${r.error}`;
  await saveTaught(uid, chatId, skill, r.doc);
  return `Saved for "${skill.name}" (revision ${r.doc.learn?.rev}). From the next run on it ${o.step ? `follows this at step ${o.step}` : "follows this note"}.`;
}

/** The replay reports how it went. It only COUNTS the run and files what the page needed as proposals: nothing changes until the owner says yes. */
export async function reportTaught(uid: string, chatId: string, o: { name: string; ok: boolean; changed?: Array<{ step?: number; text: string }> }): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, o.name);
  let d = recordRun(doc, o.ok === true);
  let added = 0;
  for (const c of (o.changed ?? []).slice(0, 5)) { const r = addProposal(d, { step: c.step, text: String(c.text ?? "") }); d = r.doc; if (r.added) added++; }
  await saveTaught(uid, chatId, skill, d);
  const L = d.learn!;
  return `Recorded: ${L.wins} of ${L.runs} replays worked.${added ? ` ${added} change(s) the page needed are waiting for the owner's yes (teach.review).` : ""}${readyForRoutine(d) ? ` It has worked ${L.wins} times: offer the owner to run it on a schedule (teach.routine).` : ""}`;
}

export async function reviewTaught(uid: string, chatId: string, name: string): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, name);
  const L = doc.learn;
  const fixed = correctionLines(doc);
  const props = L?.proposals ?? [];
  return [
    `"${skill.name}": ${doc.steps.length} steps, revision ${L?.rev ?? 0}, ${L ? `${L.wins} of ${L.runs} replays worked` : "never replayed"}.`,
    fixed.length ? "Corrections in force:\n" + fixed.join("\n") : "No corrections yet.",
    props.length ? "Waiting for a yes or no (teach.decide):\n" + props.map((p) => `- ${p.id}${p.step ? ` (step ${p.step})` : ""}: ${p.text}`).join("\n") : "No proposals waiting.",
  ].join("\n");
}

export async function decideTaughtProposal(uid: string, chatId: string, o: { name: string; id: string; accept: boolean }): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, o.name);
  const r = decideProposal(doc, String(o.id ?? ""), o.accept === true);
  if (r.error) return `Not done: ${r.error}`;
  await saveTaught(uid, chatId, skill, r.doc);
  return o.accept ? `Accepted: it is now part of "${skill.name}" (revision ${r.doc.learn?.rev}).` : "Dropped.";
}

/** "It worked 3 times, run it every Monday": a routine whose instruction only calls teach.run, so the steps, corrections and approval stops stay in the task. */
export async function routineFromTaught(uid: string, chatId: string, o: { name: string; schedule: string; values?: Record<string, unknown> }): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, o.name);
  if (skill.disabled) return `The taught task "${skill.name}" is paused. Turn it back on first (teach.enable), then schedule it.`;
  const f = fillValues(doc.params, o.values, false);
  if (f.missing.length || f.errors.length) return `A scheduled run needs fixed values for: ${[...f.missing, ...f.errors].join(", ")}. Ask the owner, then call again with values.`;
  const { createRoutineServer } = await import("@/lib/routines-server");
  const made = await createRoutineServer(uid, chatId, { name: `Taught: ${skill.name}`.slice(0, 60), instructions: routineInstructions(skill.name, f.values), schedule: String(o.schedule ?? "").slice(0, 120) });
  return `Scheduled "${skill.name}" (${String(o.schedule).slice(0, 80)}). Routine id ${made.routine.id}.${made.tzAssumed ? " The time zone was assumed to be UTC: say the owner's time zone to fix it." : ""} Steps that send, pay or delete still ask first.`;
}

/** Pause / resume a taught task. Paused tasks stay saved (steps, corrections, record) but teach.run and teach.routine refuse them. */
export async function setTaughtDisabled(uid: string, chatId: string, o: { name: string; disabled: boolean }): Promise<string> {
  const { skill, doc } = await loadTaught(uid, chatId, o.name);
  await saveSkillServer(uid, chatId, {
    name: skill.name, description: skill.description, instructions: renderInstructions(doc),
    files: { ...(skill.files ?? {}), [STEPS_FILE]: stepsFile(doc) }, tags: skill.tags, trial: false,
    disabled: o.disabled === true,
  });
  return o.disabled
    ? `Paused "${skill.name}". It stays saved; I will not run it until you turn it back on (teach.enable).`
    : `"${skill.name}" is back on. Run it with teach.run.`;
}
