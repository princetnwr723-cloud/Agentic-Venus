import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { enforceUserLimit, publicError } from "@/lib/request";
import { looksLikeClaudeToken } from "@/lib/plan-engine-core";
import { connectClaudePlan, disconnectPlan, finishCodexSignIn, planStatus, runPlanCommand, startCodexSignIn } from "@/lib/plan-engine-server";
import { assertPaidAccess } from "@/lib/paid-access-server";

export const runtime = "nodejs";
export const maxDuration = 300;
const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

// Plan engine: connect Claude Pro/Max or ChatGPT Plus/Pro, run coworker commands on the plan.
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = await authFromRequest(req, body?.uid);
    enforceUserLimit(req, auth.uid);
    switch (String(body?.action || "")) {
      case "status": return NextResponse.json(await planStatus(auth.uid));
      case "connect-claude": {
        if (auth.job) return fail("Background jobs cannot change plan sign-in.", 403);
        const token = String(body?.token ?? "");
        if (!looksLikeClaudeToken(token)) return fail("That does not look like a Claude setup token. Run `claude setup-token` on your computer and paste the token it prints.");
        return NextResponse.json(await connectClaudePlan(auth.uid, token));
      }
      case "codex-start": {
        if (auth.job) return fail("Background jobs cannot change plan sign-in.", 403);
        return NextResponse.json(await startCodexSignIn(auth.uid));
      }
      case "codex-finish": return NextResponse.json(await finishCodexSignIn(auth.uid, String(body?.jobId ?? "")));
      case "disconnect": return NextResponse.json(await disconnectPlan(auth.uid, body?.engine === "chatgpt-plan" ? "chatgpt-plan" : "claude-plan"));
      case "run": {
        await assertPaidAccess(auth.uid); // trial-only: running on your AI plan still needs an AgenticVenus plan/trial
        const engine = body?.engine === "chatgpt-plan" ? "chatgpt-plan" : "claude-plan";
        const r = await runPlanCommand(auth.uid, engine, String(body?.prompt ?? "").slice(0, 24_000), { model: body?.model ? String(body.model) : undefined });
        return NextResponse.json({ text: r.text, events: r.events.slice(-60), sessionId: r.sessionId ?? null });
      }
      default: return fail("Unknown action.");
    }
  } catch (err) {
    const status = (err as { status?: number })?.status;
    return fail(publicError(err, "Plan engine failed."), typeof status === "number" ? status : 400);
  }
}
