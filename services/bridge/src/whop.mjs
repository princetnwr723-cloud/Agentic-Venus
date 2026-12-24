// Whop event classification — faithful port of lib/whop-core.ts
// classifyWhopEvent + lib/trial-core.ts trial rules (Kadam 2).
// The Worker cannot import the app's TypeScript, so the pure decision logic
// lives here; scripts/tests/cloud-brain.test.mjs pins the trial/conversion
// evidence rules so this mirror cannot silently drift from the server's.
// Identity rules (never trust the payload alone):
//   - uid + plan come from OUR signed metadata (venus_uid/venus_plan/venus_sig),
//     verified by the caller and passed in as `signedMeta`;
//   - the Whop plan/variant id in the payload must be a configured plan id
//     and must agree with the metadata plan (a swapped plan is rejected);
//   - with no metadata (renewal), uid/plan stay empty for billingIndex lookup.

export const PAID_PLANS = ["pro", "plus", "max"];
export const isPaidPlan = (v) => PAID_PLANS.includes(v);
export const PLAN_PRICE = { pro: 29, plus: 59, max: 100 }; // lib/plans.ts
export const TRIAL_DAYS = 3;
const DAY = 86_400_000;
export const GRACE_MS = 3 * DAY; // lib/billing-server.ts: late renewals keep access

const obj = (v) => (v && typeof v === "object" ? v : {});
const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const time = (v) => {
  const n = typeof v === "number" ? (v < 10_000_000_000 ? v * 1000 : v) : Date.parse(str(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function planOfWhopId(id, env) {
  if (!id) return null;
  for (const p of PAID_PLANS) {
    const configured = String(env[`WHOP_PLAN_${p.toUpperCase()}`] ?? "").trim();
    if (configured && configured === id) return p;
  }
  return null;
}

export function planOfTrialVariantId(id, env, persisted) {
  if (!id) return null;
  for (const p of PAID_PLANS) {
    if (String(env[`WHOP_PLAN_${p.toUpperCase()}_TRIAL`] ?? "").trim() === id) return p;
    if (persisted?.[p] && persisted[p] === id) return p;
  }
  return null;
}

export function whopVariantKind(id, env, persistedTrialIds) {
  const normal = planOfWhopId(id, env);
  if (normal) return { plan: normal, trial: false };
  const trial = planOfTrialVariantId(id, env, persistedTrialIds);
  if (trial) return { plan: trial, trial: true };
  return null;
}

/** lib/trial-core.ts trialActivationDecision, verbatim rules. */
export function trialActivationDecision(cur, membershipId, now = Date.now()) {
  if (cur?.trialing && membershipId && cur.subscriptionId === membershipId) return "duplicate";
  const activePaid = cur?.status === "active" && Number(cur?.accessUntil || 0) > now && cur?.plan && cur.plan !== "free";
  if (activePaid && !cur?.trialing) return "blocked_paid_plan";
  if (cur?.trialUsedAt) return "blocked_trial_used";
  return "grant";
}

/**
 * Classify one verified Whop event. `signedMeta` is {uid, plan, trial} when
 * the caller verified our HMAC over the metadata, else null.
 * Returns the same action shapes as lib/whop-core.ts.
 */
export function classifyWhopEvent(event, { env, signedMeta, now = Date.now(), trialPlanIds } = {}) {
  const type = str(event.type);
  const d = obj(event.data);
  const membershipId = str(d.membership_id) || str(obj(d.membership).id) ||
    (type.startsWith("membership.") ? str(d.id) : "");
  const paymentId = str(d.payment_id) || (type.startsWith("payment.") ? str(d.id) : "") || str(obj(d.payment).id);
  const email = str(obj(d.user).email) || str(obj(d.member).email) || str(d.email);
  const manageUrl = str(d.manage_url) || str(obj(d.membership).manage_url);
  const signed = Boolean(signedMeta?.uid && isPaidPlan(signedMeta?.plan));
  const metaUid = signed ? signedMeta.uid : "";
  const metaPlan = signed ? signedMeta.plan : "";
  const metaTrial = signed && Boolean(signedMeta.trial);

  const whopIds = [str(d.plan_id), str(d.variant_id), str(obj(d.plan).id), str(obj(d.variant).id),
    str(obj(d.membership).plan_id), str(obj(d.membership).variant_id),
    str(obj(obj(d.membership).plan).id), str(obj(obj(d.membership).variant).id)].filter(Boolean);
  let mapped = null;
  let mappedTrialVariant = false;
  for (const id of whopIds) {
    const hit = whopVariantKind(id, env, trialPlanIds);
    if (hit) { mapped = hit.plan; mappedTrialVariant = hit.trial; break; }
  }
  const unknownPlanId = whopIds.length > 0 && !mapped;

  const period = () => {
    const m = type.startsWith("membership.") ? d : obj(d.membership);
    const start = time(m.current_period_start) || time(m.renewal_period_start);
    const end = time(m.current_period_end) || time(m.renewal_period_end) || time(m.expires_at);
    if (start && end && end > start && end - start <= 400 * DAY) return { at: start, periodMs: end - start };
    if (end && end > now - 400 * DAY) return { at: Math.max(now - 31 * DAY, end - 31 * DAY), periodMs: Math.max(DAY, end - Math.max(now - 31 * DAY, end - 31 * DAY)) };
    const at = time(d.created_at) || time(event.timestamp) || now;
    return { at, periodMs: 31 * DAY };
  };

  const membershipObj = type.startsWith("membership.") ? d : obj(d.membership);
  const membershipStatus = str(membershipObj.status).toLowerCase();
  const amountUsd = () => {
    const charged = obj(d.amount_charged);
    if (charged.amount !== undefined) {
      if (str(charged.currency).toLowerCase() && str(charged.currency).toLowerCase() !== "usd") return null;
      const n = Number(charged.amount);
      return Number.isFinite(n) ? n : null;
    }
    for (const v of [d.usd_total, d.subtotal, d.amount, d.total]) {
      const n = typeof v === "number" ? v : Number(str(v));
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };
  const trialEndsAtOf = (at) => {
    const direct = time(membershipObj.trial_ends_at) || time(d.trial_ends_at);
    if (direct) return direct;
    if (str(membershipObj.most_recent_action) === "trial_ends_at") {
      const t = time(membershipObj.most_recent_action_at);
      if (t) return t;
    }
    const end = time(membershipObj.current_period_end) || time(membershipObj.renewal_period_end);
    if (end && end > at && end - at <= (TRIAL_DAYS + 2) * DAY) return end;
    return at + TRIAL_DAYS * DAY;
  };

  const activate = () => {
    const signedTrial = signed && metaTrial && (membershipStatus === "trialing" || type === "payment.succeeded");
    if (unknownPlanId && !signedTrial) return { kind: "unclaimed", membershipId, paymentId, email, note: "payment for an unknown Whop plan id" };
    if (unknownPlanId && signedTrial) mappedTrialVariant = true;
    if (signed && mapped && mapped !== metaPlan) {
      return { kind: "unclaimed", membershipId, paymentId, email, note: "metadata plan does not match the Whop plan paid for" };
    }
    const plan = signed ? metaPlan : mapped;
    if (!plan) return { kind: "unclaimed", membershipId, paymentId, email, note: "no signed metadata and no known Whop plan id" };
    const { at, periodMs } = period();
    let trial = false;
    if (membershipStatus === "trialing") trial = true;
    else if (mappedTrialVariant || (signed && metaTrial)) {
      // Trial-variant payment is a conversion ONLY with positive evidence
      // (renewal billing reason, full-price amount, active monthly period);
      // without evidence it stays a capped trial — $1 never unlocks full hours.
      const reason = str(d.billing_reason).toLowerCase();
      const amt = amountUsd();
      const conversion =
        type === "payment.succeeded" &&
        (reason === "subscription_cycle" ||
          (amt !== null && amt >= PLAN_PRICE[plan] * 0.8) ||
          (membershipStatus === "active" && periodMs >= 20 * DAY));
      const membershipConverted =
        type.startsWith("membership.") && membershipStatus === "active" && periodMs >= 20 * DAY;
      trial = !conversion && !membershipConverted;
    }
    return {
      kind: "activate", uid: signed ? metaUid : "", plan, membershipId, paymentId, at, periodMs,
      manageUrl, email,
      cancelAtPeriodEnd: Boolean(d.cancel_at_period_end ?? obj(d.membership).cancel_at_period_end),
      trial, trialEndsAt: trial ? trialEndsAtOf(at) : 0,
    };
  };

  switch (type) {
    case "membership.activated":
    case "payment.succeeded":
      return activate();
    case "membership.updated": {
      const status = str(d.status).toLowerCase();
      if (status === "active" || status === "trialing") {
        if (d.cancel_at_period_end) return { kind: "cancel_scheduled", uid: metaUid, membershipId };
        return activate();
      }
      if (status === "past_due") return { kind: "past_due", uid: metaUid, membershipId, paymentId, recoveryUrl: str(d.recovery_url) };
      if (["canceled", "cancelled", "expired", "invalid"].includes(status)) {
        return { kind: "end", uid: metaUid, membershipId, paymentId, why: `whop membership ${status}` };
      }
      if (d.cancel_at_period_end) return { kind: "cancel_scheduled", uid: metaUid, membershipId };
      return { kind: "ignore", note: `membership.updated status=${status || "unknown"}` };
    }
    case "membership.trial_ending_soon":
      return { kind: "ignore", note: "trial ending soon (reminder only)" };
    case "payment.failed":
    case "payment.requires_action":
      return { kind: "past_due", uid: metaUid, membershipId, paymentId, recoveryUrl: str(d.recovery_url) };
    case "refund.created":
    case "refund.updated": {
      const status = str(d.status).toLowerCase();
      if (status && !["succeeded", "completed", "approved", "refunded"].includes(status)) {
        return { kind: "ignore", note: `refund status=${status}` };
      }
      return { kind: "end", uid: metaUid, membershipId, paymentId: paymentId || str(d.payment_id), why: "whop refund" };
    }
    case "dispute.created":
    case "dispute_alert.created":
      return { kind: "end", uid: metaUid, membershipId, paymentId, why: "whop dispute" };
    case "dispute.updated": {
      const status = str(d.status).toLowerCase();
      if (["won", "closed_won", "resolved_in_favor_of_merchant"].includes(status)) {
        return { kind: "ignore", note: "dispute won; membership events decide access" };
      }
      return { kind: "end", uid: metaUid, membershipId, paymentId, why: `whop dispute ${status || "updated"}` };
    }
    default:
      return { kind: "ignore", note: `ignored ${type || "unknown event"}` };
  }
}
