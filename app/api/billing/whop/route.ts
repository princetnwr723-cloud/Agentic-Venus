import { NextResponse } from "next/server";
import { handleWhopWebhook } from "@/lib/whop-server";
import { logEvent } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 30;

// Whop webhook. Set this URL in Whop -> Dashboard -> Developer -> Webhooks:
//   https://www.agenticvnus.xyz/api/billing/whop
// Subscribe to: membership.activated, membership.updated, payment.succeeded,
// payment.failed, payment.requires_action, refund.created, refund.updated,
// dispute.created, dispute.updated.
// The RAW body is verified against the webhook-signature header before any use.
export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const r = await handleWhopWebhook(raw, {
      id: req.headers.get("webhook-id") ?? "",
      timestamp: req.headers.get("webhook-timestamp") ?? "",
      signature: req.headers.get("webhook-signature") ?? "",
    });
    return NextResponse.json({ ok: r.ok, note: r.note }, { status: r.status });
  } catch (e) {
    await logEvent("whop_webhook_error", { message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
    return NextResponse.json({ ok: false, note: "error" }, { status: 500 });
  }
}
