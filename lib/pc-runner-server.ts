// Server-only. Installs and starts the background PC agent inside a computer.
import { exec } from "@/lib/e2b-server";
import { writeFiles, type Sb } from "@/lib/sandbox-core";
import { BusyError, RDIR, runnerStatus } from "@/lib/runner-server";
import { PC_RUNNER_SOURCE, PC_RUNNER_VERSION } from "@/lib/pc-runner-script";
import { PC_ENSURE_SOURCE, PC_ENSURE_VERSION, PC_ENSURE_WRAPPER } from "@/lib/pc-ensure-script";
import { PC_TOOLBELT_PROMPT } from "@/lib/pc-toolbelt";
import { signJob } from "@/lib/job-token";
import { clampMaxSteps } from "@/lib/browser-stability-core";
import { localeFor, type LocaleInfo } from "@/lib/handoff-core";

const wsId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "");

/** The runner and its tool installer (ensure.mjs) always travel together, so they share one version stamp. */
const RUNNER_STAMP = `${PC_RUNNER_VERSION}-e${PC_ENSURE_VERSION}`;

async function installPcRunner(sb: Sb) {
  const v = await exec(sb, `cat ${RDIR}/.pcversion 2>/dev/null`, 8_000);
  if (v.stdout.trim() === RUNNER_STAMP) return;
  await writeFiles(sb, {
    [`${RDIR}/ensure.mjs`]: PC_ENSURE_SOURCE,
    [`${RDIR}/pc-runner.mjs`]: PC_RUNNER_SOURCE,
    // "venus-ensure ffmpeg" works in any shell on this computer (the agent's shell, the terminal tab)
    "/home/user/.local/bin/venus-ensure": PC_ENSURE_WRAPPER,
    [`${RDIR}/.pcversion`]: RUNNER_STAMP,
  });
  await exec(sb, "chmod +x /home/user/.local/bin/venus-ensure; mkdir -p /home/user/.venus", 8_000);
}

/** The contract is re-built here from plain numbers/words, so nothing odd from the browser reaches the sandbox. */
function cleanContract(c: unknown): { kind: "list"; quota: number; item: string; verify: string } | null {
  const x = c as { kind?: string; quota?: unknown; item?: unknown; verify?: unknown } | null;
  if (!x || x.kind !== "list") return null;
  const quota = Math.min(300, Math.max(1, Math.floor(Number(x.quota)) || 0));
  if (!quota) return null;
  return { kind: "list", quota, item: String(x.item ?? "item").replace(/[^\w -]/g, "").slice(0, 30), verify: ["leads", "facts", "urls"].includes(String(x.verify)) ? String(x.verify) : "urls" };
}

export async function startPcJob(
  sb: Sb,
  o: {
    uid: string; chatId: string; task: string; provider: string; model: string; apiKey: string; appUrl: string;
    context?: string; maxSteps?: number; proof?: boolean; session?: unknown; healSnapshot?: string; startUrl?: string; contract?: unknown; locale?: Partial<LocaleInfo> | { locale?: string; timeZone?: string; country?: string };
  }
): Promise<{ jobId: string }> {
  const chat = wsId(o.chatId);
  if (!chat) throw new Error("Bad chat id.");
  if (!/^https?:\/\//i.test(o.appUrl)) throw new Error("appUrl is missing.");

  const act = await exec(sb, `cat ${RDIR}/active-pc-${chat} 2>/dev/null`, 8_000);
  const prev = act.stdout.trim();
  if (/^[a-z0-9]{4,24}$/.test(prev)) {
    const s = await runnerStatus(sb, prev, 0).catch(() => null);
    if (s && s.state.status === "running") throw new BusyError("This computer already has a background task running. Wait for it or stop it first.");
  }

  await installPcRunner(sb);
  const jobId = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const dir = `${RDIR}/jobs/${jobId}`;
  await writeFiles(sb, {
    [`${dir}/job.json`]: JSON.stringify({
      jobId, instruction: o.task.slice(0, 9000), provider: o.provider, model: o.model, appUrl: o.appUrl,
      token: signJob(o.uid, o.chatId, jobId), context: (PC_TOOLBELT_PROMPT + "\n\n" + (o.context ?? "")).slice(0, 9600),
      // Clamped server-side too: no caller can reintroduce the unlimited loop.
      maxSteps: clampMaxSteps(o.maxSteps, o.task, (cleanContract(o.contract)?.quota ?? 0)),
      locale: localeFor(o.locale ?? {}),
      proof: o.proof === true,
      session: o.session ?? null, healSnapshot: o.healSnapshot?.slice(0, 6000), startUrl: o.startUrl,
      contract: cleanContract(o.contract),
    }),
    [`${dir}/key`]: o.apiKey,
  });
  const r = await exec(
    sb,
    `chmod 600 ${dir}/key && cd ${RDIR} && (setsid nohup bash -lc 'cd ${RDIR} && node pc-runner.mjs ${jobId} > jobs/${jobId}/runner.log 2>&1; echo $? > jobs/${jobId}/exit' >/dev/null 2>&1 &) ; echo ${jobId} > active-pc-${chat}; echo started`,
    20_000
  );
  if (!r.stdout.includes("started")) throw new Error("Could not start the background agent: " + (r.stderr || r.stdout).slice(0, 200));
  return { jobId };
}

export async function answerPcJob(sb: Sb, jobId: string, qid: string, reply: unknown) {
  if (!/^[a-z0-9]{4,24}$/.test(jobId) || !/^q\d{1,4}$/.test(qid)) throw new Error("Bad id.");
  await writeFiles(sb, { [`${RDIR}/jobs/${jobId}/answers/${qid}.json`]: JSON.stringify(reply ?? {}) });
}

/** Mid-task redirect: the running PC agent polls redirect.txt between steps and folds the message into its next step. */
export async function redirectPcJob(sb: Sb, jobId: string, text: string) {
  if (!/^[a-z0-9]{4,24}$/.test(jobId)) throw new Error("Bad id.");
  const clean = String(text ?? "").trim().slice(0, 2000);
  if (!clean) throw new Error("Redirect message is empty.");
  await writeFiles(sb, { [`${RDIR}/jobs/${jobId}/redirect.txt`]: clean });
}