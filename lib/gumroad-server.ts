// Server-only. Gumroad payments for paid plans.
//
// How it works (no card details ever touch our server):
//   1. The app asks /api/billing/checkout for a plan. We return that plan's Gumroad
//      product link with a signed `venus` url parameter (uid.plan.signature).
//   2. The person pays on Gumroad. Gumroad then pings /api/billing/gumroad (the
//      "Ping" URL in Gumroad Settings -> Advanced). The ping carries url_params,
//      so we know exactly which account bought which plan, and the signature
//      proves the link came from us.
//   3. We never trust the ping alone: the sale is re-read from Gumroad's API with
//      the seller access token (GUMROAD_ACCESS_TOKEN, already saved on the server)
//      and only a real, paid, not-refunded sale of the right product activates a plan.
//   4. Backup path: the buyer can paste the license key from their Gumroad receipt
//      in the app (Settings -> Plans); /api/billing/activate verifies it with Gumroad.
//
// Server environment:
//   GUMROAD_ACCESS_TOKEN   seller access token (Gumroad Settings -> Advanced -> Applications)
//   GUMROAD_PRODUCT_PRO    product permalink or full URL for Pro   (e.g. agenticvenus-pro)
//   GUMROAD_PRODUCT_PLUS   same for Plus
//   GUMROAD_PRODUCT_MAX    same for Max
//   GUMROAD_SELLER_ID      optional extra check on pings
import { activatePlan, billingSummary, endPlan, isCurrentPlanKey, logEvent, markCancelled, saveUnclaimed, signCheckout, uidByKey, verifyCheckout } from "@/lib/billing-server";
import { isPaid, planById, type PlanId } from "@/lib/plans";
import { RequestError } from "@/lib/request";

const DAY = 86_400_000;
const PERIOD_MS = 31 * DAY; // one monthly Gumroad membership period (+ grace inside activatePlan)

export const gumroadToken = () =>
  (process.env.GUMROAD_ACCESS_TOKEN || process.env.GUMROAD_API_KEY || process.env.GUMROAD_TOKEN || "").trim();

/** The Gumroad product for a plan: env holds a permalink, a product id, or a full gumroad.com URL. */
export function gumroadProduct(plan: PlanId): string {
  const raw = (process.env[`GUMROAD_PRODUCT_${plan.toUpperCase()}`] || "").trim();
  return raw;
}

function productUrl(raw: string): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://gumroad.com/l/${encodeURIComponent(raw)}`;
}

export const gumroadReady = (plan: PlanId) => Boolean(gumroadToken() && gumroadProduct(plan));

/** Exact env NAMES still missing for a plan (names only, never values) — for owner-facing errors. */
export function gumroadMissingEnv(plan?: PlanId): string[] {
  const missing: string[] = [];
  if (!gumroadToken()) missing.push("GUMROAD_ACCESS_TOKEN");
  const plans: PlanId[] = plan ? [plan] : ["pro", "plus", "max"];
  for (const p of plans) if (!gumroadProduct(p)) missing.push(`GUMROAD_PRODUCT_${p.toUpperCase()}`);
  return missing;
}
export const gumroadSetupError = (plan: PlanId) =>
  `Payments for ${planById(plan).name} are not set up yet. Owner: set ${gumroadMissingEnv(plan).join(" and ")} in Vercel (Settings -> Environment Variables), then redeploy. Guide: docs/GUMROAD_SETUP.md.`;

/** Checkout link for one signed-in user + plan. Opens Gumroad's checkout directly (wanted=true). */
export function gumroadCheckoutUrl(uid: string, plan: PlanId, email?: string): string {
  const raw = gumroadProduct(plan);
  if (!raw) throw new RequestError(`Gumroad product for ${planById(plan).name} is not set up yet (GUMROAD_PRODUCT_${plan.toUpperCase()}).`, 503);
  const url = new URL(productUrl(raw));
  url.searchParams.set("wanted", "true");
  url.searchParams.set("venus", `${uid}.${plan}.${signCheckout(uid, plan)}`);
  if (email) url.searchParams.set("email", email);
  return url.toString();
}

async function gum(path: string, init: { method?: string; form?: Record<string, string> } = {}): Promise<any> {
  const token = gumroadToken();
  if (!token) throw new Error("GUMROAD_ACCESS_TOKEN is not set on the server.");
  const r = await fetch(`https://api.gumroad.com/v2${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.success === false) throw new Error(`Gumroad API: ${String(j?.message ?? r.status).slice(0, 160)}`);
  return j;
}

/** Which plan a Gumroad product id / permalink belongs to (from the env setup). */
function planOfProduct(productId: string, permalink: string): PlanId | null {
  for (const plan of ["pro", "plus", "max"] as PlanId[]) {
    const raw = gumroadProduct(plan);
    if (!raw) continue;
    if (raw === productId || raw === permalink) return plan;
    try {
      const tail = new URL(productUrl(raw)).pathname.split("/").filter(Boolean).pop() ?? "";
      if (tail && (tail === permalink || tail === productId)) return plan;
    } catch { /* not a URL */ }
  }
  return null;
}

type Sale = Record<string, any>;

/** The permalink/id tail of a configured product value (permalink, id or full URL all work). */
export function gumroadProductKey(raw: string): string {
  const v = String(raw ?? "").trim();
  if (!/^https?:\/\//i.test(v)) return v;
  try { return new URL(v).pathname.split("/").filter(Boolean).pop() ?? v; } catch { return v; }
}

/** A sale we may honour: paid, not refunded / chargebacked, right product, price covers the plan. */
function saleOk(sale: Sale, plan: PlanId): boolean {
  if (!sale || sale.refunded || sale.chargebacked || sale.disputed) return false;
  const cents = Number(sale.price ?? 0);
  // Gumroad price is in cents. Allow small currency/fee differences, never a free or token payment.
  if (!(cents >= Math.round(planById(plan).price * 100 * 0.8))) return false;
  const byProduct = planOfProduct(String(sale.product_id ?? ""), String(sale.product_permalink ?? ""));
  return byProduct === plan; // unknown product = not one of our plan products: never honour it
}

/** Activate from a verified Gumroad sale. Returns true when the plan is on. */
async function activateFromSale(uid: string, plan: PlanId, sale: Sale): Promise<boolean> {
  const at = Date.parse(String(sale.created_at ?? "")) || Date.now();
  return activatePlan(uid, plan, {
    subscriptionId: sale.subscription_id || sale.subscriptionId ? String(sale.subscription_id ?? sale.subscriptionId) : undefined,
    saleId: String(sale.id ?? sale.sale_id ?? "") || undefined,
    email: sale.email ? String(sale.email) : undefined,
    periodMs: PERIOD_MS,
    at,
  });
}

/**
 * Gumroad Ping (sale / refund / cancellation). Form-encoded, no signature:
 * identity comes from our signed url_params, truth comes from re-reading the sale via the API.
 */
export async function handleGumroadPing(form: Record<string, string>): Promise<{ ok: boolean; note: string }> {
  const seller = (process.env.GUMROAD_SELLER_ID || "").trim();
  if (seller && form.seller_id !== seller) return { ok: false, note: "wrong seller" };

  const resource = String(form.resource_name ?? "sale");
  const saleId = String(form.sale_id ?? "");
  const subscriptionId = String(form.subscription_id ?? "");

  // refund / chargeback: end the plan that this sale powers
  if (resource === "refund" || resource === "dispute" || form.refunded === "true" || form.chargebacked === "true") {
    const hit = (await uidByKey(subscriptionId)) ?? (await uidByKey(saleId));
    if (!hit) return { ok: true, note: "refund for unknown sale" };
    // An old subscription's refund must never end the bigger plan the person has now.
    const key = subscriptionId || saleId;
    if (!(await isCurrentPlanKey(hit.uid, key)) && !(saleId && (await isCurrentPlanKey(hit.uid, saleId)))) {
      await logEvent("gumroad_refund_ignored_old", { uid: hit.uid, saleId, subscriptionId, resource });
      return { ok: true, note: "old sale refund ignored" };
    }
    // The ping itself is unsigned: only end a paid plan when Gumroad's own API confirms the refund.
    if (!saleId || !gumroadToken()) { await logEvent("gumroad_refund_unverified", { uid: hit.uid, saleId, resource }); return { ok: false, note: "refund not verified" }; }
    let sale: Sale;
    try { sale = (await gum(`/sales/${encodeURIComponent(saleId)}`)).sale ?? {}; }
    catch (e) { await logEvent("gumroad_refund_check_failed", { saleId, message: e instanceof Error ? e.message.slice(0, 160) : "failed" }); return { ok: false, note: "refund check failed" }; }
    if (!(sale.refunded || sale.chargebacked || sale.disputed)) {
      await logEvent("gumroad_refund_not_confirmed", { uid: hit.uid, saleId, resource });
      return { ok: false, note: "refund not confirmed by Gumroad" };
    }
    await endPlan(hit.uid, `gumroad ${resource}`);
    await logEvent("gumroad_refund", { uid: hit.uid, saleId, resource });
    return { ok: true, note: "refund handled" };
  }
  // membership cancelled: paid period stays usable, then it simply runs out
  if (resource.includes("cancel")) {
    const hit = await uidByKey(subscriptionId);
    if (hit && (await isCurrentPlanKey(hit.uid, subscriptionId))) { await markCancelled(hit.uid); await logEvent("gumroad_cancelled", { uid: hit.uid, subscriptionId }); }
    else if (hit) await logEvent("gumroad_cancel_ignored_old", { uid: hit.uid, subscriptionId });
    return { ok: true, note: "cancellation handled" };
  }
  if (resource !== "sale") return { ok: true, note: `ignored ${resource}` };

  // who bought what: our signed link parameter first, a known subscription (renewal) second
  let uid = "", plan: PlanId | null = null;
  const venus = String(form["url_params[venus]"] ?? form.venus ?? "");
  const [u, p, sig] = venus.split(".");
  if (u && isPaid(p ?? "") && verifyCheckout(u, p, sig ?? "")) { uid = u; plan = p as PlanId; }
  if (!uid && subscriptionId) {
    const hit = await uidByKey(subscriptionId);
    if (hit && isPaid(hit.plan)) { uid = hit.uid; plan = hit.plan; }
  }
  if (!uid || !plan) {
    await saveUnclaimed(saleId || `gumroad-${Date.now()}`, { provider: "gumroad", email: form.email ?? "", product: form.product_permalink ?? "", at: Date.now() });
    await logEvent("gumroad_unclaimed", { saleId, email: form.email ?? "" });
    return { ok: true, note: "unclaimed sale saved (license key can claim it)" };
  }

  // Truth check: re-read the sale from Gumroad with the seller token. The ping form alone is never
  // proof of payment (anyone can POST one with their own signed checkout link), so no sale id or
  // no token means no activation.
  if (!saleId || !gumroadToken()) {
    await logEvent("gumroad_sale_unverified", { uid, plan, saleId });
    return { ok: false, note: "sale not verified" };
  }
  let sale: Sale;
  try { sale = (await gum(`/sales/${encodeURIComponent(saleId)}`)).sale ?? {}; }
  catch (e) { await logEvent("gumroad_sale_check_failed", { saleId, message: e instanceof Error ? e.message.slice(0, 160) : "failed" }); return { ok: false, note: "sale check failed" }; }
  if (!saleOk(sale, plan)) { await logEvent("gumroad_sale_rejected", { uid, plan, saleId }); return { ok: false, note: "sale not honourable" }; }
  const done = await activateFromSale(uid, plan, { ...sale, id: saleId || sale.id, subscription_id: subscriptionId || sale.subscription_id });
  await logEvent("gumroad_activated", { uid, plan, saleId, done });
  return { ok: true, note: done ? "plan active" : "kept current plan" };
}

/** Backup path: the buyer pastes the license key from their Gumroad receipt. */
export async function activateWithLicense(uid: string, licenseKey: string): Promise<{ plan: PlanId }> {
  const key = licenseKey.trim();
  if (key.length < 8) throw new RequestError("Paste the license key from your Gumroad receipt email.", 400);
  for (const plan of ["max", "plus", "pro"] as PlanId[]) {
    const raw = gumroadProduct(plan);
    if (!raw) continue;
    // license verify needs the product id; a permalink works through product_permalink on newer products,
    // so try both spellings and let Gumroad decide.
    for (const field of ["product_id", "product_permalink"] as const) {
      try {
        const j = await gum("/licenses/verify", { method: "POST", form: { [field]: gumroadProductKey(raw), license_key: key, increment_uses_count: "false" } });
        const purchase: Sale = j.purchase ?? {};
        if (purchase.refunded || purchase.chargebacked) throw new RequestError("That purchase was refunded, so it cannot activate a plan.", 400);
        // The verify call was scoped to this plan's product, so a success already proves the product.
        if (!saleOk({ ...purchase, product_permalink: purchase.product_permalink ?? gumroadProductKey(raw), price: purchase.price ?? Math.round(planById(plan).price * 100) }, plan)) continue;
        // One purchase, one account: a shared license key must not switch plans on for other accounts.
        for (const k of [purchase.subscription_id, purchase.id, purchase.sale_id]) {
          if (!k) continue;
          const owner = await uidByKey(String(k));
          if (owner && owner.uid !== uid) throw new RequestError("That license key is already linked to another AgenticVenus account.", 409);
        }
        const done = await activateFromSale(uid, plan, purchase);
        await logEvent("gumroad_license_activated", { uid, plan, done });
        if (done) return { plan };
        const now = await billingSummary(uid).catch(() => null);
        if (now?.access === "paid" && now.plan === plan) return { plan }; // already active: nothing to do
        throw new RequestError("That purchase is no longer active, or a bigger plan is already active on this account.", 409);
      } catch (e) {
        if (e instanceof RequestError) throw e;
        /* wrong product for this key: try the next one */
      }
    }
  }
  throw new RequestError("That license key did not match any AgenticVenus plan on Gumroad. Check the receipt email and try again.", 404);
}
