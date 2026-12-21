// Pure Whop logic: webhook signature verification + event classification.
// No app imports on purpose, so it can be tested on its own (scripts/tests/whop.test.mjs).
//
// Whop webhooks follow the Standard Webhooks shape with one difference (docs.whop.com,
// "Webhooks", checked 21 Dec 2026): headers webhook-id / webhook-timestamp /
// webhook-signature ("v1,<base64>"), signed string "{id}.{timestamp}.{raw body}",
// HMAC-SHA256 keyed with the UTF-8 bytes of the WHOLE "ws_..." secret (prefix included,
// never base64-decoded). Reject timestamps more than 5 minutes from now (replay window).
import { createHmac, timingSafeEqual } from "crypto";

export type WhopHeaders = { id: string; timestamp: string; signature: string };

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function verifyWhopSignature(raw: string, h: WhopHeaders, secret: string, now = Date.now()): boolean {
  if (!secret || secret.length < 8 || !h.id || !h.signature) return false;
  if (!/^\d+$/.test(h.timestamp)) return false;
  if (Math.abs(now / 1000 - Number(h.timestamp)) > 300) return false; // 5-minute replay window
  const want = createHmac("sha256", secret).update(`${h.id}.${h.timestamp}.${raw}`).digest("base64");
  // Header may carry several space-separated "v1,<sig>" entries during secret rotation.
  const sigs = h.signature.split(/\s+/).map((x) => x.trim()).filter(Boolean)
    .map((x) => (x.startsWith("v1,") ? x.slice(3) : x));
  return sigs.some((g) => same(g, want));
}

/** Sign a payload the way Whop does. Used by tests only; the server never signs webhooks. */
export function signWhopForTest(raw: string, id: string, timestamp: string, secret: string): string {
  return `v1,${createHmac("sha256", secret).update(`${id}.${timestamp}.${raw}`).digest("base64")}`;
}

export type PaidPlan = "pro" | "plus" | "max";
export const PAID_PLANS: PaidPlan[] = ["pro", "plus", "max"];
export const isPaidPlan = (v: unknown): v is PaidPlan => v === "pro" || v === "plus" || v === "max";

/** Cloud hours per paid plan. Must match lib/plans.ts (Pro 30h, Plus 60h, Max 100h). */
export const WHOP_PLAN_HOURS: Record<PaidPlan, number> = { pro: 30, plus: 60, max: 100 };
export const WHOP_PLAN_PRICE: Record<PaidPlan, number> = { pro: 29, plus: 59, max: 100 };

type Env = Record<string, string | undefined>;

/** The Whop plan/variant id (plan_...) configured for one of our plans, or "". */
export const whopPlanId = (plan: PaidPlan, env: Env = process.env): string =>
  String(env[`WHOP_PLAN_${plan.toUpperCase()}`] ?? "").trim();

/** Reverse map: Whop plan id -> our plan. Unknown ids map to null (never honoured). */
export function planOfWhopId(id: string, env: Env = process.env): PaidPlan | null {
  if (!id) return null;
  for (const p of PAID_PLANS) if (whopPlanId(p, env) && whopPlanId(p, env) === id) return p;
  return null;
}

export const whopEnvironment = (env: Env = process.env): "sandbox" | "production" =>
  String(env.WHOP_ENVIRONMENT ?? "").trim().toLowerCase() === "sandbox" ? "sandbox" : "production";

export const whopApiBase = (env: Env = process.env): string =>
  whopEnvironment(env) === "sandbox" ? "https://sandbox-api.whop.com/api/v1" : "https://api.whop.com/api/v1";

/** Exact env NAMES still missing (names only, never values) for owner-facing setup errors. */
export function whopMissingEnv(plan?: PaidPlan, env: Env = process.env): string[] {
  const missing: string[] = [];
  if (!String(env.WHOP_API_KEY ?? "").trim()) missing.push("WHOP_API_KEY");
  if (!String(env.WHOP_WEBHOOK_SECRET ?? "").trim()) missing.push("WHOP_WEBHOOK_SECRET");
  for (const p of plan ? [plan] : PAID_PLANS) if (!whopPlanId(p, env)) missing.push(`WHOP_PLAN_${p.toUpperCase()}`);
  return missing;
}

export const whopReady = (plan: PaidPlan, env: Env = process.env): boolean =>
  whopMissingEnv(plan, env).length === 0;

type Obj = Record<string, any>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
const time = (v: unknown): number => {
  const n = typeof v === "number" ? (v < 10_000_000_000 ? v * 1000 : v) : Date.parse(str(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export type WhopAction =
  | { kind: "activate"; uid: string; plan: PaidPlan; membershipId: string; paymentId: string; at: number; periodMs: number; manageUrl: string; email: string; cancelAtPeriodEnd: boolean }
  | { kind: "cancel_scheduled"; uid: string; membershipId: string }
  | { kind: "resumed"; uid: string; membershipId: string }
  | { kind: "end"; uid: string; membershipId: string; paymentId: string; why: string }
  | { kind: "past_due"; uid: string; membershipId: string; paymentId: string; recoveryUrl: string }
  | { kind: "unclaimed"; membershipId: string; paymentId: string; email: string; note: string }
  | { kind: "ignore"; note: string };

const DAY = 86_400_000;

/**
 * Classify one verified Whop event into what the billing layer should do.
 * Identity rules (never trust the payload alone):
 *  - uid + plan come from OUR signed metadata (venus_uid / venus_plan / venus_sig),
 *    checked by the caller's verifySig callback;
 *  - the Whop plan/variant id in the payload must be one of the configured plan ids
 *    and must agree with the metadata plan (a swapped plan is rejected);
 *  - when metadata is absent (renewal of a membership we already know), uid/plan are
 *    left empty for the server to resolve from its own billingIndex.
 * Period: membership current_period_start/end (new API) or renewal_period_start/end
 * (legacy) when present; otherwise one monthly period from the event time.
 */
export function classifyWhopEvent(
  event: Obj,
  o: { env?: Env; verifySig: (uid: string, plan: string, sig: string) => boolean; now?: number }
): WhopAction {
  const env = o.env ?? process.env;
  const now = o.now ?? Date.now();
  const type = str(event.type);
  const d = obj(event.data);
  // Membership metadata is the one we set; plan metadata must never override it.
  const ownMeta = { ...obj(obj(d.membership).metadata), ...obj(d.metadata) };
  const membershipId = str(d.membership_id) || str(obj(d.membership).id) || (type.startsWith("membership.") ? str(d.id) : "");
  const paymentId = str(d.payment_id) || (type.startsWith("payment.") ? str(d.id) : "") || str(obj(d.payment).id);
  const email = str(obj(d.user).email) || str(obj(d.member).email) || str(d.email);
  const manageUrl = str(d.manage_url) || str(obj(d.membership).manage_url);

  const metaUid = str(ownMeta.venus_uid);
  const metaPlan = str(ownMeta.venus_plan);
  const metaSig = str(ownMeta.venus_sig);
  const signed = Boolean(metaUid && isPaidPlan(metaPlan) && o.verifySig(metaUid, metaPlan, metaSig));

  // Which of OUR plans does the payload's Whop plan/variant id belong to?
  const whopIds = [str(d.plan_id), str(d.variant_id), str(obj(d.plan).id), str(obj(d.variant).id),
    str(obj(d.membership).plan_id), str(obj(d.membership).variant_id),
    str(obj(obj(d.membership).plan).id), str(obj(obj(d.membership).variant).id)].filter(Boolean);
  let mapped: PaidPlan | null = null;
  for (const id of whopIds) { mapped = planOfWhopId(id, env); if (mapped) break; }
  const unknownPlanId = whopIds.length > 0 && !mapped;

  const period = (): { at: number; periodMs: number } => {
    const m = type.startsWith("membership.") ? d : obj(d.membership);
    const start = time(m.current_period_start) || time(m.renewal_period_start);
    const end = time(m.current_period_end) || time(m.renewal_period_end) || time(m.expires_at);
    if (start && end && end > start && end - start <= 400 * DAY) return { at: start, periodMs: end - start };
    if (end && end > now - 400 * DAY) return { at: Math.max(now - 31 * DAY, end - 31 * DAY), periodMs: Math.max(DAY, end - Math.max(now - 31 * DAY, end - 31 * DAY)) };
    const at = time(d.created_at) || time(event.timestamp) || now;
    return { at, periodMs: 31 * DAY };
  };

  const activate = (): WhopAction => {
    if (unknownPlanId) return { kind: "unclaimed", membershipId, paymentId, email, note: "payment for an unknown Whop plan id" };
    if (signed && mapped && mapped !== metaPlan)
      return { kind: "unclaimed", membershipId, paymentId, email, note: "metadata plan does not match the Whop plan paid for" };
    const plan = (signed ? (metaPlan as PaidPlan) : mapped) as PaidPlan | null;
    if (!plan) return { kind: "unclaimed", membershipId, paymentId, email, note: "no signed metadata and no known Whop plan id" };
    const { at, periodMs } = period();
    return {
      kind: "activate", uid: signed ? metaUid : "", plan, membershipId, paymentId, at, periodMs,
      manageUrl, email, cancelAtPeriodEnd: Boolean(d.cancel_at_period_end ?? obj(d.membership).cancel_at_period_end),
    };
  };

  switch (type) {
    case "membership.activated":
      return activate();
    case "payment.succeeded": {
      // A succeeded payment for a membership is an activation/renewal. One-off payments
      // without a membership still count when they carry our signed metadata + known plan.
      return activate();
    }
    case "membership.updated": {
      const status = str(d.status).toLowerCase();
      if (status === "active" || status === "trialing") {
        if (d.cancel_at_period_end) return { kind: "cancel_scheduled", uid: signed ? metaUid : "", membershipId };
        const a = activate();
        return a.kind === "activate" ? a : a;
      }
      if (status === "past_due")
        return { kind: "past_due", uid: signed ? metaUid : "", membershipId, paymentId, recoveryUrl: str(d.recovery_url) };
      if (status === "canceled" || status === "cancelled" || status === "expired" || status === "invalid")
        return { kind: "end", uid: signed ? metaUid : "", membershipId, paymentId, why: `whop membership ${status}` };
      if (d.cancel_at_period_end) return { kind: "cancel_scheduled", uid: signed ? metaUid : "", membershipId };
      return { kind: "ignore", note: `membership.updated status=${status || "unknown"}` };
    }
    case "payment.failed":
    case "payment.requires_action":
      return { kind: "past_due", uid: signed ? metaUid : "", membershipId, paymentId, recoveryUrl: str(d.recovery_url) };
    case "refund.created":
    case "refund.updated": {
      const status = str(d.status).toLowerCase();
      if (status && !["succeeded", "completed", "approved", "refunded"].includes(status))
        return { kind: "ignore", note: `refund status=${status}` };
      return { kind: "end", uid: signed ? metaUid : "", membershipId, paymentId: paymentId || str(d.payment_id), why: "whop refund" };
    }
    case "dispute.created":
    case "dispute_alert.created":
      return { kind: "end", uid: signed ? metaUid : "", membershipId, paymentId, why: "whop dispute" };
    case "dispute.updated": {
      const status = str(d.status).toLowerCase();
      if (["won", "closed_won", "resolved_in_favor_of_merchant"].includes(status))
        return { kind: "ignore", note: "dispute won; membership events decide access" };
      return { kind: "end", uid: signed ? metaUid : "", membershipId, paymentId, why: `whop dispute ${status || "updated"}` };
    }
    default:
      return { kind: "ignore", note: `ignored ${type || "unknown event"}` };
  }
}
