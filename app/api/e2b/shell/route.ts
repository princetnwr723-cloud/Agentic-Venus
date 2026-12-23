import { NextResponse } from "next/server";
import { shellCheck, shellStart, shellStop } from "@/lib/e2b-server";
import { assertPaidAccess } from "@/lib/paid-access-server";
import { readBody, requestStatus, publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// The Terminal tab. Start a command, then ask again (check) until it is done, or stop it.
// Commands that try to drive the browser are refused inside shellStart (lib/pc-guard.ts).
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const { e2bKey, sandboxId, command } = body;
    const action = String(body.action || "start");
    const waitMs = Number.isFinite(Number(body.waitMs)) ? Number(body.waitMs) : undefined;
    if (!sandboxId) return NextResponse.json({ error: "Missing computer." }, { status: 400 });

    if (action === "check" || action === "stop") {
      const jobId = String(body.jobId || "");
      if (!/^j[a-z0-9]+$/.test(jobId)) return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
      const r = action === "stop"
        ? await shellStop(String(e2bKey), String(sandboxId), jobId)
        : await shellCheck(String(e2bKey), String(sandboxId), jobId, waitMs);
      return NextResponse.json({ jobId: r.jobId, done: r.done, exitCode: r.exitCode, output: r.output });
    }

    if (!String(command ?? "").trim()) return NextResponse.json({ error: "Missing command." }, { status: 400 });
    await assertPaidAccess(String(body.uid || "")); // trial-only: cloud shell needs a plan/trial (check/stop stay open)
    const r = await shellStart(String(e2bKey), String(sandboxId), String(command), waitMs);
    return NextResponse.json({ jobId: r.jobId, done: r.done, exitCode: r.exitCode, output: r.output });
  } catch (err) {
    return NextResponse.json({ error: publicError(err, "Shell failed.") }, { status: requestStatus(err) });
  }
}
