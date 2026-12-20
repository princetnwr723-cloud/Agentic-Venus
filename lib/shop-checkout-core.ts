// Pure parts of price comparison, checkout preparation, UPI payment and order tracking.
// No network, no app imports: used by lib/tools/shop.ts on the server and by the tests.
//
// Honest-payment rules that live here (not just in a prompt):
//  - A UPI link is only built for a validated merchant UPI id + a positive INR amount.
//  - Building a link NEVER pays. The owner pays in their own UPI app after approving.
//  - An order is only "placed" / "paid" when there is evidence (order id / UTR the owner
//    or the store gave). Approval alone, or the agent's word, is never evidence.
import { numOf } from "./shop.ts";

const str = (v: unknown, n = 200) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/* ------------------------------------------------------------------ */
/* Price comparison across stores                                      */
/* ------------------------------------------------------------------ */

export type CompareOffer = {
  ref: string; name: string; store: string; price: number | null; currency: string;
  rating: number | null; url: string; confirmed: boolean;
};
export type CompareGroup = {
  key: string; title: string; offers: CompareOffer[];
  cheapest: CompareOffer | null; priciest: CompareOffer | null;
  /** How much the cheapest saves vs the priciest offer of the SAME product, same currency. */
  saves: number | null; stores: string[];
};

const STOP = new Set(["the", "a", "an", "for", "with", "and", "of", "in", "on", "buy", "online", "price", "india", "best", "new", "pack", "combo", "offer", "sale"]);
/** Model-ish tokens decide "same product": words + numbers, colour/size words kept (they change the product). */
export function productKey(name: string): string {
  const toks = str(name, 200).toLowerCase().replace(/[^a-z0-9.]+/g, " ").split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, "")).filter((t) => t.length >= 2 && !STOP.has(t));
  // keep the first 8 meaningful tokens in order: brand + model usually lead the title
  return toks.slice(0, 8).join(" ");
}
const tokenSet = (name: string) => new Set(productKey(name).split(" ").filter(Boolean));
/** Two titles are the same product when they share most model tokens (Jaccard >= 0.6) and share a number/model token if either has one. */
export function sameProduct(a: string, b: string): boolean {
  const A = tokenSet(a), B = tokenSet(b);
  if (!A.size || !B.size) return false;
  const nums = (s: Set<string>) => [...s].filter((t) => /\d/.test(t));
  const na = nums(A), nb = nums(B);
  if (na.length && nb.length && !na.some((t) => nb.includes(t))) return false; // different model numbers = different product
  const inter = [...A].filter((t) => B.has(t)).length;
  return inter / Math.max(A.size, B.size) >= 0.6;
}

/** Groups offers of the same product across stores, cheapest first inside each group. */
export function compareOffers(offers: CompareOffer[]): CompareGroup[] {
  const groups: CompareGroup[] = [];
  for (const o of offers) {
    if (!o.name) continue;
    let g = groups.find((x) => sameProduct(x.title, o.name));
    if (!g) { g = { key: productKey(o.name), title: o.name, offers: [], cheapest: null, priciest: null, saves: null, stores: [] }; groups.push(g); }
    // one offer per store per product: keep the cheaper of duplicates
    const dup = g.offers.findIndex((x) => x.store === o.store && x.currency === o.currency);
    if (dup >= 0) { if ((o.price ?? Infinity) < (g.offers[dup].price ?? Infinity)) g.offers[dup] = o; }
    else g.offers.push(o);
  }
  for (const g of groups) {
    g.offers.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    const priced = g.offers.filter((o) => o.price !== null);
    // only compare prices inside one currency: mixing ₹ and $ would invent a "saving"
    const byCur = new Map<string, CompareOffer[]>();
    for (const o of priced) byCur.set(o.currency, [...(byCur.get(o.currency) ?? []), o]);
    const best = [...byCur.values()].sort((a, b) => b.length - a.length)[0] ?? [];
    g.cheapest = best[0] ?? null;
    g.priciest = best.length > 1 ? best[best.length - 1] : null;
    g.saves = g.cheapest && g.priciest && g.priciest.price! > g.cheapest.price!
      ? Math.round((g.priciest.price! - g.cheapest.price!) * 100) / 100 : null;
    g.stores = [...new Set(g.offers.map((o) => o.store).filter(Boolean))];
    if (g.cheapest) g.title = g.cheapest.name;
  }
  // groups sold in more stores first (a real comparison), then cheapest
  return groups.sort((a, b) => b.stores.length - a.stores.length || (a.cheapest?.price ?? Infinity) - (b.cheapest?.price ?? Infinity));
}

/** Default stores to compare in, by the owner's hint. India first when the hint says so. */
export function defaultStores(hint = ""): string[] {
  if (/\b(india|inr|rupee|₹|rs\.?|amazon\.in|flipkart|myntra|croma)\b/i.test(hint)) {
    return ["amazon.in", "flipkart.com", "croma.com", "reliancedigital.in"];
  }
  return ["amazon.com", "walmart.com", "bestbuy.com", "target.com"];
}

/* ------------------------------------------------------------------ */
/* UPI: the honest payment path                                        */
/* ------------------------------------------------------------------ */

/** A merchant UPI id (VPA): name@bank. Never a phone number alone, never an e-mail guess. */
export const UPI_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,63}@[a-zA-Z][a-zA-Z0-9]{1,31}$/;
export const isUpiId = (v: unknown): v is string => typeof v === "string" && UPI_ID_RE.test(v.trim()) && !/\.(com|in|net|org)$/i.test(v.trim());

export type UpiRequest = { upiId: string; payeeName: string; amount: number; note: string; link: string; qrPayload: string };

/**
 * Builds the standard UPI intent link (upi://pay?pa=..&pn=..&am=..&cu=INR).
 * The same string is the QR payload: any UPI app can scan it as a QR code.
 * This only PREPARES a payment request. Nothing is paid until the owner
 * approves and confirms inside their own UPI app with their PIN.
 */
export function upiRequest(raw: { upiId?: unknown; payeeName?: unknown; amount?: unknown; note?: unknown }): UpiRequest | null {
  const upiId = str(raw.upiId, 80);
  const amount = numOf(raw.amount);
  if (!isUpiId(upiId) || amount === null || amount > 1_000_000) return null;
  const payeeName = str(raw.payeeName, 60) || upiId.split("@")[0];
  const note = str(raw.note, 80);
  const q = new URLSearchParams({ pa: upiId, pn: payeeName, am: amount.toFixed(2), cu: "INR", ...(note ? { tn: note } : {}) });
  const link = `upi://pay?${q.toString()}`;
  return { upiId, payeeName, amount, note, link, qrPayload: link };
}

/** Reads a UPI id + amount out of checkout-page text the agent actually saw (never invented). */
export function upiFromText(text: string): { upiId: string; amount: number | null } | null {
  const t = String(text ?? "").slice(0, 4000);
  const link = /upi:\/\/pay\?([^\s"'<>]+)/i.exec(t);
  if (link) {
    const q = new URLSearchParams(link[1].replace(/&amp;/g, "&"));
    const pa = q.get("pa") ?? "";
    if (isUpiId(pa)) return { upiId: pa, amount: numOf(q.get("am")) };
  }
  const m = /\b([a-zA-Z0-9][a-zA-Z0-9._-]{1,63}@[a-zA-Z][a-zA-Z0-9]{1,31})\b/.exec(t);
  if (m && isUpiId(m[1]) && /\bupi\b/i.test(t)) return { upiId: m[1], amount: null };
  return null;
}

/* ------------------------------------------------------------------ */
/* Checkout + order state (evidence-based, never claimed)              */
/* ------------------------------------------------------------------ */

export type OrderStage = "prepared" | "awaiting_owner_payment" | "payment_claimed" | "placed" | "shipped" | "out_for_delivery" | "delivered" | "cancelled" | "unknown";

export type CheckoutPlan = {
  product: string; store: string; url: string; qty: number;
  unitPrice: number | null; delivery: number | null; total: number | null; currency: string;
  method: "upi" | "card" | "cod" | "unknown";
  upi: UpiRequest | null;
  /** What is still missing before this checkout can be finished honestly. */
  missing: string[];
};

export function checkoutPlan(raw: Record<string, unknown>): CheckoutPlan {
  const qty = Math.min(99, Math.max(1, Math.round(Number(raw.qty) || 1)));
  const unitPrice = numOf(raw.price ?? raw.unit_price);
  const delivery = raw.delivery === 0 || raw.delivery === "0" ? 0 : numOf(raw.delivery);
  const statedTotal = numOf(raw.total);
  const total = statedTotal ?? (unitPrice !== null ? Math.round((unitPrice * qty + (delivery ?? 0)) * 100) / 100 : null);
  const currency = str(raw.currency, 8) || (raw.upi_id || raw.upiId || /upi/i.test(str(raw.payment_method ?? raw.method, 20)) ? "₹" : "$");
  const methodRaw = str(raw.payment_method ?? raw.method, 20).toLowerCase();
  const method: CheckoutPlan["method"] = /upi/.test(methodRaw) ? "upi" : /card/.test(methodRaw) ? "card" : /cod|cash/.test(methodRaw) ? "cod" : raw.upi_id || raw.upiId ? "upi" : "unknown";
  const missing: string[] = [];
  if (!str(raw.product ?? raw.name, 140)) missing.push("product name");
  if (total === null) missing.push("final total from the checkout page (price + delivery)");
  let upi: UpiRequest | null = null;
  if (method === "upi") {
    if (currency !== "₹" && !/inr/i.test(currency)) missing.push("UPI only works in INR: this total is not in rupees");
    else {
      upi = upiRequest({ upiId: raw.upi_id ?? raw.upiId, payeeName: raw.payee_name ?? raw.store, amount: total, note: str(raw.product ?? raw.name, 60) });
      if (!upi) missing.push("the merchant UPI id exactly as shown on the store checkout page (never guess one)");
    }
  }
  return {
    product: str(raw.product ?? raw.name, 140), store: str(raw.store, 60).toLowerCase(), url: str(raw.url, 900),
    qty, unitPrice, delivery, total, currency, method, upi, missing,
  };
}

/** The English checkout card shown to the owner BEFORE any payment. */
export function checkoutCard(p: CheckoutPlan): string {
  const money = (n: number | null) => (n === null ? "not confirmed yet" : `${p.currency}${n.toLocaleString("en-IN")}`);
  const lines = [
    `🧾 **Checkout ready — nothing is paid yet**`,
    `Product: ${p.product || "?"}${p.qty > 1 ? ` × ${p.qty}` : ""}${p.store ? ` · ${p.store}` : ""}`,
    `Price: ${money(p.unitPrice)}${p.delivery !== null ? ` · Delivery: ${p.delivery === 0 ? "Free" : money(p.delivery)}` : " · Delivery: not confirmed"}`,
    `**Total to pay: ${money(p.total)}**`,
  ];
  if (p.upi) {
    lines.push(
      `Pay by UPI to: **${p.upi.payeeName}** · UPI id: \`${p.upi.upiId}\` · Amount: **₹${p.upi.amount.toLocaleString("en-IN")}**`,
      `On your phone, tap to open your UPI app: [Pay ₹${p.upi.amount.toLocaleString("en-IN")} with UPI](${p.upi.link})`,
      `Or scan the QR code on the store checkout page with your UPI app (the QR carries this same UPI id and amount).`,
      `Check the name and amount inside your UPI app before you enter your PIN. I never pay for you and I never see your PIN.`,
    );
  } else if (p.method === "card") {
    lines.push(`Payment: card, through the payment approval card (you tap Allow). I never type card numbers.`);
  } else if (p.method === "cod") {
    lines.push(`Payment: cash on delivery. Keep ${money(p.total)} ready when it arrives.`);
  }
  if (p.missing.length) lines.push(`⚠️ Still needed before paying: ${p.missing.join("; ")}.`);
  lines.push(`After paying, tell me the order id (and the UPI reference/UTR if you have it) and I will track the order. I will not mark it paid or placed without that.`);
  return lines.join("\n");
}

/** Delivery stage from store/tracking text. Unknown stays unknown: never invent progress. */
export function orderStageFromText(text: string): OrderStage {
  const t = String(text ?? "").toLowerCase();
  if (/\b(cancelled|canceled|refunded|returned to seller)\b/.test(t)) return "cancelled";
  if (/\b(delivered|delivery completed|handed over)\b/.test(t)) return "delivered";
  if (/\b(out for delivery|arriving today|delivery agent)\b/.test(t)) return "out_for_delivery";
  if (/\b(shipped|dispatched|on the way|in transit|left the|reached)\b/.test(t)) return "shipped";
  if (/\b(order (placed|confirmed)|payment (successful|received)|thank you for your order)\b/.test(t)) return "placed";
  return "unknown";
}

export const STAGE_LABEL: Record<OrderStage, string> = {
  prepared: "Checkout prepared (not paid)",
  awaiting_owner_payment: "Waiting for you to pay",
  payment_claimed: "You said you paid (no order id yet)",
  placed: "Order placed",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  unknown: "Status not confirmed yet",
};

/**
 * The only honest way an order moves forward: evidence.
 * - approval alone -> awaiting_owner_payment (never "paid")
 * - owner says paid, no ids -> payment_claimed
 * - order id or UTR -> placed (then tracking text can move it further)
 */
export function nextOrderStage(cur: OrderStage, ev: { approved?: boolean; ownerSaysPaid?: boolean; orderId?: string; utr?: string; trackingText?: string }): OrderStage {
  const tracked = ev.trackingText ? orderStageFromText(ev.trackingText) : "unknown";
  if (tracked !== "unknown") return tracked;
  if (str(ev.orderId, 60) || str(ev.utr, 40)) return cur === "delivered" || cur === "cancelled" ? cur : "placed";
  if (ev.ownerSaysPaid) return cur === "placed" || cur === "shipped" ? cur : "payment_claimed";
  if (ev.approved) return cur === "prepared" ? "awaiting_owner_payment" : cur;
  return cur;
}
