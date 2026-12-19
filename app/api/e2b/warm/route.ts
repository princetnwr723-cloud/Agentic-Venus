import { NextResponse } from "next/server";
import { connect } from "@/lib/e2b-server";
import { readBody, requestStatus } from "@/lib/request";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * Pre-warm an existing computer when the dashboard opens, so the first task/screen
 * does not pay the resume latency. connect() alone resumes a paused sandbox and
 * extends its idle timeout (E2B_IDLE_MINUTES, default 60m) — it does NOT start the
 * screen stream. Honest cost note: that extension means the computer stays awake
 * (and billable) for up to that idle window even if no task follows, so the client
 * calls this only once per sandbox, only for a chat that already has a computer.
 */
export async function POST(req: Request) {
  try {
    const { apiKey, sandboxId } = await readBody(req);
    if (!sandboxId) {
      return NextResponse.json({ error: "Missing sandbox id." }, { status: 400 });
    }
    await connect(apiKey, sandboxId);
    return NextResponse.json({ ok: true, warm: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not warm the computer.";
    return NextResponse.json({ error: message }, { status: requestStatus(err) });
  }
}
