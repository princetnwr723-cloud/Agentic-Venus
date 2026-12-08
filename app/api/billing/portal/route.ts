import { NextResponse } from "next/server";
import { requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { portalUrl } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 20;

// Opens Paddle's customer portal for the signed-in user: cancel, change card, receipts.
export async function POST(req: Request) {
  try {
    const { uid } = await authFromRequest(req);
    return NextResponse.json({ url: await portalUrl(uid) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not open the billing portal." },
      { status: requestStatus(e) }
    );
  }
}
