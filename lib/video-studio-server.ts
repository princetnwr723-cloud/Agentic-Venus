// Server only. The video studio inside the chat's own cloud computer (the "code" computer of the chat, the same one Venus Apps uses).
// It never decides anything creative: it writes the agent's files, runs the agent's commands as background jobs that survive a closed
// tab or a dead function, measures the result with ffprobe / ffmpeg, makes the contact sheet the agent looks at, and hands the file over.
// The pure part (command builders, checker, helper scripts) is lib/video-studio.ts and is tested without a network.
import { createHash, randomBytes } from "crypto";
import { exec } from "@/lib/e2b-server";
import { codeSandboxFor } from "@/lib/repo-server";
import { startJob, writeFiles, q, type Sb } from "@/lib/sandbox-core";
import { attachmentUrl, findAttachment, markReady, signAttachment } from "@/lib/attachments-server";
import { humanSize } from "@/lib/attachments";
import { browserControlViolation } from "@/lib/pc-guard";
import type { ToolCtx } from "@/lib/tools/types";
import * as V from "@/lib/video-studio";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const rand = () => randomBytes(4).toString("hex");
const clean = (t: string) => String(t ?? "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "").trim();
const tail = (t: string, n: number) => (t.length > n ? "…" + t.slice(-n) : t);

export type Studio = { sb: Sb; dir: string; project: string };

/** This chat's computer and the folder of one video project in it. */
export async function openStudio(ctx: ToolCtx, project?: unknown): Promise<Studio> {
  const { sb } = await codeSandboxFor(ctx.uid, ctx.chatId);
  const slug = V.projectSlug(project);
  const dir = `${V.STUDIO_WORK}/${slug}`;
  await exec(sb, `mkdir -p ${q(dir)}/out ${q(dir)}/audio`, 15_000);
  return { sb, dir, project: slug };
}

/* ---------------------------- preparing the computer ---------------------------- */

export type Prepared = { ready: boolean; jobId?: string; log?: string };

/** The helper scripts are always rewritten (they are tiny); the one-time installation only runs on a computer that lacks something. */
export async function prepare(sb: Sb, waitMs = 22_000): Promise<Prepared> {
  await writeFiles(sb, { [`${V.STUDIO_HOME}/capture.mjs`]: V.CAPTURE_MJS, [`${V.STUDIO_HOME}/framepipe.py`]: V.FRAMEPIPE_PY });
  const r = await exec(sb, `[ -f ${V.STUDIO_MARK} ] && echo ready || echo no; [ -f /tmp/jobs/vstudiosetup.log ] && [ ! -f /tmp/jobs/vstudiosetup.exit ] && echo running || echo idle`, 10_000);
  if (r.stdout.includes("ready")) return { ready: true };
  const jobId = "vstudiosetup";
  if (!r.stdout.includes("running")) await startJob(sb, jobId, V.STUDIO_SETUP);
  const w = await waitJob(sb, jobId, waitMs);
  const ok = await exec(sb, `[ -f ${V.STUDIO_MARK} ] && echo ready || echo no`, 10_000);
  return { ready: ok.stdout.includes("ready"), jobId, log: w.log };
}

/* ---------------------------- jobs ---------------------------- */

export type JobState = { jobId: string; known: boolean; done: boolean; exit?: number; log: string; seconds: number };

export async function waitJob(sb: Sb, jobId: string, waitMs: number): Promise<JobState> {
  if (!/^[a-z0-9]+$/.test(jobId)) throw new Error("Bad job id.");
  const deadline = Date.now() + clamp(waitMs, 500, 28_000);
  for (;;) {
    const r = await exec(sb, `[ -f /tmp/jobs/${jobId}.sh ] && echo known || echo unknown; cat /tmp/jobs/${jobId}.exit 2>/dev/null; echo @@VS@@; tail -c 4500 /tmp/jobs/${jobId}.log 2>/dev/null; echo @@VS@@; cat /tmp/jobs/${jobId}.start 2>/dev/null; date +%s`, 15_000);
    const parts = r.stdout.split("@@VS@@\n"); // a marker the job's own output will not contain
    const head = (parts[0] ?? "").trim().split("\n");
    const known = head[0] === "known";
    const exitStr = (head[1] ?? "").trim();
    const nums = (parts[2] ?? "").trim().split("\n").map(Number).filter((x) => Number.isFinite(x));
    const seconds = nums.length >= 2 ? Math.max(0, nums[nums.length - 1] - nums[0]) : 0;
    const done = exitStr !== "";
    if (!known) return { jobId, known: false, done: true, exit: 127, log: "No job with this id in this computer (it may belong to another chat, or the computer was reset).", seconds: 0 };
    if (done || Date.now() >= deadline) return { jobId, known, done, exit: done ? Number(exitStr) : undefined, log: clean(parts[1] ?? ""), seconds };
    await sleep(2000);
  }
}

export async function stopJob(sb: Sb, jobId: string): Promise<void> {
  if (!/^[a-z0-9]+$/.test(jobId)) throw new Error("Bad job id.");
  // Bracketed pattern: a plain pkill -f '/tmp/jobs/<id>' also matches this stopping
  // shell's own command line and kills it before it can write the exit file.
  const bracketed = `/tmp/jobs/[${jobId[0]}]${jobId.slice(1)}`;
  await exec(sb, `pkill -TERM -f '${bracketed}' ; sleep 0.4; pkill -KILL -f '${bracketed}' ; [ -f /tmp/jobs/${jobId}.exit ] || echo 130 > /tmp/jobs/${jobId}.exit; true`, 12_000);
}

/** A shell command of the agent, run inside the project folder as a background job with a time limit. */
export async function runJob(sb: Sb, dir: string, command: string, timeoutSec: number): Promise<string> {
  const blocked = browserControlViolation(command) || V.commandViolation(command);
  if (blocked) throw new Error(blocked);
  return startChecked(sb, dir, command, timeoutSec);
}

/** Same, for commands the studio built itself (they never pass through the agent's text, so the guard does not apply). */
export async function startChecked(sb: Sb, dir: string, command: string, timeoutSec: number): Promise<string> {
  const secs = clamp(Math.round(timeoutSec) || V.DEFAULT_RUN_SECONDS, 10, V.MAX_RUN_SECONDS);
  const jobId = "vj" + rand();
  await writeFiles(sb, { [`/tmp/jobs/${jobId}.cmd.sh`]: command.replace(/\r/g, "") + "\n" });
  const script =
    `cd ${q(dir)} || exit 1\n` +
    `export STUDIO=${V.STUDIO_HOME} PROJECT=${q(dir)} PYTHONUNBUFFERED=1\n` +
    `date +%s > /tmp/jobs/${jobId}.start\n` +
    `timeout -k 10 ${secs} bash /tmp/jobs/${jobId}.cmd.sh\n` +
    `code=$?\n` +
    `[ $code -eq 124 ] && echo "[studio] STOPPED: the job reached its time limit of ${secs} s. Render in parts (from / to), lower the fps or use quality fast."\n` +
    `exit $code\n`;
  await startJob(sb, jobId, script);
  return jobId;
}

export function describeJob(s: JobState, what: string): string {
  const log = tail(s.log, 3500);
  if (!s.known) return s.log;
  if (!s.done) return `${what} is still running (${s.seconds} s so far). Job id: ${s.jobId}. Call video.status {"job_id":"${s.jobId}"} to wait for it; do not start it again.${log ? `\nLatest output:\n${log}` : ""}`;
  if (s.exit === 0) return `${what} finished (exit 0, ${s.seconds} s).${log ? `\n${log}` : ""}`;
  return `${what} FAILED (exit ${s.exit}, ${s.seconds} s). Read the output, fix the cause and run it again.${log ? `\n${log}` : ""}`;
}

/* ---------------------------- measuring ---------------------------- */

export async function probeFile(sb: Sb, file: string): Promise<V.Probe | null> {
  const r = await exec(sb, V.probeCmd(file), 40_000);
  return r.exitCode === 0 ? V.parseProbe(r.stdout) : null;
}

export async function checkFile(sb: Sb, file: string, expect: V.Expect): Promise<{ probe: V.Probe | null; analysis: V.Analysis | null; verdict: ReturnType<typeof V.judge>; report: string }> {
  const probe = await probeFile(sb, file);
  let analysis: V.Analysis | null = null;
  if (probe?.hasVideo) {
    const r = await exec(sb, V.analyzeCmd(file, probe.hasAudio), 170_000);
    analysis = V.parseAnalysis(r.stdout + "\n" + r.stderr, probe.durationSec);
  }
  const verdict = V.judge(probe, analysis, expect);
  return { probe, analysis, verdict, report: V.formatReport(probe, analysis, verdict) };
}

/** The picture the agent looks at: a contact sheet of a video (or one picture), as a small JPEG in base64. */
export async function lookAt(sb: Sb, file: string, frames: number): Promise<{ b64: string; bytes: number; times: number[]; cols: number; isImage: boolean }> {
  const isImage = /\.(png|jpe?g|webp)$/i.test(file);
  const out = `/tmp/jobs/look-${rand()}.jpg`;
  let times: number[] = [], cols = 1;
  if (isImage) {
    const r = await exec(sb, V.stillCmd(file, out, 1600), 40_000);
    if (r.exitCode !== 0) throw new Error("The picture could not be read: " + clean(r.stderr).slice(0, 300));
  } else {
    const p = await probeFile(sb, file);
    if (!p || !p.hasVideo) throw new Error("This file has no video picture to look at.");
    for (const [w, qual] of [[480, 4], [320, 9]] as const) {
      const s = V.sheetCmd(file, out, p.durationSec, { count: frames, tileWidth: w, quality: qual });
      times = s.plan.times; cols = s.plan.cols;
      const r = await exec(sb, s.cmd, 90_000);
      if (r.exitCode !== 0) throw new Error("The frames could not be taken: " + clean(r.stderr).slice(0, 300));
      const sz = Number((await exec(sb, `stat -c %s ${q(out)}`, 10_000)).stdout.trim()) || 0;
      if (sz > 0 && sz <= 700_000) break;
    }
  }
  const b = await exec(sb, `base64 -w0 ${q(out)}; rm -f ${q(out)}`, 40_000);
  const b64 = b.stdout.trim();
  if (b64.length < 200) throw new Error("The picture came out empty.");
  return { b64, bytes: Math.round((b64.length * 3) / 4), times, cols, isImage };
}

/* ---------------------------- handing the file over ---------------------------- */

const MAX_BYTES = 450 * 1024 * 1024;

export type Delivered = { text: string } | { pending: string };

/**
 * Makes sure the file plays everywhere (a re-encode only when it has to, otherwise just the index moved to the front), uploads it from the
 * computer straight to private storage and returns the chat message with the link. A long conversion runs as a job: call again to finish.
 */
export async function deliver(ctx: ToolCtx, st: Studio, rel: string, wanted?: string): Promise<Delivered> {
  const { sb, dir } = st;
  const src = V.readablePath(dir, rel);
  const p0 = await probeFile(sb, src);
  const verdict = V.judge(p0, null, {});
  if (!verdict.ok || !p0) throw new Error("This file cannot be handed over yet:\n" + verdict.issues.filter((i) => i.level === "error").map((i) => `- ${i.text} → ${i.fix}`).join("\n"));
  const plan = V.compatPlan(p0);
  const key = createHash("md5").update(src).digest("hex").slice(0, 8);
  const send = `${dir}/out/.send-${key}.mp4`;
  const part = `${dir}/out/.send-${key}.part.mp4`; // written first, moved into place only when ffmpeg succeeded: a killed job never leaves a half file that looks ready
  const jobId = "vsend" + key;

  const fresh = async () => (await exec(sb, `[ -s ${q(send)} ] && [ ${q(send)} -nt ${q(src)} ] && echo yes || echo no`, 10_000)).stdout.includes("yes");
  let notes: string[] = [];
  if (!(await fresh())) {
    if (plan.reencode) {
      const running = (await exec(sb, `[ -f /tmp/jobs/${jobId}.sh ] && [ ! -f /tmp/jobs/${jobId}.exit ] && echo yes || echo no`, 10_000)).stdout.includes("yes");
      if (!running) {
        const cmd = `${V.finalizeCmd({ video: src, out: part, durationSec: p0.durationSec, hasAudioInVideo: p0.hasAudio })} && mv -f ${q(part)} ${q(send)}`;
        await writeFiles(sb, { [`/tmp/jobs/${jobId}.cmd.sh`]: cmd + "\n" });
        await startJob(sb, jobId, `cd ${q(dir)} || exit 1\ndate +%s > /tmp/jobs/${jobId}.start\ntimeout -k 10 1800 bash /tmp/jobs/${jobId}.cmd.sh\n`);
      }
      const w = await waitJob(sb, jobId, 24_000);
      if (!w.done) return { pending: `The file is being converted so that it plays on every phone and app (${plan.reasons.join(", ")}). It takes a moment: call video.deliver again with the same path.` };
      if (w.exit !== 0) throw new Error("The conversion failed: " + tail(w.log, 600));
      notes.push(`converted to H.264 + AAC (${plan.reasons.join(", ")})`);
    } else {
      const r = await exec(sb, `${V.faststartCmd(src, part)} && mv -f ${q(part)} ${q(send)}`, 170_000);
      if (r.exitCode !== 0) throw new Error("Preparing the file failed: " + clean(r.stderr).slice(0, 400));
    }
  } else if (plan.reencode) notes.push(`converted to H.264 + AAC (${plan.reasons.join(", ")})`);

  const p = await probeFile(sb, send);
  if (!p || !p.hasVideo || p.durationSec < 0.5) throw new Error("The prepared file is not a valid video. Render it again.");
  if (!p.hasAudio) notes.push("no sound track");
  const size = Number((await exec(sb, `stat -c %s ${q(send)}`, 10_000)).stdout.trim()) || 0;
  if (size < 1000) throw new Error("The prepared file is empty.");
  if (size > MAX_BYTES) throw new Error(`The video is ${Math.round(size / 1048576)} MB; the limit is ${Math.round(MAX_BYTES / 1048576)} MB. Render it with a higher crf (22-26) or a smaller size.`);

  const base = (String(wanted || "").trim() || src.split("/").pop() || "video.mp4").replace(/[\\/]/g, "_");
  const name = /\.mp4$/i.test(base) ? base : base.replace(/\.[A-Za-z0-9]{1,5}$/, "") + ".mp4";
  const sg = await signAttachment(ctx.uid, ctx.chatId, { name, size, mime: "video/mp4" });
  const up = await exec(sb, `curl -sS -o /dev/null -w '%{http_code}' --max-time 170 -X PUT ${q(sg.uploadUrl)} -H 'Content-Type: video/mp4' -H 'x-upsert: true' --data-binary @${q(send)}`, 180_000);
  const code = up.stdout.trim();
  if (!/^2\d\d$/.test(code)) throw new Error(`Saving the video failed (HTTP ${code || "?"}${up.stderr ? ", " + clean(up.stderr).slice(0, 120) : ""}).`);
  await markReady(ctx.uid, ctx.chatId, sg.id);
  const doc = await findAttachment(ctx.uid, ctx.chatId, sg.id);
  if (!doc) throw new Error("The video was saved but could not be found again.");
  const facts = `${p.width}x${p.height}, ${Math.round(p.durationSec * 10) / 10} s, ${Math.round(p.fps)} fps, ${humanSize(size)}`;
  return {
    text: `📎 ${doc.name} (${facts}): ${await attachmentUrl(doc)}${notes.length ? `\nNote: ${notes.join("; ")}.` : ""}\n` +
      `The chat shows this video to the owner as a file card by itself. Put the link above on its own line in your reply, exactly as given, then one or two sentences: length, what is in it, what you assumed. The file is saved in this chat for good, so never say that the link expires. To post it: social.post_video with video_id ${doc.id}.`,
  };
}
