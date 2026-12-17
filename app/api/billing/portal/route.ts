import { NextResponse } from "next/server";
import { requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";

export const runtime = "nodejs";
export const maxDuration = 20;

// Opens the buyer's Gumroad library: cancel the membership, receipts, license key.
export async function POST(req: Request) {
  try {
    await authFromRequest(req);
    return NextResponse.json({ url: "https://gumroad.com/library" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not open the billing portal." },
      { status: requestStatus(e) }
    );
  }
}
