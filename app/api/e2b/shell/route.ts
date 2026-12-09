import { NextResponse } from "next/server";
import { connect, exec, shellCheck, shellStart } from "@/lib/e2b-server";
import { readBody, requestStatus } from "@/lib/request";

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
      if (action === "stop") {
        const sb = await connect(String(e2bKey), String(sandboxId));
        await exec(sb, `pkill -TERM -f '/tmp/jobs/${jobId}' ; sleep 0.3; pkill -KILL -f '/tmp/jobs/${jobId}' ; [ -f /tmp/jobs/${jobId}.exit ] || echo 130 > /tmp/jobs/${jobId}.exit; true`, 10_000);
      }
      const r = await shellCheck(String(e2bKey), String(sandboxId), jobId, action === "stop" ? 1_000 : waitMs);
      return NextResponse.json({ jobId: r.jobId, done: r.done, exitCode: r.exitCode, output: r.output });
    }

    if (!String(command ?? "").trim()) return NextResponse.json({ error: "Missing command." }, { status: 400 });
    const r = await shellStart(String(e2bKey), String(sandboxId), String(command), waitMs);
    return NextResponse.json({ jobId: r.jobId, done: r.done, exitCode: r.exitCode, output: r.output });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Shell failed." }, { status: requestStatus(err) });
  }
}
