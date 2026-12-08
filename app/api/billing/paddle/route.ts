import { NextResponse } from "next/server";
import {
  activateFromPaddle, endIfRefunded, endPlan, isCurrentPlanKey, isFreeTransaction, logEvent, markCancelled, markResumed,
  periodOfTransaction, saveUnclaimed, uidByKey, verifyPaddleSignature, whoPaid,
} from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const ok = () => new NextResponse("ok", { status: 200 });

// Paddle webhook. Every request is signed (Paddle-Signature), so a forged request cannot give anybody a plan.
// Send these events here: transaction.completed, subscription.created, subscription.activated, subscription.updated,
// subscription.canceled, subscription.past_due, adjustment.created, adjustment.updated.
export async function POST(req: Request) {
  const raw = await req.text(); // the RAW body is what Paddle signed
  if (!verifyPaddleSignature(raw, req.headers.get("paddle-signature") || "")) {
    await logEvent("webhook_rejected", { why: "bad signature, or PADDLE_WEBHOOK_SECRET is missing on the server" });
    return new NextResponse("Forbidden", { status: 403 });
  }

  try {
    const ev = JSON.parse(raw) as { event_id?: string; event_type?: string; data?: Record<string, any> };
    const type = String(ev.event_type ?? "");
    const d = ev.data ?? {};
    await logEvent("webhook", { type, id: d.id, eventId: ev.event_id });

    // a payment went through: new plan, or a renewal
    if (type === "transaction.completed") {
      if (isFreeTransaction(d)) { await logEvent("free_sale_ignored", { id: d.id }); return ok(); }
      // our own records say who paid and for which plan (nothing is read from a Paddle catalog)
      const who = await whoPaid(d);
      if (!who) {
        // paid, but not one of our checkouts: keep it for a manual check
        await saveUnclaimed(String(d.id ?? ""), { subscriptionId: d.subscription_id, customerId: d.customer_id });
        await logEvent("unclaimed", { id: d.id });
        return ok();
      }

      const { at, periodMs } = periodOfTransaction(d);
      await activateFromPaddle(who.uid, who.plan, {
        subscriptionId: d.subscription_id ? String(d.subscription_id) : undefined,
        transactionId: String(d.id ?? ""),
        periodMs,
        at,
      });
      await logEvent("matched_by", { id: d.id, how: who.how });
      return ok();
    }

    // a full refund or a chargeback
    if (type === "adjustment.created" || type === "adjustment.updated") {
      const full = d.type === "full" && d.status === "approved";
      if ((d.action === "refund" || d.action === "chargeback") && full) {
        await endIfRefunded(String(d.subscription_id ?? ""), String(d.transaction_id ?? ""), `${d.action}`);
      }
      return ok();
    }

    if (!type.startsWith("subscription.")) return ok();

    const subId = String(d.id ?? "");
    const hit = await uidByKey(subId);
    if (!hit) { await logEvent("unknown_subscription", { subId, type }); return ok(); } // the payment event activates the plan; this one came first
    // an OLD subscription (for example the Pro you left when you moved to Max) must never touch the plan you have now
    if (!(await isCurrentPlanKey(hit.uid, subId))) { await logEvent("ignored_old_subscription", { subId, type, uid: hit.uid }); return ok(); }

    if (type === "subscription.updated") {
      if (d.scheduled_change?.action === "cancel") await markCancelled(hit.uid);
      else if (d.status === "active" && !d.scheduled_change) await markResumed(hit.uid);
    } else if (type === "subscription.canceled") {
      await endPlan(hit.uid, "subscription_canceled");
    }
    // subscription.created / activated / past_due: nothing to change. Access runs until the paid period (plus a short grace) ends.
    return ok();
  } catch (e) {
    await logEvent("error", { message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
    return new NextResponse("error", { status: 500 }); // Paddle retries later
  }
}
