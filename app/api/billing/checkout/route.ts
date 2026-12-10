
import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import {
  createPaddleCheckout,
  paddleClientConfig,
} from "@/lib/billing-server";
import { COMING_SOON_TEXT, isPaid, paidPlansOpen, type PlanId } from "@/lib/plans";

export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(req: Request) {
  try {
    const b = await readBody(req, {
      maxBytes: 4 * 1024,
    });

    // Get the real, authenticated Firebase user.
    // Never trust a uid supplied by the client.
    const { uid } = await authFromRequest(req);

    const plan = String(b.plan || "");

    if (!isPaid(plan)) {
      return NextResponse.json(
        { error: "Pick a paid plan." },
        { status: 400 }
      );
    }

    // Paid plans are "Coming soon" until NEXT_PUBLIC_PAID_PLANS_OPEN=true: no payment can be started before that, whatever the browser sends.
    if (!paidPlansOpen()) {
      return NextResponse.json({ error: COMING_SOON_TEXT }, { status: 403 });
    }

    // There is no free trial: every checkout is a normal paid checkout.
    // The payment is built on the fly from lib/plans.ts: no products or prices have to exist in Paddle.
    const { token, env } = paddleClientConfig();

    if (!token) {
      return NextResponse.json(
        { error: "Paddle is not set up yet (NEXT_PUBLIC_PADDLE_CLIENT_TOKEN)." },
        { status: 503 }
      );
    }

    const transactionId = await createPaddleCheckout(uid, plan as PlanId);

    return NextResponse.json(
      { transactionId, token, env },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error
            ? e.message
            : "Checkout failed.",
      },
      {
        status: requestStatus(e),
      }
    );
  }
}
