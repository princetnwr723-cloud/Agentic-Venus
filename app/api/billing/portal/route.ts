import { NextResponse } from "next/server";
import { requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { whopManageUrl } from "@/lib/whop-server";
import { getAdminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const maxDuration = 20;

// Opens the buyer's billing management page for whichever provider sold the plan:
// Whop membership manage page (cancel, card, receipts) for Whop plans,
// Gumroad library for older Gumroad plans.
export async function POST(req: Request) {
  try {
    const { uid } = await authFromRequest(req);
    const doc = await getAdminDb().collection("users").doc(uid).collection("billing").doc("plan").get();
    const provider = String(doc.data()?.provider ?? "");
    if (provider === "gumroad") {
      return NextResponse.json({ url: "https://gumroad.com/library", provider }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ url: await whopManageUrl(uid), provider: provider || "whop" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not open the billing portal." },
      { status: requestStatus(e) }
    );
  }
}
