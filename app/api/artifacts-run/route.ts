// Runs an artifact's project in the owner's cloud computer for the Preview tab (Next.js, Node / Python servers, Go, Rust, ...) and renders
// video artifacts to MP4 frame by frame. Actions: start | status | stop | render. The planning is pure (lib/artifact-run.ts).
import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { runStatus, startRender, startRun, stopRun } from "@/lib/artifact-run-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

export async function POST(req: Request) {
  try {
    const body = await readBody(req, { maxBytes: 2_000_000 });
    const uid = String(body.uid);
    const sandboxId = typeof body.sandboxId === "string" ? body.sandboxId : undefined;
    switch (String(body.action || "")) {
      case "start":
        return NextResponse.json(await startRun(uid, { sandboxId, id: String(body.id || "artifact"), files: body.files, force: Boolean(body.force) }));
      case "render":
        return NextResponse.json(await startRender(uid, { sandboxId, id: String(body.id || "video"), content: String(body.content || "") }));
      case "status":
        return NextResponse.json(await runStatus(uid, { sandboxId, jobId: String(body.jobId || ""), port: Number(body.port) || 0, mode: String(body.mode || "") }));
      case "stop":
        await stopRun(uid, { sandboxId, jobId: String(body.jobId || "") });
        return NextResponse.json({ ok: true });
      default:
        return fail("Unknown action.");
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : "The cloud computer failed.";
    return fail(m, (e as { status?: number })?.status ?? requestStatus(e));
  }
}
