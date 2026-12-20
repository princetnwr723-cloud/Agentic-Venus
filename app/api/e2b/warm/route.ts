import { NextResponse } from "next/server";
import { browserHealth, connect, ensureBrowserOnly, SANDBOX_IDLE_MINUTES } from "@/lib/e2b-server";
import { codeState, startCodeSetup } from "@/lib/sandbox-core";
import { isLocalSandboxId } from "@/lib/local-relay-core";
import { readBody, requestStatus } from "@/lib/request";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * Pre-warm the saved browser when the dashboard opens: connect() resumes the paused
 * sandbox (about a second, tabs and logins intact) so the first task starts at once.
 * Credits: a paused browser is free; while awake it bills per second, and it
 * auto-pauses again after the idle window, so warming costs at most that window.
 */
export async function POST(req: Request) {
  try {
    const { apiKey, sandboxId } = await readBody(req);
    if (!sandboxId) return NextResponse.json({ error: "Missing browser id." }, { status: 400 });
    const health = await browserHealth(apiKey, sandboxId);
    // Pre-warm the setup too: if this browser was never set up, its fast core (Node + Chrome)
    // installs in the background while the user is still typing, so the first task does not wait.
    let setup = "ready";
    let chrome = health.chrome;
    if (!isLocalSandboxId(sandboxId)) {
      try {
        const sb = await connect(apiKey, sandboxId);
        // Chrome down (crashed while paused, watchdog dead): warming must actually bring
        // the browser back, not just report chrome:false and mark the sandbox warmed.
        if (!chrome) { await ensureBrowserOnly(sb); chrome = true; }
        const st = await codeState(sb);
        setup = st.state;
        if (st.state === "none") { await startCodeSetup(sb); setup = "installing"; }
      } catch { /* warming is best-effort */ }
    }
    return NextResponse.json({ ok: true, warm: true, state: "Awake", chrome, resumeMs: health.ms, idlePauseMinutes: SANDBOX_IDLE_MINUTES, pausedIsFree: true, setup });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not wake the browser.";
    return NextResponse.json({ error: message }, { status: requestStatus(err) });
  }
}
