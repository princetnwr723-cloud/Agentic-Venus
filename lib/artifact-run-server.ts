// Server only. Runs an artifact's project (Next.js, Node / Python servers, Go, Rust, ...) or renders a video storyboard to MP4 in the
// owner's cloud computer (an E2B sandbox that only this owner can use), and reports how far it is. The pure planning is in lib/artifact-run.ts.
import { createHash, randomBytes } from "crypto";
import { e2bKeyOfUser } from "@/lib/e2b-key-server";
import { connect, createSandbox, exec } from "@/lib/e2b-server";
import { startJob, writeFiles, q } from "@/lib/sandbox-core";
import { PREVIEW_ROOT, RENDER_PORT, planRun, renderScript, runScript, safeProjectFiles, type RunPlan } from "@/lib/artifact-run";
import { VIDEO_RENDER_PY } from "@/lib/artifact-render";
import { parseVideoSpec, videoSeconds } from "@/lib/artifacts";

type Box = Awaited<ReturnType<typeof connect>>;
const OWNER_FILE = "/home/user/.venus-preview-owner";
const err = (message: string, status = 400) => Object.assign(new Error(message), { status });

const ownerTag = (uid: string) => createHash("sha256").update("venus-preview:" + uid).digest("hex").slice(0, 20);
const slug = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "artifact";
const okId = (s: unknown) => /^[A-Za-z0-9_-]{6,80}$/.test(String(s ?? ""));
const okJob = (s: unknown) => /^pv[a-z0-9]{6,20}$/.test(String(s ?? ""));
const clean = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");

/** The owner's own preview computer: the one the browser remembers when it is still theirs and alive, otherwise a new one. */
async function ownedBox(uid: string, sandboxId?: string): Promise<{ sb: Box; sandboxId: string; fresh: boolean }> {
  const tag = ownerTag(uid);
  const key = await e2bKeyOfUser(uid); // paid plan / owner: the platform's computer · Free: the person's own E2B key
  if (sandboxId && okId(sandboxId)) {
    try {
      const sb = await connect(key, sandboxId);
      const r = await exec(sb, `cat ${OWNER_FILE} 2>/dev/null`, 10_000);
      if (r.stdout.trim() === tag) return { sb, sandboxId, fresh: false };
    } catch { /* gone or not theirs: a new computer is made */ }
  }
  const made = await createSandbox(key, { provision: true });
  const sb = await connect(key, made.sandboxId);
  await exec(sb, `echo ${tag} > ${OWNER_FILE}`, 10_000);
  return { sb, sandboxId: made.sandboxId, fresh: true };
}

async function openBox(uid: string, sandboxId: unknown): Promise<Box> {
  if (!okId(sandboxId)) throw err("Missing computer.");
  const sb = await connect(await e2bKeyOfUser(uid), String(sandboxId)).catch(() => null);
  if (!sb) throw err("The preview computer is gone. Run it again.", 410);
  const r = await exec(sb, `cat ${OWNER_FILE} 2>/dev/null`, 10_000);
  if (r.stdout.trim() !== ownerTag(uid)) throw err("This computer is not yours.", 403);
  return sb;
}

function hostOf(sb: Box, port: number): string {
  const h = (sb as unknown as { getHost?: (p: number) => string }).getHost?.(port);
  if (!h) throw err("The computer could not give a web address.", 500);
  return `https://${h}`;
}

/** Stops whatever an earlier run of this artifact left running (its server process and the port). */
async function stopPrevious(sb: Box, key: string) {
  await exec(sb, `f=${PREVIEW_ROOT}/.${key}.job; if [ -f "$f" ]; then j=$(cat "$f"); [ -f /tmp/jobs/$j.pid ] && kill -- -$(cat /tmp/jobs/$j.pid) >/dev/null 2>&1; [ -f /tmp/jobs/$j.pid ] && kill $(cat /tmp/jobs/$j.pid) >/dev/null 2>&1; fi; true`, 12_000).catch(() => null);
}

export type StartResult = { sandboxId: string; jobId: string; mode: "web" | "cli"; label: string; port: number; command: string };

export async function startRun(uid: string, input: { sandboxId?: string; id: string; files: Array<{ path: string; content: string }>; force?: boolean }): Promise<StartResult> {
  const files = safeProjectFiles(Array.isArray(input.files) ? input.files.map((f) => ({ path: String(f?.path ?? ""), content: String(f?.content ?? "") })) : []);
  if (!files.length) throw err("There are no files to run.");
  const plan = planRun(files, { sandbox: Boolean(input.force) });
  if (plan.mode !== "web" && plan.mode !== "cli") throw err(plan.mode === "browser" ? "This project runs in the browser; no cloud computer is needed." : plan.why);
  const { sb, sandboxId } = await ownedBox(uid, input.sandboxId);
  const key = slug(input.id);
  const root = `${PREVIEW_ROOT}/${key}`;
  await stopPrevious(sb, key);
  await exec(sb, `rm -rf ${q(root)} && mkdir -p ${q(root)}`, 20_000);
  await writeFiles(sb, Object.fromEntries(files.map((f) => [`${root}/${f.path}`, f.content])));
  const jobId = "pv" + randomBytes(5).toString("hex");
  await exec(sb, `echo ${jobId} > ${PREVIEW_ROOT}/.${key}.job`, 8_000);
  await startJob(sb, jobId, runScript(plan, jobId, root));
  return { sandboxId, jobId, mode: plan.mode, label: plan.label, port: plan.mode === "web" ? plan.port : 0, command: plan.mode === "web" ? plan.start : plan.command };
}

export async function startRender(uid: string, input: { sandboxId?: string; id: string; content: string }): Promise<{ sandboxId: string; jobId: string; frames: number; seconds: number }> {
  const spec = parseVideoSpec(String(input.content ?? ""));
  if (!spec) throw err("The video storyboard is not valid.");
  const { sb, sandboxId } = await ownedBox(uid, input.sandboxId);
  const key = slug(input.id) + "-video";
  const root = `${PREVIEW_ROOT}/${key}`;
  await stopPrevious(sb, key);
  await exec(sb, `rm -rf ${q(root)} && mkdir -p ${q(root)}/out`, 20_000);
  await writeFiles(sb, { [`${root}/spec.json`]: JSON.stringify(spec), [`${root}/render.py`]: VIDEO_RENDER_PY });
  const jobId = "pv" + randomBytes(5).toString("hex");
  await exec(sb, `echo ${jobId} > ${PREVIEW_ROOT}/.${key}.job`, 8_000);
  await startJob(sb, jobId, renderScript(jobId, root));
  const seconds = videoSeconds(spec);
  return { sandboxId, jobId, frames: Math.max(1, Math.ceil(seconds * Math.min(30, spec.fps))), seconds };
}

export type StatusResult = { phase: string; exit: string; log: string; appLog: string; progress: string; url: string; up: boolean };

/** Reads the job's phase, output and (for a web app) whether its port answers. */
export async function runStatus(uid: string, input: { sandboxId?: string; jobId?: string; port?: number; mode?: string }): Promise<StatusResult> {
  if (!okJob(input.jobId)) throw err("Bad job.");
  const sb = await openBox(uid, input.sandboxId);
  const j = `/tmp/jobs/${input.jobId}`;
  const port = Math.round(Number(input.port) || 0);
  const probe = input.mode === "web" && port >= 1024 && port <= 65535 ? `echo "up=$(curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:${port}/ 2>/dev/null)"` : `echo up=`;
  const r = await exec(sb, `echo "phase=$(cat ${j}.phase 2>/dev/null)"; echo "exit=$(cat ${j}.exit 2>/dev/null)"; echo "progress=$(cat ${j}.progress 2>/dev/null)"; ${probe}; echo "---LOG"; tail -c 6000 ${j}.log 2>/dev/null; echo "---APP"; tail -c 3000 ${j}.app.log 2>/dev/null`, 20_000);
  const out = r.stdout;
  const iLog = out.indexOf("---LOG\n"), iApp = out.indexOf("---APP\n");
  const head = iLog >= 0 ? out.slice(0, iLog) : out;
  const get = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(head)?.[1]?.trim() ?? "";
  const phase = get("phase"), exit = get("exit"), upCode = get("up");
  const up = Boolean(upCode) && upCode !== "000";
  const log = clean(iLog >= 0 ? out.slice(iLog + 7, iApp >= 0 ? iApp : undefined) : "").trim();
  const appLog = clean(iApp >= 0 ? out.slice(iApp + 7) : "").trim();
  let url = "";
  if (input.mode === "web" && phase === "ready" && port) url = hostOf(sb, port);
  if (input.mode === "video" && phase === "ready") url = hostOf(sb, RENDER_PORT) + "/video.mp4";
  return { phase, exit, log, appLog, progress: get("progress"), url, up };
}

export async function stopRun(uid: string, input: { sandboxId?: string; jobId?: string; port?: number }): Promise<void> {
  if (!okJob(input.jobId)) throw err("Bad job.");
  const sb = await openBox(uid, input.sandboxId);
  const j = `/tmp/jobs/${input.jobId}`;
  await exec(sb, `[ -f ${j}.pid ] && { kill -- -$(cat ${j}.pid) >/dev/null 2>&1; kill $(cat ${j}.pid) >/dev/null 2>&1; }; echo stopped > ${j}.phase; true`, 15_000).catch(() => null);
}

export type { RunPlan };
