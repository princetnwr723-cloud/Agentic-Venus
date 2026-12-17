import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { gumroadCheckoutUrl, gumroadReady } from "@/lib/gumroad-server";
import { isPaid, planById, type PlanId } from "@/lib/plans";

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
        { error: `Payments for ${planById(plan).name} are not set up yet. The owner needs GUMROAD_ACCESS_TOKEN and GUMROAD_PRODUCT_${plan.toUpperCase()} on the server.` },
        { status: 503 }
      );
    }
    const url = gumroadCheckoutUrl(uid, plan as PlanId);
    return NextResponse.json({ url, provider: "gumroad" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Checkout failed." }, { status: requestStatus(e) });
  }
}
