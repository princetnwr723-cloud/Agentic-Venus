// Pure $1/$5 trial logic (Prince, 22 Dec 2026). No app imports, so client,
// server and node tests all share one source of truth.
//
// Offer: first-time buyers only. Pro $1 / Plus $1 / Max $5 today, 3 days of
// the plan with a small cloud-hours cap, then the normal monthly price is
// charged automatically (Whop autopay) unless they cancel before day 3.
// Whop side: a separate "trial variant" per plan with initial_price = the
// trial price, trial_period_days = 3, renewal_price = the monthly price,
// billing_period = 30. Whop charges initial_price today (the trial delays
// the renewal price, not the initial fee) and the first renewal at trial end.

export type TrialPlan = "pro" | "plus" | "max";
export const TRIAL_PLANS: TrialPlan[] = ["pro", "plus", "max"];
export const isTrialPlan = (v: unknown): v is TrialPlan => v === "pro" || v === "plus" || v === "max";

export const TRIAL_DAYS = 3;
export const TRIAL_DAY_MS = 86_400_000;
/** Charged today to start the trial. */
export const TRIAL_PRICE: Record<TrialPlan, number> = { pro: 1, plus: 1, max: 5 };
/** Cloud hours included during the 3 trial days (unused hours do not carry over). */
export const TRIAL_HOURS: Record<TrialPlan, number> = { pro: 3, plus: 3, max: 5 };
/** Normal monthly price charged when the trial converts. Must match lib/plans.ts. */
export const TRIAL_FULL_PRICE: Record<TrialPlan, number> = { pro: 29, plus: 59, max: 100 };
/** Full cloud hours per month after conversion. Must match lib/plans.ts. */
export const TRIAL_FULL_HOURS: Record<TrialPlan, number> = { pro: 30, plus: 60, max: 100 };
export const TRIAL_PLAN_NAME: Record<TrialPlan, string> = { pro: "Pro", plus: "Plus", max: "Max" };

/** When the first full charge runs for a trial starting at `startMs`. */
export const trialChargeAt = (startMs: number): number => startMs + TRIAL_DAYS * TRIAL_DAY_MS;

/** "25 December 2026" — exact charge date, no hidden terms. */
export function formatTrialDate(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(ms));
}

export type TrialOfferCopy = {
  headline: string;
  chargeAt: number;
  chargeDate: string;
  cancelLine: string;
  hoursLine: string;
};

/** The exact offer wording shown on pricing cards and checkout. */
export function trialOfferCopy(plan: TrialPlan, now = Date.now(), timeZone?: string): TrialOfferCopy {
  const chargeAt = trialChargeAt(now);
  const chargeDate = formatTrialDate(chargeAt, timeZone);
  return {
    headline: `$${TRIAL_PRICE[plan]} for ${TRIAL_DAYS} days, then $${TRIAL_FULL_PRICE[plan]}/month`,
    chargeAt,
    chargeDate,
    cancelLine: `Cancel anytime before ${chargeDate} and pay nothing more.`,
    hoursLine: `Includes ${TRIAL_HOURS[plan]} cloud hours during the trial, then ${TRIAL_FULL_HOURS[plan]} hours every month.`,
  };
}

// ---------------- eligibility: first-time buyers only ----------------
export type TrialHistory = {
  /** Set when a $1/$5 trial was granted (never cleared). */
  trialUsedAt?: number | null;
  /** Set when a full-price plan payment succeeded (never cleared). */
  everPaidAt?: number | null;
  /** Legacy removed-free-trial record on very old accounts. */
  legacyTrial?: boolean;
  /** A paid plan is on the account now (or was, with status ended). */
  hadPaidPlan?: boolean;
  /** Any billingIndex record exists for this account (a past activation). */
  hasBillingRecord?: boolean;
  /** This email already used a trial / paid plan under some account. */
  emailUsed?: boolean;
  /** The deployment owner already has full access. */
  owner?: boolean;
};

export type TrialEligibility = { eligible: boolean; reason: string };

export function trialEligibility(h: TrialHistory): TrialEligibility {
  if (h.owner) return { eligible: false, reason: "owner account already has full access" };
  if (h.trialUsedAt || h.legacyTrial) return { eligible: false, reason: "trial already used" };
  if (h.everPaidAt || h.hadPaidPlan || h.hasBillingRecord) return { eligible: false, reason: "already had a paid plan" };
  if (h.emailUsed) return { eligible: false, reason: "email already used a trial or paid plan" };
  return { eligible: true, reason: "first-time buyer" };
}

// ---------------- hours cap ----------------
/**
 * Cloud-computer seconds allowed right now. During a trial the cap replaces
 * the plan's monthly hours; after conversion the full plan hours apply.
 */
export function pcLimitSeconds(o: {
  trialing?: boolean;
  plan: string;
  planPcSeconds: number | null;
}): number | null {
  if (o.trialing && isTrialPlan(o.plan)) return TRIAL_HOURS[o.plan] * 3600;
  return o.planPcSeconds;
}

// ---------------- trial activation decision (webhook) ----------------
export type TrialActivationDecision = "grant" | "duplicate" | "blocked_trial_used" | "blocked_paid_plan";

/**
 * What a trialing-membership webhook should do, given the account's current
 * billing doc. "duplicate" = the same trial membership seen again (Whop sends
 * both membership.activated and payment.succeeded, and retries deliveries):
 * clear a cancellation flag if needed, but never reset usage / re-grant hours.
 */
export function trialActivationDecision(
  cur: { trialing?: boolean; subscriptionId?: string; trialUsedAt?: number; status?: string; plan?: string; accessUntil?: number } | null | undefined,
  membershipId: string,
  now = Date.now()
): TrialActivationDecision {
  if (cur?.trialing && membershipId && cur.subscriptionId === membershipId) return "duplicate";
  const activePaid = cur?.status === "active" && Number(cur?.accessUntil || 0) > now && cur?.plan && cur.plan !== "free";
  if (activePaid && !cur?.trialing) return "blocked_paid_plan"; // never downgrade a paying account to a trial
  if (cur?.trialUsedAt) return "blocked_trial_used"; // a different membership: one trial per account, ever
  return "grant";
}

// ---------------- in-app trial status / banner ----------------
export type TrialStatus = {
  active: boolean;
  plan: TrialPlan;
  endsAt: number;
  /** Whole days left, rounded up (3 on day one, 1 on the last day, 0 after). */
  daysLeft: number;
  chargeAmount: number;
  chargeDate: string;
  hoursCap: number;
  cancelled: boolean;
  /** Day-2 reminder: the charge is within 2 days and not cancelled. */
  reminder: boolean;
};

export function trialStatus(
  doc: { trialing?: boolean; plan?: string; trialEndsAt?: number; cancelled?: boolean; status?: string } | null | undefined,
  now = Date.now(),
  timeZone?: string
): TrialStatus | null {
  if (!doc?.trialing || !isTrialPlan(doc.plan) || doc.status !== "active") return null;
  const endsAt = Number(doc.trialEndsAt || 0);
  if (!endsAt) return null;
  const msLeft = endsAt - now;
  return {
    active: msLeft > 0,
    plan: doc.plan,
    endsAt,
    daysLeft: Math.max(0, Math.ceil(msLeft / TRIAL_DAY_MS)),
    chargeAmount: TRIAL_FULL_PRICE[doc.plan],
    chargeDate: formatTrialDate(endsAt, timeZone),
    hoursCap: TRIAL_HOURS[doc.plan],
    cancelled: Boolean(doc.cancelled),
    reminder: !doc.cancelled && msLeft > 0 && msLeft <= 2 * TRIAL_DAY_MS,
  };
}

// ---------------- Whop trial variant (auto-created server-side) ----------------
type Env = Record<string, string | undefined>;

/** Manual fallback env id for a plan's trial variant (WHOP_PLAN_PRO_TRIAL etc.), or "". */
export const trialVariantEnvId = (plan: TrialPlan, env: Env = process.env): string =>
  String(env[`WHOP_PLAN_${plan.toUpperCase()}_TRIAL`] ?? "").trim();

/** Reverse map over env + persisted auto-created ids: trial variant id -> plan. */
export function planOfTrialVariantId(
  id: string,
  env: Env = process.env,
  persisted?: Partial<Record<TrialPlan, string>> | null
): TrialPlan | null {
  if (!id) return null;
  for (const p of TRIAL_PLANS) {
    if (trialVariantEnvId(p, env) === id) return p;
    if (persisted?.[p] && persisted[p] === id) return p;
  }
  return null;
}

/**
 * Exact POST /variants body for one trial variant (docs.whop.com Create
 * Variant, checked 22 Dec 2026). Hidden from the public product page so the
 * trial can only be bought through our eligibility-checked checkout;
 * checkout configurations can still sell it.
 */
export function trialVariantBody(plan: TrialPlan, productId: string, accountId?: string): Record<string, unknown> {
  return {
    product_id: productId,
    ...(accountId ? { account_id: accountId } : {}),
    title: `AgenticVenus ${TRIAL_PLAN_NAME[plan]} trial`,
    description: `$${TRIAL_PRICE[plan]} for ${TRIAL_DAYS} days, then $${TRIAL_FULL_PRICE[plan]}/month. Cancel anytime before the trial ends and pay nothing more.`,
    billing_type: "renewal",
    billing_period: 30,
    initial_price: TRIAL_PRICE[plan],
    renewal_price: TRIAL_FULL_PRICE[plan],
    trial_period_days: TRIAL_DAYS,
    currency: "usd",
    visibility: "hidden",
    metadata: { venus_trial_plan: plan, venus_trial: "1" },
  };
}

/** True when a variant object from Whop is exactly our trial variant for `plan`. */
export function isOurTrialVariant(v: any, plan: TrialPlan): boolean {
  if (!v || typeof v !== "object") return false;
  const meta = v.metadata && typeof v.metadata === "object" ? v.metadata : {};
  return (
    String(meta.venus_trial_plan ?? "") === plan &&
    Number(v.trial_period_days) === TRIAL_DAYS &&
    Number(v.initial_price) === TRIAL_PRICE[plan] &&
    Number(v.renewal_price) === TRIAL_FULL_PRICE[plan] &&
    Number(v.billing_period) === 30
  );
}

/** Product id from a retrieved normal variant, across API-version shapes. */
export function productIdOfVariant(v: any): string {
  if (!v || typeof v !== "object") return "";
  const d = v.data && typeof v.data === "object" ? v.data : v;
  return String(
    d.product_id ?? d.product?.id ?? d.access_pass_id ?? d.access_pass?.id ?? ""
  ).trim();
}

/** Account id (biz_...) from a retrieved variant, across shapes. */
export function accountIdOfVariant(v: any): string {
  if (!v || typeof v !== "object") return "";
  const d = v.data && typeof v.data === "object" ? v.data : v;
  return String(d.account_id ?? d.account?.id ?? d.company_id ?? "").trim();
}

export type TrialVariantDeps = {
  env?: Env;
  /** Persisted auto-created id for this plan, if any. */
  persistedId?: string;
  /** GET the normal plan's variant (to derive its product). */
  retrieveVariant: (variantId: string) => Promise<any>;
  /** List variants on a product (to reuse one we already created). */
  listProductVariants: (productId: string) => Promise<any[]>;
  /** POST /variants. */
  createVariant: (body: Record<string, unknown>) => Promise<any>;
  /** Persist the resolved id so later requests never recreate it. */
  save: (plan: TrialPlan, id: string, productId: string) => Promise<void>;
  /** The normal (full-price) Whop variant id configured for this plan. */
  normalVariantId: string;
  companyId?: string;
};

/**
 * Resolve the trial variant id for a plan, creating it on Whop if needed.
 * Order: env fallback id -> persisted id -> an existing matching variant on
 * the same product as the normal plan -> create + persist. Idempotent: once
 * persisted, no Whop call is made. Returns "" when creation is impossible
 * right now (caller falls back to normal checkout; never blocks payment).
 */
export async function resolveTrialVariant(plan: TrialPlan, deps: TrialVariantDeps): Promise<string> {
  const envId = trialVariantEnvId(plan, deps.env ?? process.env);
  if (envId) return envId;
  if (deps.persistedId) return deps.persistedId;
  if (!deps.normalVariantId) return "";
  const normal = await deps.retrieveVariant(deps.normalVariantId);
  const productId = productIdOfVariant(normal);
  if (!productId) return "";
  const existing = (await deps.listProductVariants(productId).catch(() => []))
    .find((v) => isOurTrialVariant(v, plan) && String(v.id ?? "").startsWith("plan_"));
  if (existing) {
    const id = String(existing.id);
    await deps.save(plan, id, productId).catch(() => {});
    return id;
  }
  const accountId = deps.companyId || accountIdOfVariant(normal) || undefined;
  const created = await deps.createVariant(trialVariantBody(plan, productId, accountId));
  const id = String(created?.id ?? created?.data?.id ?? "").trim();
  if (!id.startsWith("plan_")) return "";
  await deps.save(plan, id, productId).catch(() => {});
  return id;
}
