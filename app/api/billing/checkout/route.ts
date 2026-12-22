import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { gumroadCheckoutUrl, gumroadReady } from "@/lib/gumroad-server";
import { createWhopCheckout, whopReady, whopSetupError } from "@/lib/whop-server";
import { isPaid, type PlanId } from "@/lib/plans";
import { checkoutBlockReason } from "@/lib/billing-server";
import type { PaidPlan } from "@/lib/whop-core";

export const runtime = "nodejs";
export const maxDuration = 20;

// Starts a checkout for one paid plan. Whop is the primary provider: the response
// carries a checkout configuration id for Whop's embedded checkout element (the buyer
// pays inside AgenticVenus) plus the hosted purchase_url as fallback. Signed metadata
// ties the purchase to this account; the Whop webhook switches the plan on.
// Gumroad stays as a dormant fallback, used only when Whop is not configured.
export async function POST(req: Request) {
  try {
    const b = await readBody(req, { maxBytes: 4 * 1024 });
    const { uid, email } = await authFromRequest(req);
    const plan = String(b.plan || "");
    if (!isPaid(plan)) return NextResponse.json({ error: "Pick a paid plan." }, { status: 400 });
    const blocked = await checkoutBlockReason(uid, plan as PlanId);
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

    if (whopReady(plan as PaidPlan)) {
      const origin = new URL(req.url).origin;
      const checkout = await createWhopCheckout(uid, plan as PaidPlan, origin, email);
      return NextResponse.json(checkout, { headers: { "Cache-Control": "no-store" } });
    }
    if (gumroadReady(plan as PlanId)) {
      const url = gumroadCheckoutUrl(uid, plan as PlanId);
      return NextResponse.json({ url, provider: "gumroad" }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: whopSetupError(plan as PlanId) }, { status: 503 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Checkout failed." }, { status: requestStatus(e) });
  }
}
