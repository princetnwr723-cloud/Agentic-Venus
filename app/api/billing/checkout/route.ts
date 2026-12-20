import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { gumroadCheckoutUrl, gumroadReady, gumroadSetupError } from "@/lib/gumroad-server";
import { isPaid, type PlanId } from "@/lib/plans";
import { checkoutBlockReason } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 15;

// Starts a Gumroad checkout for one paid plan. The returned link is personal:
// it carries a signed parameter tying the purchase to this account, and the
// Gumroad ping (app/api/billing/gumroad) switches the plan on after payment.
export async function POST(req: Request) {
  try {
    const b = await readBody(req, { maxBytes: 4 * 1024 });
    const { uid } = await authFromRequest(req);
    const plan = String(b.plan || "");
    if (!isPaid(plan)) return NextResponse.json({ error: "Pick a paid plan." }, { status: 400 });
    if (!gumroadReady(plan as PlanId)) {
      return NextResponse.json(
        { error: gumroadSetupError(plan as PlanId) },
        { status: 503 }
      );
    }
    const blocked = await checkoutBlockReason(uid, plan as PlanId);
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
    const url = gumroadCheckoutUrl(uid, plan as PlanId);
    return NextResponse.json({ url, provider: "gumroad" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Checkout failed." }, { status: requestStatus(e) });
  }
}
