import { NextResponse } from "next/server";
import { handleGumroadPing } from "@/lib/gumroad-server";
import { logEvent } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 30;

// Gumroad Ping webhook. Set this URL in Gumroad -> Settings -> Advanced -> Ping:
//   https://YOUR-DOMAIN/api/billing/gumroad
// Gumroad sends form-encoded sale / refund / cancellation pings. Identity comes from
// our signed link parameter and the sale is re-read from Gumroad's API before any
// plan is switched on (see lib/gumroad-server.ts). Always answer 200 so Gumroad
// does not retry forever; failures are logged in billingEvents.
export async function POST(req: Request) {
  try {
    const form = Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string>;
    const r = await handleGumroadPing(form);
    return NextResponse.json(r);
  } catch (e) {
    await logEvent("gumroad_ping_error", { message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
    return NextResponse.json({ ok: false });
  }
}
