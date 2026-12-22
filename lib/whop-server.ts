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
//   WHOP_PLAN_*_TRIAL     optional manual trial variant ids; normally auto-created (see below)
//   WHOP_ENVIRONMENT      "sandbox" for test mode; anything else = production
import {
  activatePlan, activateTrialPlan, endPlan, isCurrentPlanKey, logEvent, markCancelled,
  markPastDue, recordBillingEmail, saveUnclaimed, signCheckout, trialEligibilityFor,
  uidByKey, verifyCheckout,
} from "@/lib/billing-server";
import {
  resolveTrialVariant, trialOfferCopy, trialVariantEnvId,
  TRIAL_DAYS, TRIAL_HOURS, TRIAL_PLANS, TRIAL_PRICE, type TrialPlan,
} from "@/lib/trial-core";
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

async function whop(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<any> {
  const key = apiKey();
  if (!key) throw new Error("WHOP_API_KEY is not set on the server.");
  const r = await fetch(`${whopApiBase()}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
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

// --- $1/$5 trial variants (automatic, invisible; docs/WHOP_SETUP.md) ---
// One hidden trial variant per plan on the SAME product as the normal plan:
// initial_price $1/$1/$5, trial_period_days 3, renewal_price $29/$59/$100,
// billing_period 30. Created by the server itself with WHOP_API_KEY
// (POST /variants, scope plan:create; product derived from the normal plan
// via GET /variants/{id}), persisted in Firestore ops/whopTrialVariants.
// Env WHOP_PLAN_PRO_TRIAL / _PLUS_TRIAL / _MAX_TRIAL overrides everything
// (manual fallback). Triggers: checkout, billing state, /api/status.
// Failures never block checkout: the buyer simply gets normal pricing and
// the UI is told trial.active=false, so nobody is promised $1 and charged $29.
const trialDoc = () => getAdminDb().collection("ops").doc("whopTrialVariants");
const TRIAL_RETRY_MS = 60 * 60_000; // failed creation retries at most hourly
const WHOP_API_VERSION = "2026-12-19"; // billing_type / trial_eligibility field names

type TrialVariantRecord = {
  ids?: Partial<Record<TrialPlan, string>>;
  productIds?: Partial<Record<TrialPlan, string>>;
  state?: string;
  lastAttemptAt?: number;
  checkedAt?: number;
  lastError?: string;
};
type TrialCache = { record: TrialVariantRecord | null; inflight: Promise<void> | null };
const trialCache: TrialCache =
  ((globalThis as any).__venusTrialVariants ??= { record: null, inflight: null }) as TrialCache;

async function loadTrialRecord(force = false): Promise<TrialVariantRecord> {
  if (trialCache.record && !force) return trialCache.record;
  try {
    const snap = await trialDoc().get();
    trialCache.record = snap.exists ? (snap.data() as TrialVariantRecord) : {};
  } catch { trialCache.record = trialCache.record ?? {}; }
  return trialCache.record;
}

async function saveTrialRecord(patch: TrialVariantRecord): Promise<void> {
  const next = { ...(trialCache.record ?? {}), ...patch,
    ids: { ...(trialCache.record?.ids ?? {}), ...(patch.ids ?? {}) },
    productIds: { ...(trialCache.record?.productIds ?? {}), ...(patch.productIds ?? {}) } };
  trialCache.record = next;
  try { await trialDoc().set(JSON.parse(JSON.stringify(next))); } catch { /* best effort */ }
}

/** Persisted auto-created trial ids (for webhook plan resolution). Never throws. */
export async function persistedTrialPlanIds(): Promise<Partial<Record<TrialPlan, string>>> {
  const record = await loadTrialRecord().catch(() => ({} as TrialVariantRecord));
  return record.ids ?? {};
}

const trialIdsComplete = (record: TrialVariantRecord): boolean =>
  TRIAL_PLANS.every((p) => trialVariantEnvId(p) || record.ids?.[p]);

/** Create any missing trial variants now. Idempotent; safe to call often. */
export async function ensureTrialVariants(): Promise<TrialVariantRecord> {
  const record = await loadTrialRecord();
  if (!apiKey() || trialIdsComplete(record)) return record;
  await saveTrialRecord({ lastAttemptAt: Date.now(), state: "pending" });
  const companyId = String(process.env.WHOP_COMPANY_ID ?? "").trim();
  let lastError = "";
  for (const plan of TRIAL_PLANS) {
    if (trialVariantEnvId(plan) || trialCache.record?.ids?.[plan]) continue;
    try {
      const id = await resolveTrialVariant(plan, {
        persistedId: trialCache.record?.ids?.[plan],
        normalVariantId: whopPlanId(plan),
        companyId: companyId || undefined,
        retrieveVariant: (variantId) =>
          whop(`/variants/${encodeURIComponent(variantId)}`, { headers: { "Api-Version-Date": WHOP_API_VERSION } }),
        listProductVariants: async (productId) => {
          const q = new URLSearchParams();
          q.append("product_ids[]", productId);
          if (companyId) q.set("account_id", companyId);
          const j = await whop(`/variants?${q.toString()}`, { headers: { "Api-Version-Date": WHOP_API_VERSION } });
          return Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : [];
        },
        createVariant: (body) =>
          whop("/variants", {
            method: "POST", body,
            headers: { "Api-Version-Date": WHOP_API_VERSION, "Idempotency-Key": `venus-trial-${plan}-v1` },
          }),
        save: async (p, id, productId) => { await saveTrialRecord({ ids: { [p]: id }, productIds: { [p]: productId } }); },
      });
      if (!id) lastError = `could not create the ${plan} trial variant`;
    } catch (e) {
      lastError = e instanceof Error ? e.message.slice(0, 200) : "trial variant creation failed";
    }
  }
  const done = trialCache.record ?? {};
  const state = trialIdsComplete(done) ? "ready" : "pending";
  await saveTrialRecord({ state, checkedAt: Date.now(), ...(lastError ? { lastError } : {}) });
  await logEvent("whop_trial_variants", { state, ids: TRIAL_PLANS.map((p) => `${p}:${trialVariantEnvId(p) || done.ids?.[p] ? "set" : "missing"}`), ...(lastError ? { lastError } : {}) });
  return trialCache.record ?? {};
}

/**
 * Fire-and-forget trial-variant creation (same pattern as wallets): ready
 * stops all calls, failures retry at most hourly, never throws, never
 * delays the caller.
 */
export function ensureTrialVariantsAuto(): void {
  try {
    if (!apiKey() || trialCache.inflight) return;
    if (trialCache.record && trialIdsComplete(trialCache.record)) return;
    if (trialCache.record?.lastAttemptAt && Date.now() - trialCache.record.lastAttemptAt < TRIAL_RETRY_MS) return;
    const job = (async () => {
      try {
        const record = await loadTrialRecord();
        if (trialIdsComplete(record)) return;
        if (record.lastAttemptAt && Date.now() - record.lastAttemptAt < TRIAL_RETRY_MS) return;
        await ensureTrialVariants();
      } catch (e) {
        console.log(`[whop-trial] automatic variant creation failed, will retry later: ${e instanceof Error ? e.message.slice(0, 200) : "failed"}`);
      } finally {
        trialCache.inflight = null;
      }
    })();
    trialCache.inflight = job;
    try { waitUntil(job); } catch { /* not on Vercel; the promise still runs in-process */ }
  } catch { /* trials must never break checkout or status */ }
}

/** Read-only trial state for /api/status. Never throws, never calls Whop. */
export async function trialVariantsState(): Promise<{ state: string; checkedAt: number | null }> {
  if (!apiKey()) return { state: "not_set_up", checkedAt: null };
  const record = await loadTrialRecord().catch(() => ({} as TrialVariantRecord));
  return {
    state: trialIdsComplete(record) ? "ready" : record.state ?? "pending",
    checkedAt: record.checkedAt ?? null,
  };
}

/**
 * The trial variant id for a checkout happening right now: env / persisted
 * instantly, otherwise one creation attempt (throttled hourly on failure).
 * "" means: sell the normal plan instead, honestly.
 */
async function trialVariantIdNow(plan: TrialPlan): Promise<string> {
  const envId = trialVariantEnvId(plan);
  if (envId) return envId;
  const record = await loadTrialRecord();
  if (record.ids?.[plan]) return record.ids[plan] as string;
  if (record.lastAttemptAt && Date.now() - record.lastAttemptAt < TRIAL_RETRY_MS && record.state !== "ready") return "";
  try {
    const done = await ensureTrialVariants();
    return done.ids?.[plan] ?? "";
  } catch { return ""; }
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
  /** Trial truth for the UI: active only when this checkout really charges the trial price today. */
  trial: {
    eligible: boolean;
    active: boolean;
    price: number;
    days: number;
    hoursCap: number;
    fullPrice: number;
    chargeAt: number;
  };
};

/** Creates a Whop checkout for one signed-in user + plan, bound by signed metadata. */
export async function createWhopCheckout(uid: string, plan: PaidPlan, origin: string, email?: string): Promise<WhopCheckout> {
  ensureWalletsAuto(); // Apple/Google Pay domain registration, automatic + invisible; never blocks checkout
  ensureTrialVariantsAuto(); // $1/$5 trial variants, automatic + invisible; never blocks checkout
  const normalPlanId = whopPlanId(plan);
  if (!normalPlanId) throw new RequestError(whopSetupError(plan), 503);

  // First-time buyers get the trial variant; everyone else normal pricing.
  let eligible = false;
  try { eligible = (await trialEligibilityFor(uid, email)).eligible; } catch { eligible = false; }
  const trialId = eligible ? await trialVariantIdNow(plan) : "";
  const trial = Boolean(trialId);
  // Per-email guard: remember the account email now, so a fresh account with
  // the same email gets no second trial even if payment uses another email.
  if (trial && email) await recordBillingEmail(email, uid);
  const planId = trial ? trialId : normalPlanId;

  const metadata: Record<string, string> = {
    venus_uid: uid, venus_plan: plan, venus_sig: signCheckout(uid, plan, trial),
    ...(trial ? { venus_trial: "1" } : {}),
  };
  const companyId = String(process.env.WHOP_COMPANY_ID ?? "").trim();
  const body: Record<string, unknown> = {
    variant_id: planId,
    metadata,
    redirect_url: `${origin.replace(/\/$/, "")}/checkout?plan=${plan}&provider=whop`,
    // Second lock: Whop itself skips the trial for anyone who held this variant.
    ...(trial ? { trial_eligibility: "once_per_variant" } : {}),
  };
  if (companyId) body.account_id = companyId;
  const j = await whop("/checkout_configurations", {
    method: "POST", body,
    ...(trial ? { headers: { "Api-Version-Date": WHOP_API_VERSION } } : {}),
  });
  const id = String(j.id ?? j.data?.id ?? "");
  const url = String(j.purchase_url ?? j.data?.purchase_url ?? "");
  if (!id && !url) throw new Error("Whop did not return a checkout.");
  await logEvent("whop_checkout_created", { uid, plan, checkoutConfiguration: id, trial, eligible });
  const offer = trialOfferCopy(plan);
  return {
    provider: "whop", checkoutConfiguration: id, url, whopPlanId: planId,
    environment: whopEnvironment(), metadata,
    trial: {
      eligible, active: trial,
      price: TRIAL_PRICE[plan], days: TRIAL_DAYS, hoursCap: TRIAL_HOURS[plan],
      fullPrice: planById(plan).price, chargeAt: offer.chargeAt,
    },
  };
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

  const action = classifyWhopEvent(event, {
    verifySig: verifyCheckout,
    trialPlanIds: await persistedTrialPlanIds(),
  });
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
        if (action.trial) {
          // $1/$5 trial start: capped hours until trial end. Duplicates of the
          // same membership never re-grant; a second trial is refused + saved.
          const decision = await activateTrialPlan(uid, plan, {
            subscriptionId: action.membershipId || undefined,
            saleId: action.paymentId || undefined,
            email: action.email || undefined,
            trialEndsAt: action.trialEndsAt,
            provider: "whop", manageUrl: action.manageUrl || undefined,
          });
          if (decision === "blocked_trial_used" || decision === "blocked_paid_plan") {
            await saveUnclaimed(action.paymentId || action.membershipId || `whop-${Date.now()}`,
              { provider: "whop", email: action.email, plan, membershipId: action.membershipId, note: `trial refused: ${decision}`, at: Date.now() });
          }
          if ((decision === "grant" || decision === "duplicate") && action.cancelAtPeriodEnd) await markCancelled(uid);
          await logEvent("whop_trial", { uid, plan, membershipId: action.membershipId, paymentId: action.paymentId, decision });
          note = decision === "grant" ? "trial active" : decision === "duplicate" ? "trial already active" : `trial refused: ${decision}`;
          break;
        }
        await cancelOldWhopMembership(uid, action.membershipId, plan);
        const done = await activatePlan(uid, plan, {
          subscriptionId: action.membershipId || undefined,
          saleId: action.paymentId || undefined,
          email: action.email || undefined,
          periodMs: action.periodMs, at: action.at,
          provider: "whop", manageUrl: action.manageUrl || undefined,
        });
        if (done) await recordBillingEmail(action.email || undefined, uid);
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

// --- Apple Pay & Google Pay on our own domain (fully automatic) ---
// No button and no owner account: the server registers www +
// apex with Whop's Domains API by itself (apple_pay capability only; never
// registration/website/DNS, so the live site is untouched). Whop fetches
// public/.well-known/apple-developer-merchantid-domain-association from the
// deployed site and registers the domain with Apple. One ready domain clears
// both wallets in the embedded checkout's express row. Triggers:
// createWhopCheckout and /api/status, fire-and-forget via waitUntil, throttled
// to one attempt an hour until ready, then never again. State persists in
// Firestore ops/whopWallets and is exposed read-only in /api/status.
import { waitUntil } from "@vercel/functions";
import {
  findWalletDomain, walletAutoDue, walletCreateBody, walletDomainOf, walletDomains,
  walletEnrollBody, walletFileUrl, walletSummary, type WalletAutoRecord, type WalletDomain,
} from "@/lib/whop-wallet-core";

export type WalletStatus = {
  configured: boolean;
  state: string;
  message: string;
  domains: WalletDomain[];
  fileLive: boolean | null;
};

async function walletFileLive(domain: string): Promise<boolean> {
  try {
    const r = await fetch(walletFileUrl(domain), { signal: AbortSignal.timeout(8_000), cache: "no-store" });
    return r.ok && (await r.text()).trim().length > 20;
  } catch { return false; }
}

async function listWalletDomains(): Promise<unknown> {
  const companyId = String(process.env.WHOP_COMPANY_ID ?? "").trim();
  return whop(`/domains${companyId ? `?account_id=${encodeURIComponent(companyId)}` : ""}`);
}

/** Current wallet state per domain. Throws a clear error when WHOP_API_KEY is missing. */
export async function walletStatus(): Promise<WalletStatus> {
  const domains = walletDomains();
  if (!apiKey()) return {
    configured: false, state: "not_set_up", domains: domains.map((d) => walletDomainOf(d, null)),
    message: "WHOP_API_KEY is not set in Vercel (Settings -> Environment Variables). Registration starts automatically once it is set and the site redeploys.",
    fileLive: null,
  };
  const list = await listWalletDomains().catch(() => null);
  const rows = domains.map((d) => walletDomainOf(d, findWalletDomain(list, d)));
  const s = walletSummary(rows);
  return { configured: true, state: s.state, message: s.message, domains: rows, fileLive: await walletFileLive(domains[0]) };
}

/** Register / re-check every domain. Idempotent; called only by ensureWalletsAuto. */
export async function enableWallets(): Promise<WalletStatus> {
  if (!apiKey()) return walletStatus();
  const domains = walletDomains();
  const fileLive = await walletFileLive(domains[0]);
  const list = await listWalletDomains().catch(() => null);
  const rows: WalletDomain[] = [];
  for (const domain of domains) {
    try {
      const existing = findWalletDomain(list, domain);
      let row: any = existing;
      if (!existing) {
        row = await whop("/domains", { method: "POST", body: walletCreateBody(domain) });
      } else if (!existing.apple_pay) {
        row = await whop(`/domains/${encodeURIComponent(String(existing.id))}`, { method: "PATCH", body: walletEnrollBody() });
      } else if (String(existing.apple_pay.state) !== "ready") {
        // pending / action_required: ask Whop to check the file again.
        row = await whop(`/domains/${encodeURIComponent(String(existing.id))}/check`, { method: "POST", body: {} })
          .catch(() => existing);
      }
      rows.push(walletDomainOf(domain, row?.data ?? row));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Whop rejected the request.";
      rows.push({ domain, state: "action_required", message: msg.slice(0, 240) });
    }
  }
  const s = walletSummary(rows);
  await logEvent("whop_wallet_domains", { state: s.state, fileLive, domains: rows.map((r) => `${r.domain}:${r.state}`) });
  return {
    configured: true, state: s.state, domains: rows, fileLive,
    message: !fileLive && s.state !== "ready"
      ? "The verification file is not live on the website yet. Registration retries automatically after the deploy."
      : s.message,
  };
}

// --- Automatic wallet registration driver ---
const walletDoc = () => getAdminDb().collection("ops").doc("whopWallets");

type WalletAutoCache = { record: WalletAutoRecord | null; inflight: Promise<void> | null };
const walletCache: WalletAutoCache =
  ((globalThis as any).__venusWalletAuto ??= { record: null, inflight: null }) as WalletAutoCache;

async function loadWalletRecord(): Promise<WalletAutoRecord | null> {
  if (walletCache.record) return walletCache.record;
  try {
    const snap = await walletDoc().get();
    if (snap.exists) walletCache.record = snap.data() as WalletAutoRecord;
  } catch { /* persisted state is best effort; in-process cache still throttles */ }
  return walletCache.record;
}

async function saveWalletRecord(record: WalletAutoRecord): Promise<void> {
  walletCache.record = record;
  try { await walletDoc().set(JSON.parse(JSON.stringify(record))); } catch { /* best effort */ }
}

/** Last known wallet state for /api/status. Never throws, never calls Whop. */
export async function walletAutoState(): Promise<{ state: string; domains: WalletDomain[]; checkedAt: number | null }> {
  if (!apiKey()) return { state: "not_set_up", domains: walletDomains().map((d) => walletDomainOf(d, null)), checkedAt: null };
  const record = await loadWalletRecord().catch(() => null);
  return {
    state: record?.state ?? "not_set_up",
    domains: record?.domains ?? walletDomains().map((d) => walletDomainOf(d, null)),
    checkedAt: record?.checkedAt ?? null,
  };
}

/**
 * Fire-and-forget: make sure Apple Pay / Google Pay domain registration has
 * happened. Safe to call on every checkout/status request — ready stops all
 * calls, pending retries at most hourly, failures only log. Never throws and
 * never delays the caller.
 */
export function ensureWalletsAuto(): void {
  try {
    if (!apiKey() || walletCache.inflight) return;
    if (walletCache.record && !walletAutoDue(walletCache.record)) return;
    const job = (async () => {
      try {
        const record = await loadWalletRecord();
        if (!walletAutoDue(record)) return;
        // Claim the attempt first so other instances/requests throttle too.
        await saveWalletRecord({ state: record?.state ?? "pending", domains: record?.domains, lastAttemptAt: Date.now(), checkedAt: record?.checkedAt });
        const status = await enableWallets();
        await saveWalletRecord({ state: status.state as WalletAutoRecord["state"], domains: status.domains, lastAttemptAt: Date.now(), checkedAt: Date.now() });
        console.log(`[whop-wallets] automatic registration: ${status.state} (${status.domains.map((d) => `${d.domain}:${d.state}`).join(", ")})`);
      } catch (e) {
        console.log(`[whop-wallets] automatic registration failed, will retry later: ${e instanceof Error ? e.message.slice(0, 200) : "failed"}`);
      } finally {
        walletCache.inflight = null;
      }
    })();
    walletCache.inflight = job;
    try { waitUntil(job); } catch { /* not on Vercel; the promise still runs in-process */ }
  } catch { /* wallets must never break checkout or status */ }
}
