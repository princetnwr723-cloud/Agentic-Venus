import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { authFromRequest } from "@/lib/job-token";
import { activateWithLicense } from "@/lib/gumroad-server";
import { billingSummary } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 30;

// "I paid on Gumroad": paste the license key from the receipt, the plan switches on.
export async function POST(req: Request) {
  try {
    const { uid } = await authFromRequest(req);
    const b = await readBody(req, { maxBytes: 4 * 1024 });
    const { plan } = await activateWithLicense(uid, String(b.licenseKey ?? ""));
    const summary = await billingSummary(uid);
    return NextResponse.json({ ...summary, activated: plan }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not activate that key." }, { status: requestStatus(e) });
  }
}
