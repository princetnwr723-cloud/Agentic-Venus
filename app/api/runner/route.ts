import { NextResponse } from "next/server";
import { connect } from "@/lib/e2b-server";
import { readBody, requestStatus } from "@/lib/request";
import { BusyError, runnerStatus, stopRunner } from "@/lib/runner-server";
import { answerPcJob, redirectPcJob, startPcJob } from "@/lib/pc-runner-server";
import { assertPcAllowed, listOpenPcJobs, openPcJob, pcExhausted, settlePcJob, touchPcSeen } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (m: string, s = 500) => NextResponse.json({ error: m }, { status: s });

/** Long-task resume checkpoint, rebuilt from plain fields and carried to the runner inside the
 *  context (the runner parses the marker and strips it from what the model sees). */
function checkpointMarker(c: unknown): string {
  const x = c as { actions?: unknown; url?: unknown; notes?: unknown; completed?: unknown; lastObservation?: unknown; at?: unknown } | null;
  if (!x || typeof x !== "object") return "";
  const lines = (v: unknown) => (Array.isArray(v) ? v.slice(-8).map((n) => String(n).slice(0, 160)) : []);
  const cp = {
    v: 1, at: Number(x.at) || Date.now(), actions: Math.max(0, Math.floor(Number(x.actions)) || 0),
    url: String(x.url ?? "").slice(0, 300), notes: lines(x.notes), completed: lines(x.completed),
    lastObservation: String(x.lastObservation ?? "").slice(0, 400),
  };
  if (!cp.notes.length && !cp.completed.length) return "";
  return `[VENUS-CHECKPOINT]${JSON.stringify(cp)}[/VENUS-CHECKPOINT]`;
}
type Sb = Awaited<ReturnType<typeof connect>>;

/** Called on every status poll of a computer-agent job (ids start with "p"): counts its time, and stops it when the plan's time is used up. */
async function meterPc(uid: string, sb: Sb, jobId: string, status: string, updatedAt?: number) {
  try {
    if (status === "running") {
      await touchPcSeen(uid, jobId);
      if (await pcExhausted(uid)) await stopRunner(sb, jobId).catch(() => {});
    } else {
      await settlePcJob(uid, jobId, updatedAt || Date.now());
    }
  } catch { /* metering must never break the job view */ }
}

/** Before a new job: close earlier jobs that already ended (for example the tab was closed), so their time is counted. */
async function reconcilePc(uid: string, e2bKey: string, current: Sb, currentId: string) {
  const open = await listOpenPcJobs(uid);
  for (const [jobId, o] of Object.entries(open)) {
    try {
      const sb = o.sandboxId === currentId ? current : await connect(e2bKey, o.sandboxId);
      const st = await runnerStatus(sb, jobId, 0);
      if (st.state.status === "running") await touchPcSeen(uid, jobId);
      else await settlePcJob(uid, jobId, st.state.updatedAt || o.seen);
    } catch {
      await settlePcJob(uid, jobId, o.seen); // its computer is gone
    }
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "");
    const e2bKey = String(body.e2bKey || "");
    const sandboxId = String(body.sandboxId || "");
    if (!sandboxId) return fail("This chat has no computer yet.", 400);
    const sb = await connect(e2bKey, sandboxId); // also wakes a paused computer and extends its life

    switch (action) {
      case "pcstart": {
        const provider = String(body.provider || "");
        const model = String(body.model || "");
        const apiKey = String(body.apiKey || "");
        const task = String(body.task || "").trim();
        if (!provider || !model || !apiKey || !task) return fail("Provider, model, key and task are required.", 400);

        // plan limit: computer-agent time (blocks with HTTP 402 when this window's time is used up)
        await reconcilePc(uid, e2bKey, sb, sandboxId);
        await assertPcAllowed(uid);

        try {
          const r = await startPcJob(sb, {
            uid, chatId: String(body.chatId || ""), task, provider, model, apiKey, appUrl: String(body.appUrl || ""),
            // checkpoint marker first: the server caps context length, and the marker must survive the cut
            context: [checkpointMarker(body.checkpoint), typeof body.context === "string" ? body.context : ""].filter(Boolean).join("\n\n") || undefined,
            maxSteps: Number(body.maxSteps) || undefined, proof: body.proof !== false,
            session: body.session, healSnapshot: typeof body.healSnapshot === "string" ? body.healSnapshot : undefined,
            startUrl: typeof body.startUrl === "string" ? body.startUrl : undefined,
            contract: body.contract,
          });
          await openPcJob(uid, r.jobId, sandboxId);
          return NextResponse.json(r);
        } catch (e) {
          if (e instanceof BusyError) return fail(e.message, 409);
          throw e;
        }
      }
      case "redirect":
        await redirectPcJob(sb, String(body.jobId || ""), String(body.text || ""));
        return NextResponse.json({ ok: true });
      case "answer":
        await answerPcJob(sb, String(body.jobId || ""), String(body.qid || ""), body.reply);
        return NextResponse.json({ ok: true });
      case "status": {
        const jobId = String(body.jobId || "");
        const r = await runnerStatus(sb, jobId, Number(body.offset) || 0);
        if (jobId.startsWith("p")) await meterPc(uid, sb, jobId, r.state.status, r.state.updatedAt);
        return NextResponse.json(r);
      }
      case "stop":
        await stopRunner(sb, String(body.jobId || ""));
        return NextResponse.json({ ok: true });
      default:
        return fail("Unknown action.", 400);
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Runner request failed.", requestStatus(err));
  }
}
