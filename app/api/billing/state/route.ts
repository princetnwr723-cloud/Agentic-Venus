import { NextResponse } from "next/server";
import { requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { billingSummary, logEvent, syncFromPaddle } from "@/lib/billing-server";
import { ensureTrialVariantsAuto } from "@/lib/whop-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const autoSync = new Map<string, number>();

export async function POST(req: Request) {
  try {
    // Resolve the actual signed-in user from the
    // verified Firebase ID token.
    const { uid } = await authFromRequest(req);
    ensureTrialVariantsAuto(); // pricing path: trial variants ready before checkout, never blocks

    // { "sync": true } = "I paid, please look at Paddle now". It rescues payments whose ping was missed.
    const body = (await req.json().catch(() => ({}))) as { sync?: unknown };
    let syncNote = "";
    if (body && body.sync === true && !process.env.PADDLE_API_KEY) {
      // Whop is the payment provider: purchases switch on by themselves when the signed
      // Whop webhook confirms them, usually within a minute. Nothing to look up by email.
      syncNote = "Payments switch on automatically once Whop confirms them, usually within a minute. If yours has not, wait a moment and check again; your plan is never lost.";
    } else if (body && body.sync === true) {
      try {
        syncNote = (await syncFromPaddle(uid)).note;
      } catch (e) {
        syncNote = e instanceof Error ? e.message.slice(0, 200) : "Could not check Paddle.";
        await logEvent("sync_error", { uid, message: syncNote });
      }
    }

    let summary = await billingSummary(uid);

    // Paid but the account still shows the Free plan? The Paddle webhook can be late or lost: look at Paddle ourselves (at most every 30 s).
    if (summary.access === "free" && !syncNote && process.env.PADDLE_API_KEY) {
      const last = autoSync.get(uid) ?? 0;
      if (Date.now() - last > 30_000) {
        autoSync.set(uid, Date.now());
        if (autoSync.size > 500) autoSync.clear();
        try { const r = await syncFromPaddle(uid); if (r.plan) summary = await billingSummary(uid); } catch { /* the next poll tries again */ }
      }
    }

    return NextResponse.json(syncNote ? { ...summary, syncNote } : summary, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error
            ? e.message
            : "Could not load the plan.",
      },
      {
        status: requestStatus(e),
      }
    );
  }
}