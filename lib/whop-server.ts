// Server-only. Whop payments for paid plans (primary provider since 21 Dec 2026).
//
// How it works (no card details ever touch our server):
//   1. The app asks /api/billing/checkout for a plan. We create a Whop checkout
//      configuration for that plan's Whop plan id, with signed metadata
//      (venus_uid / venus_plan / venus_sig) tying the purchase to this account.
//      The browser mounts Whop's embedded checkout element with that configuration
//      id, so the buyer pays inside AgenticVenus; purchase_url is the hosted fallback.
//   2. Whop sends signed webhooks to /api/billing/whop. The signature is verified
//      over the raw body before anything is trusted (lib/whop-core.ts). Metadata is
//      copied by Whop to the membership and every payment, so renewals, refunds and
//      disputes find the right account even if the checkout email differs.
//   3. Activation reuses lib/billing-server.ts (activatePlan / markCancelled /
//      markPastDue / endPlan), so cloud hours, grace and upgrade rules are identical
//      whichever provider sold the plan. Duplicate webhooks are idempotent: the
//      webhook-id is recorded, and activatePlan itself never double-credits a period.
//
// Server environment (see docs/WHOP_SETUP.md):
//   WHOP_API_KEY          account API key (Whop dashboard -> Developer -> Account API Keys)
//   WHOP_WEBHOOK_SECRET   signing secret of the webhook (starts with ws_)
//   WHOP_PLAN_PRO         Whop plan id for Pro   (plan_...)
//   WHOP_PLAN_PLUS        Whop plan id for Plus  (plan_...)
//   WHOP_PLAN_MAX         Whop plan id for Max   (plan_...)
//   WHOP_COMPANY_ID       optional account id (biz_...), sent when creating checkouts
//   WHOP_ENVIRONMENT      "sandbox" for test mode; anything else = production
import {
  activatePlan, endPlan, isCurrentPlanKey, logEvent, markCancelled,
  markPastDue, saveUnclaimed, signCheckout, uidByKey, verifyCheckout,
} from "@/lib/billing-server";
import { planById, type PlanId } from "@/lib/plans";
import { RequestError } from "@/lib/request";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  classifyWhopEvent, verifyWhopSignature, whopApiBase, whopEnvironment, whopMissingEnv,
  whopPlanId, whopReady, type PaidPlan, type WhopHeaders,
} from "@/lib/whop-core";

export { whopReady, whopMissingEnv };

export const whopSetupError = (plan: PlanId) =>
  `Payments for ${planById(plan).name} are not set up yet. Owner: set ${whopMissingEnv(plan as PaidPlan).join(", ")} in Vercel (Settings -> Environment Variables), then redeploy. Guide: docs/WHOP_SETUP.md.`;

const apiKey = () => String(process.env.WHOP_API_KEY ?? "").trim();

async function whop(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const key = apiKey();
  if (!key) throw new Error("WHOP_API_KEY is not set on the server.");
  const r = await fetch(`${whopApiBase()}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) {
    const msg = String(j?.error?.message ?? j?.message ?? j?.error ?? r.status).slice(0, 200);
    throw new Error(`Whop API: ${msg}`);
  }
  return j;
}

export type WhopCheckout = {
  provider: "whop";
  /** Whop checkout configuration id (ch_...) for the embedded checkout element. */
  checkoutConfiguration: string;
  /** Hosted checkout URL (fallback if the embed cannot load). */
  url: string;
  /** Whop plan id being sold. */
  whopPlanId: string;
  environment: "sandbox" | "production";
  metadata: Record<string, string>;
};

/** Creates a Whop checkout for one signed-in user + plan, bound by signed metadata. */
export async function createWhopCheckout(uid: string, plan: PaidPlan, origin: string): Promise<WhopCheckout> {
  const planId = whopPlanId(plan);
  if (!planId) throw new RequestError(whopSetupError(plan), 503);
  const metadata = { venus_uid: uid, venus_plan: plan, venus_sig: signCheckout(uid, plan) };
  const companyId = String(process.env.WHOP_COMPANY_ID ?? "").trim();
  const body: Record<string, unknown> = {
    variant_id: planId,
    metadata,
    redirect_url: `${origin.replace(/\/$/, "")}/checkout?plan=${plan}&provider=whop`,
  };
  if (companyId) body.account_id = companyId;
  const j = await whop("/checkout_configurations", { method: "POST", body });
  const id = String(j.id ?? j.data?.id ?? "");
  const url = String(j.purchase_url ?? j.data?.purchase_url ?? "");
  if (!id && !url) throw new Error("Whop did not return a checkout.");
  await logEvent("whop_checkout_created", { uid, plan, checkoutConfiguration: id });
  return { provider: "whop", checkoutConfiguration: id, url, whopPlanId: planId, environment: whopEnvironment(), metadata };
}

/** Cancel an older Whop membership at period end after an upgrade, so nobody is billed twice. */
async function cancelOldWhopMembership(uid: string, keepMembershipId: string, newPlan: PaidPlan): Promise<void> {
  try {
    const prev = await getAdminDb().collection("users").doc(uid).collection("billing").doc("plan").get();
    const old = String(prev.data()?.subscriptionId ?? "");
    const provider = String(prev.data()?.provider ?? "");
    if (!old || old === keepMembershipId || provider !== "whop" || !old.startsWith("mem_")) return;
    if (prev.data()?.status !== "active" || prev.data()?.cancelled) return;
    // Only a real upgrade replaces the old membership; a replayed smaller purchase must never cancel the bigger plan.
    const prevPlan = String(prev.data()?.plan ?? "free") as PlanId;
    if (planById(newPlan).price <= planById(prevPlan).price) return;
    await whop(`/memberships/${encodeURIComponent(old)}`, { method: "PATCH", body: { cancel_at_period_end: true } });
    await logEvent("whop_old_membership_cancel_scheduled", { uid, old, now: keepMembershipId });
  } catch (e) {
    await logEvent("whop_old_membership_cancel_failed", { uid, message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
  }
}

/** Resolve uid/plan for an action whose metadata was absent, from our own billingIndex. */
async function resolve(uid: string, plan: PaidPlan | "", membershipId: string, paymentId: string) {
  if (uid && plan) return { uid, plan };
  for (const key of [membershipId, paymentId]) {
    if (!key) continue;
    const hit = await uidByKey(key);
    if (hit && hit.plan !== "free") return { uid: uid || hit.uid, plan: (plan || hit.plan) as PaidPlan };
  }
  return { uid, plan };
}

const seenRef = (webhookId: string) => getAdminDb().collection("billingWebhookSeen").doc(webhookId);

/**
 * One Whop webhook delivery. Signature first, idempotency second, action last.
 * Returns an HTTP-ish result for the route; never throws for a verified event.
 */
export async function handleWhopWebhook(
  raw: string, headers: WhopHeaders
): Promise<{ ok: boolean; status: number; note: string }> {
  const secret = String(process.env.WHOP_WEBHOOK_SECRET ?? "").trim();
  if (!secret) return { ok: false, status: 503, note: "WHOP_WEBHOOK_SECRET is not set" };
  if (!verifyWhopSignature(raw, headers, secret)) {
    await logEvent("whop_webhook_bad_signature", { webhookId: headers.id });
    return { ok: false, status: 401, note: "bad signature" };
  }
  let event: any;
  try { event = JSON.parse(raw); } catch { return { ok: false, status: 400, note: "bad json" }; }

  // Idempotency: Whop delivers at least once and retries with the same webhook-id.
  try {
    const seen = await seenRef(headers.id).get();
    if (seen.exists) return { ok: true, status: 200, note: "duplicate ignored" };
  } catch { /* the action layer is idempotent too; never block a real payment on the seen-check */ }

  const action = classifyWhopEvent(event, { verifySig: verifyCheckout });
  let note: string = action.kind;

  try {
    switch (action.kind) {
      case "activate": {
        const { uid, plan } = await resolve(action.uid, action.plan, action.membershipId, action.paymentId);
        if (!uid || !plan) {
          await saveUnclaimed(action.paymentId || action.membershipId || `whop-${Date.now()}`,
            { provider: "whop", email: action.email, plan: action.plan, membershipId: action.membershipId, at: Date.now() });
          note = "unclaimed payment saved";
          break;
        }
        // One membership, one account: a membership already bound elsewhere never moves.
        if (action.membershipId) {
          const owner = await uidByKey(action.membershipId);
          if (owner && owner.uid !== uid) { note = "membership bound to another account"; break; }
        }
        await cancelOldWhopMembership(uid, action.membershipId, plan);
        const done = await activatePlan(uid, plan, {
          subscriptionId: action.membershipId || undefined,
          saleId: action.paymentId || undefined,
          email: action.email || undefined,
          periodMs: action.periodMs, at: action.at,
          provider: "whop", manageUrl: action.manageUrl || undefined,
        });
        if (done && action.cancelAtPeriodEnd) await markCancelled(uid);
        await logEvent("whop_activated", { uid, plan, membershipId: action.membershipId, paymentId: action.paymentId, done });
        note = done ? "plan active" : "kept current plan";
        break;
      }
      case "cancel_scheduled": {
        const { uid } = await resolve(action.uid, "", action.membershipId, "");
        if (uid && (await isCurrentPlanKey(uid, action.membershipId))) await markCancelled(uid);
        await logEvent("whop_cancel_scheduled", { uid, membershipId: action.membershipId });
        note = "cancellation scheduled; access till period end";
        break;
      }
      case "resumed": {
        note = "resumed";
        break;
      }
      case "past_due": {
        const { uid } = await resolve(action.uid, "", action.membershipId, action.paymentId);
        if (uid && (await isCurrentPlanKey(uid, action.membershipId || action.paymentId))) await markPastDue(uid);
        await logEvent("whop_past_due", { uid, membershipId: action.membershipId, paymentId: action.paymentId, recoveryUrl: action.recoveryUrl || undefined });
        note = "past due; grace window running";
        break;
      }
      case "end": {
        const { uid } = await resolve(action.uid, "", action.membershipId, action.paymentId);
        if (!uid) { note = "end for unknown membership"; break; }
        const key = action.membershipId || action.paymentId;
        const current = (await isCurrentPlanKey(uid, key)) ||
          (action.paymentId ? await isCurrentPlanKey(uid, action.paymentId) : false);
        if (!current) {
          await logEvent("whop_end_ignored_old", { uid, membershipId: action.membershipId, paymentId: action.paymentId, why: action.why });
          note = "old membership end ignored";
          break;
        }
        await endPlan(uid, action.why);
        await logEvent("whop_ended", { uid, membershipId: action.membershipId, why: action.why });
        note = "plan ended";
        break;
      }
      case "unclaimed": {
        await saveUnclaimed(action.paymentId || action.membershipId || `whop-${Date.now()}`,
          { provider: "whop", email: action.email, membershipId: action.membershipId, note: action.note, at: Date.now() });
        await logEvent("whop_unclaimed", { membershipId: action.membershipId, paymentId: action.paymentId, note: action.note });
        note = action.note;
        break;
      }
      default:
        note = action.note;
    }
  } catch (e) {
    // A verified event we failed to apply: answer 500 so Whop retries (same webhook-id,
    // and we only record it as seen after success, so the retry really re-runs).
    const message = e instanceof Error ? e.message.slice(0, 200) : "failed";
    await logEvent("whop_webhook_apply_failed", { webhookId: headers.id, type: String(event?.type ?? ""), message });
    return { ok: false, status: 500, note: message };
  }

  try { await seenRef(headers.id).set({ at: Date.now(), type: String(event?.type ?? ""), note }); } catch { /* best effort */ }
  return { ok: true, status: 200, note };
}

/** Where the buyer manages/cancels: the membership manage page Whop sent us, else Whop orders. */
export async function whopManageUrl(uid: string): Promise<string> {
  const doc = await getAdminDb().collection("users").doc(uid).collection("billing").doc("plan").get();
  const url = String(doc.data()?.manageUrl ?? "");
  if (/^https:\/\/(www\.)?whop\.com\//.test(url)) return url;
  return "https://whop.com/@me/settings/orders";
}
