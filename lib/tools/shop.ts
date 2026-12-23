// Shop: the agent's personal-shopper tools. Server only.
//   shop.search  finds real products (name, price, store, rating, picture) by reading store pages (JSON-LD / Open Graph).
//   shop.show    draws the product cards in the chat (photo, price, the agent's opinion, top pick, one-click Order now).
// Pictures are never linked straight from a store: the server signs each one and /api/shop/img serves it, so a model-written
// address can never end up in the chat (lib/shop.ts refuses anything else).
import type { Def } from "./plugins";
import { safeFetch } from "./net";
import { webSearch } from "@/lib/web-tools-server";
import { IMG_DATA, MAX_IMG, money, symbolOf } from "@/lib/pay-product";
import { normItem, numOf, shopFence, storeOf, type ShopItem } from "@/lib/shop";
import { NOT_SHOPS, PRODUCTY, UA, decode, extractProduct, parseHits, s, signImage, snippetPrice, verifyImage, type Found, type Hit } from "@/lib/shop-core";
import { STAGE_LABEL, checkoutCard, checkoutPlan, compareOffers, defaultStores, nextOrderStage, orderStageFromText, type OrderStage } from "@/lib/shop-checkout-core";
import { getAdminDb } from "@/lib/firebase-admin";

export { signImage, verifyImage, extractProduct, parseHits };

/* ------------------------------------------------------------------ */
/* Reading pages and pictures (network)                                */
/* ------------------------------------------------------------------ */

async function getHtml(url: string): Promise<string> {
  // Prices/language follow the store's country (India first), never US by default.
  const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  const lang = host.endsWith(".in") ? "en-IN,en;q=0.9" : host.endsWith(".co.uk") ? "en-GB,en;q=0.9" : host.endsWith(".ae") ? "en-AE,en;q=0.9" : host.endsWith(".sg") ? "en-SG,en;q=0.9" : host.endsWith(".au") ? "en-AU,en;q=0.9" : "en-IN,en;q=0.9";
  const res = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Language": lang } }, 8_000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (type && !/html|text|xml/i.test(type)) throw new Error("not a web page");
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, 600_000);
  const dec = new TextDecoder();
  let out = "", n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    out += dec.decode(value, { stream: true });
    if (n > 600_000) { await reader.cancel().catch(() => undefined); break; } // JSON-LD sits in the first part of a page
  }
  return out;
}

/** The picture bytes for /api/shop/img. Only real pictures (never SVG), small, from a public host. */
export async function fetchPicture(url: string): Promise<{ type: string; bytes: Buffer } | null> {
  const res = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "image/avif,image/webp,image/jpeg,image/png,*/*;q=0.5", Referer: new URL(url).origin + "/" } }, 9_000);
  if (!res.ok) return null;
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) return null;
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Buffer[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > 2_500_000) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(Buffer.from(value));
  }
  return n ? { type, bytes: Buffer.concat(chunks) } : null;
}

/* ------------------------------------------------------------------ */
/* Searching                                                           */
/* ------------------------------------------------------------------ */

async function pool<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k]); }
  }));
  return out;
}

export async function findProducts(query: string, opts: { stores?: string[]; budget?: number | null; limit?: number } = {}): Promise<{ items: Found[]; read: number; blocked: number }> {
  const stores = (opts.stores ?? []).map((x) => x.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase()).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x)).slice(0, 5);
  const queries = stores.length ? stores.map((st) => `${query} site:${st}`) : [`${query} buy price`, `${query} best price`];
  const hits: Hit[] = [];
  const settled = await Promise.allSettled(queries.map((q) => webSearch(q)));
  for (const r of settled) if (r.status === "fulfilled") hits.push(...parseHits(r.value));
  const uniq = hits.filter((h, i, a) => a.findIndex((x) => x.url === h.url) === i)
    .filter((h) => { try { return !NOT_SHOPS.test(new URL(h.url).hostname); } catch { return false; } })
    .sort((a, b) => Number(PRODUCTY.test(b.url)) - Number(PRODUCTY.test(a.url)))
    .slice(0, 12);
  let read = 0, blocked = 0;
  const started = Date.now();
  const got = await pool(uniq, 5, async (h): Promise<Found | null> => {
    if (Date.now() - started < 16_000) {
      try {
        const f = extractProduct(await getHtml(h.url), h.url);
        if (f) { read++; return f; }
      } catch { blocked++; }
    }
    // the store blocked us or the page has no product data: keep what the search result itself says (no picture)
    const sp = snippetPrice(h.title + " " + h.text);
    if (!sp || !PRODUCTY.test(h.url)) return null;
    return { name: decode(h.title).replace(/\s*[|\-–—]\s*[^|\-–—]{2,30}$/, "").slice(0, 140), brand: "", price: sp.price, was: null, currency: sp.currency, rating: null, reviews: null, imageUrl: "", gallery: [], url: h.url, store: storeOf(h.url), fromSnippet: true };
  });
  let items = got.filter(Boolean) as Found[];
  const key = (f: Found) => f.store + "|" + f.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").slice(0, 40);
  items = items.filter((f, i, a) => a.findIndex((x) => key(x) === key(f)) === i);
  if (opts.budget) items = items.filter((f) => f.price === null || f.price <= opts.budget! * 1.02);
  return { items: items.slice(0, opts.limit ?? 10), read, blocked };
}

/* ------------------------------------------------------------------ */
/* Short memory: shop.show can use the ref ids of the latest shop.search of the same chat   */
/* ------------------------------------------------------------------ */

type Mem = { at: number; next: number; items: Map<string, Found> };
const MEM = new Map<string, Mem>();
const TTL = 40 * 60_000;
const memOf = (ctx?: { uid?: string; chatId?: string }): Mem => {
  const k = `${ctx?.uid ?? "u"}:${ctx?.chatId ?? "c"}`;
  const now = Date.now();
  if (MEM.size > 400) for (const [key, v] of MEM) if (now - v.at > TTL) MEM.delete(key);
  let m = MEM.get(k);
  if (!m || now - m.at > TTL) { m = { at: now, next: 1, items: new Map() }; MEM.set(k, m); }
  m.at = now;
  return m;
};

const priceLine = (f: Found) => (f.price !== null ? money(f.price, symbolOf(f.currency)) : "price not found");

/** Puts found products in the chat memory and returns their ref ids (shop.show / shop.checkout use them). */
function registerFound(ctx: { uid?: string; chatId?: string } | undefined, items: Found[]): string[] {
  const mem = memOf(ctx);
  return items.map((f) => { const id = "s" + mem.next++; mem.items.set(id, f); return id; });
}
const ordersCol = (uid: string) => getAdminDb().collection("users").doc(uid).collection("shopOrders");

function toItem(f: Found, id: string, extra: Record<string, unknown> = {}): ShopItem | null {
  return normItem({
    id, name: f.name, store: f.store, price: f.price, was: f.was, currency: f.currency, rating: f.rating, reviews: f.reviews, url: f.url,
    image: f.imageUrl ? signImage(f.imageUrl) : "", gallery: f.gallery.map(signImage).filter(Boolean), ...extra,
  });
}

const asList = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  const t = s(v, 20000);
  if (!t) return [];
  try { const j = JSON.parse(t); if (Array.isArray(j)) return j; } catch { /* not JSON */ }
  return [];
};

export const SHOP_TOOLS: Def[] = [
  {
    name: "shop.search",
    description: "Shop: find REAL products in online stores (name, price, store, rating, picture) for a shopping request. Reads store pages on the server in seconds, no computer needed. Use stores to look in the stores the owner named. Then choose the best ones and call shop.show to put the cards in the chat.",
    params: "query:string, budget?:number (max price), stores?:string (comma separated, e.g. \"walmart.com,bestbuy.com\"), limit?:number",
    risk: "read",
    run: async (a, _c, ctx) => {
      const query = s(a.query ?? a.q ?? a.product, 160);
      if (!query) throw new Error("shop.search needs a query, for example {\"query\":\"Sony wireless headphones\"}.");
      const budget = numOf(a.budget ?? a.max_price ?? a.max);
      const stores = s(a.stores ?? a.store ?? a.sites, 200).split(/[,;\s]+/).filter(Boolean);
      const limit = Math.min(12, Math.max(3, Number(a.limit) || 8));
      const { items, read, blocked } = await findProducts(query, { stores, budget, limit });
      if (!items.length) {
        return `Shop found no products for "${query}"${budget ? ` under ${budget}` : ""}${blocked ? ` (${blocked} store page(s) blocked the server)` : ""}. ` +
          `Try other words, another store, or open the store with the cloud browser, read the real prices from the page and call shop.show with name, price, store and url for each product.`;
      }
      const refs = registerFound(ctx, items);
      const lines = items.map((f, i) => {
        const id = refs[i];
        return `${id}. ${f.name} — ${priceLine(f)} — ${f.store}${f.rating ? ` — rating ${f.rating}${f.reviews ? ` (${f.reviews} reviews)` : ""}` : ""}${f.imageUrl ? "" : " — no picture"}${f.fromSnippet ? " — price from the search result, not confirmed on the page" : ""}\n   ${f.url}`;
      });
      return `${items.length} product(s) for "${query}"${budget ? ` under ${budget}` : ""} (${read} store page(s) read${blocked ? `, ${blocked} blocked` : ""}):\n${lines.join("\n")}\n\n` +
        `Now choose the 3 to 6 best for the owner and call shop.show with their ref ids, your honest opinion (take) on each and ONE pick:true. Prices marked "not confirmed" must be checked before an order.`;
    },
  },
  {
    name: "shop.show",
    description: "Shop: draw the product cards in the chat: a photo, the price, the store, YOUR opinion on each product, one top pick and a one-click Order now button. items: [{ref (from shop.search) OR name+price+store+url+image_url, take (your honest opinion, 1-2 short sentences, English), pick?:true on ONE item, badge?:\"Best value\"}]. The cards are added under your reply automatically: do not write them yourself.",
    params: "title?:string, verdict?:string (one sentence: what you would buy and why), items:array",
    risk: "read",
    run: async (a, _c, ctx) => {
      const raw = asList(a.items ?? a.products).slice(0, 8);
      if (!raw.length) throw new Error("shop.show needs items: [{\"ref\":\"s1\",\"take\":\"your opinion\",\"pick\":true}, ...]. Get the ref ids from shop.search.");
      const mem = memOf(ctx);
      const items: ShopItem[] = [];
      const problems: string[] = [];
      raw.forEach((r, i) => {
        const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
        const take = s(o.take ?? o.opinion ?? o.why, 220);
        const ref = s(o.ref ?? o.id, 24);
        let item: ShopItem | null = null;
        const known = ref ? mem.items.get(ref) : undefined;
        if (known) {
          item = toItem(known, ref, { take, pick: o.pick === true, badge: s(o.badge, 24) });
        } else {
          const img = s(o.image_url ?? o.image, 1500);
          const inline = IMG_DATA.test(img) && img.length <= MAX_IMG ? img : "";
          item = normItem({
            id: ref || `p${i + 1}`, name: o.name ?? o.title, store: o.store, price: o.price, was: o.was, currency: o.currency, rating: o.rating, reviews: o.reviews,
            url: o.url, image: inline || (img.startsWith("https://") ? signImage(img) : ""), take, pick: o.pick === true, badge: o.badge,
          }, i);
        }
        if (!item) { problems.push(ref ? `ref "${ref}" is unknown (search again or pass name, price, store, url)` : `item ${i + 1} has no name`); return; }
        if (!item.take) problems.push(`"${item.name}" has no take (your opinion)`);
        items.push(item);
      });
      if (!items.length) throw new Error(`shop.show could not use any item: ${problems.join("; ")}.`);
      if (problems.some((p) => p.includes("no take"))) throw new Error(`Add your opinion (take, 1-2 short sentences) to every item: ${problems.join("; ")}.`);
      if (!items.some((x) => x.pick)) items[0] = { ...items[0], pick: true };
      const spec = { title: s(a.title, 90) || "Products for you", verdict: s(a.verdict ?? a.summary, 300), query: s(a.query, 100), items };
      const top = items.find((x) => x.pick)!;
      return `Cards ready: ${items.length} product(s), top pick "${top.name}".${problems.length ? ` (skipped: ${problems.join("; ")})` : ""}\n` +
        `They are added under your reply automatically. Write ONE short English sentence before them (what you compared and your pick) and ONE closing line asking the owner to choose or tap Order now. Do not repeat the product details.\n\n` +
        shopFence({ title: spec.title, verdict: spec.verdict, query: spec.query, items });
    },
  },

  {
    name: "shop.compare",
    description: "Shop: compare the SAME product's price across several stores (default: Amazon.in, Flipkart, Croma, Reliance Digital for India; Amazon, Walmart, Best Buy, Target otherwise). Groups offers of the same product, names the cheapest store and the real saving. Use it for \"compare prices\", \"cheapest place to buy\", \"kahan sasta milega\". Then shop.show the best offers as cards, or shop.checkout the winner.",
    params: "query:string, stores?:string (comma separated), budget?:number, region?:string (\"india\" for Indian stores)",
    risk: "read",
    run: async (a, _c, ctx) => {
      const query = s(a.query ?? a.q ?? a.product, 160);
      if (!query) throw new Error("shop.compare needs a query, for example {\"query\":\"boAt Airdopes 141\"}.");
      const given = s(a.stores ?? a.store ?? a.sites, 200).split(/[,;\s]+/).filter(Boolean);
      const stores = given.length ? given : defaultStores(`${query} ${s(a.region, 30)}`);
      const budget = numOf(a.budget ?? a.max_price ?? a.max);
      const { items, read, blocked } = await findProducts(query, { stores, budget, limit: 14 });
      if (!items.length) {
        return `No prices found for "${query}" in ${stores.join(", ")}${blocked ? ` (${blocked} store page(s) blocked the server)` : ""}. ` +
          `Try other words or stores, or open the stores with the cloud browser, read the real prices and call shop.compare again is not needed: pass what you saw to shop.show / shop.checkout. Never invent a price.`;
      }
      const refs = registerFound(ctx, items);
      const groups = compareOffers(items.map((f, i) => ({
        ref: refs[i], name: f.name, store: f.store, price: f.price, currency: symbolOf(f.currency),
        rating: f.rating, url: f.url, confirmed: !f.fromSnippet,
      })));
      const lines = groups.slice(0, 5).map((g) => {
        const rows = g.offers.map((o) => `  ${o.ref}. ${o.store} — ${o.price !== null ? money(o.price, o.currency) : "price not found"}${o.rating ? ` · ★${o.rating}` : ""}${o.confirmed ? "" : " · price from search result, not confirmed on the page"}\n     ${o.url}`);
        const head = g.cheapest
          ? `${g.title}\n  Cheapest: ${g.cheapest.store} at ${money(g.cheapest.price!, g.cheapest.currency)}${g.saves ? ` (saves ${money(g.saves, g.cheapest.currency)} vs ${g.priciest!.store})` : ""} · compared in ${g.stores.length} store(s): ${g.stores.join(", ")}`
          : `${g.title}\n  No confirmed price in ${g.stores.join(", ")}`;
        return [head, ...rows].join("\n");
      });
      return `Price comparison for "${query}" across ${stores.join(", ")} (${read} store page(s) read${blocked ? `, ${blocked} blocked` : ""}). Delivery charges are NOT included unless a page said so: say that honestly.\n\n${lines.join("\n\n")}\n\n` +
        `Now shop.show the best 3-6 offers as cards (ref ids above, one pick), or if the owner already chose, go to checkout: open the product page with the cloud browser, add to cart, read the FINAL total and the merchant UPI id from the checkout page, then shop.checkout.`;
    },
  },
  {
    name: "shop.checkout",
    description: "Shop: prepare a checkout and show the owner the exact payment card BEFORE any payment: product, final total, and for UPI the merchant UPI id + amount + tap-to-pay link. This tool NEVER pays. First read the final total (and the merchant UPI id, exactly as printed) from the store checkout page with the cloud browser. Never guess a UPI id or a total. After the owner approves and pays in their own UPI app / the approval card, record the order id with shop.order_update.",
    params: "ref?:string (from shop.search/shop.compare) OR product:string + price:number + store:string + url?:string, qty?:number, delivery?:number, total?:number (final total from the checkout page), payment_method?:upi|card|cod, upi_id?:string (merchant UPI id from the checkout page), payee_name?:string, currency?:string",
    risk: "read",
    run: async (a, _c, ctx) => {
      const known = s(a.ref ?? a.id, 24) ? memOf(ctx).items.get(s(a.ref ?? a.id, 24)) : undefined;
      const plan = checkoutPlan({
        ...a,
        product: a.product ?? a.name ?? known?.name,
        price: a.price ?? known?.price,
        store: a.store ?? known?.store,
        url: a.url ?? known?.url,
        currency: a.currency ?? (known ? symbolOf(known.currency) : undefined),
      });
      if (!plan.product) throw new Error("shop.checkout needs a product: pass ref from shop.search/shop.compare, or product + price + store.");
      return checkoutCard(plan) + `\n\nShow this card to the owner exactly as it is and wait for their approval. ` +
        (plan.missing.length
          ? `Do NOT ask them to pay yet: first get ${plan.missing.join("; ")} from the store checkout page (cloud browser), then call shop.checkout again.`
          : `When the owner approves, call shop.order_update with action:"approved" and these same details to save the order, then the owner pays (UPI in their own app / Allow on the approval card). Payment is never made by you.`);
    },
  },
  {
    name: "shop.order_update",
    description: "Shop: save or update an order record. action:\"approved\" after the owner approved the checkout card (saves it as waiting-for-payment, NOT paid). action:\"paid\" only with the order_id and/or UPI utr the owner or store gave. action:\"tracking\" with tracking_text copied from the store/tracking page. Never mark paid or placed without an order id or UTR.",
    params: "action:approved|paid|tracking, id?:string (saved order id), product?:string, store?:string, total?:number, currency?:string, url?:string, order_id?:string, utr?:string, tracking_text?:string, tracking_url?:string, eta?:string",
    risk: "write",
    run: async (a, _c, ctx) => {
      if (!ctx) throw new Error("Orders can only be saved from a chat.");
      const action = s(a.action, 20).toLowerCase();
      const col = ordersCol(ctx.uid);
      let id = s(a.id, 60);
      let cur: Record<string, any> | null = null;
      if (id) { const d = await col.doc(id).get(); if (d.exists) cur = d.data() as Record<string, any>; }
      if (!cur) {
        if (action !== "approved") throw new Error("No saved order with that id. First shop.checkout, get the owner's approval, then shop.order_update action:\"approved\".");
        const ref = col.doc();
        id = ref.id;
        cur = {
          product: s(a.product ?? a.name, 140), store: s(a.store, 60).toLowerCase(), total: numOf(a.total),
          currency: s(a.currency, 8) || "₹", url: s(a.url, 900), stage: "prepared", chatId: ctx.chatId,
          createdAt: Date.now(), updatedAt: Date.now(),
        };
        if (!cur.product) throw new Error("shop.order_update needs the product name.");
        await ref.set(cur);
      }
      const stage = nextOrderStage((cur.stage as OrderStage) || "prepared", {
        approved: action === "approved",
        ownerSaysPaid: action === "paid",
        orderId: s(a.order_id, 60), utr: s(a.utr, 40),
        trackingText: s(a.tracking_text, 2000),
      });
      const patch: Record<string, unknown> = { stage, updatedAt: Date.now() };
      if (s(a.order_id, 60)) patch.orderId = s(a.order_id, 60);
      if (s(a.utr, 40)) patch.utr = s(a.utr, 40);
      if (s(a.tracking_url, 900).startsWith("https://")) patch.trackingUrl = s(a.tracking_url, 900);
      if (s(a.eta, 80)) patch.eta = s(a.eta, 80);
      if (s(a.tracking_text, 2000)) patch.trackingText = s(a.tracking_text, 500);
      await col.doc(id).set(patch, { merge: true });
      const note = stage === "awaiting_owner_payment"
        ? "Saved. This is NOT paid yet: the owner now pays in their own UPI app (or taps Allow on the approval card). After that, ask for the order id / UTR and call shop.order_update action:\"paid\"."
        : stage === "payment_claimed"
          ? "Saved as payment claimed. Ask the owner for the order id (or UTR) from the store confirmation; without it I cannot honestly call this order placed."
          : `Saved. Status: ${STAGE_LABEL[stage]}.`;
      return `Order ${id}: ${cur.product}${cur.store ? ` · ${cur.store}` : ""}${cur.total ? ` · ${cur.currency}${cur.total}` : ""} — ${STAGE_LABEL[stage]}.${patch.orderId ? ` Order id: ${patch.orderId}.` : ""}${patch.eta ? ` ETA: ${patch.eta}.` : ""}\n${note}`;
    },
  },
  {
    name: "shop.orders",
    description: "Shop: the owner's saved orders with honest status (prepared / waiting for payment / placed / shipped / delivered). With tracking_url it reads that page now and updates the stage from what the page actually says. Use for \"where is my order\", \"order track karo\".",
    params: "id?:string, tracking_url?:string (https tracking page to read now)",
    risk: "read",
    run: async (a, _c, ctx) => {
      if (!ctx) throw new Error("Orders are only available in a chat.");
      const col = ordersCol(ctx.uid);
      const id = s(a.id, 60);
      const rows: Array<{ id: string; d: Record<string, any> }> = [];
      if (id) { const d = await col.doc(id).get(); if (d.exists) rows.push({ id, d: d.data() as Record<string, any> }); }
      else {
        const snap = await col.orderBy("createdAt", "desc").limit(8).get().catch(() => null);
        for (const d of snap?.docs ?? []) rows.push({ id: d.id, d: d.data() as Record<string, any> });
      }
      if (!rows.length) return "No saved orders yet. After a checkout the owner approves, save it with shop.order_update so it can be tracked here.";
      const tUrl = s(a.tracking_url, 900);
      if (tUrl.startsWith("https://") && rows.length) {
        try {
          const html = await getHtml(tUrl);
          const text = decode(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).slice(0, 6000);
          const stage = orderStageFromText(text);
          const first = rows[0];
          if (stage !== "unknown" && stage !== first.d.stage) {
            await col.doc(first.id).set({ stage, trackingUrl: tUrl, updatedAt: Date.now() }, { merge: true });
            first.d = { ...first.d, stage, trackingUrl: tUrl };
          } else if (stage === "unknown") {
            return `I read the tracking page but it did not clearly say the delivery stage, so I will not guess. Current saved status: ${STAGE_LABEL[(first.d.stage as OrderStage) || "unknown"]}. Ask the owner what the page shows, or open it with the cloud browser and pass the exact words as tracking_text to shop.order_update.`;
          }
        } catch (e) {
          return `Could not read that tracking page (${e instanceof Error ? e.message : "error"}). Saved status stays: ${rows.map((r) => `${r.d.product} — ${STAGE_LABEL[(r.d.stage as OrderStage) || "unknown"]}`).join("; ")}. Try opening it with the cloud browser.`;
        }
      }
      return rows.map((r) => {
        const d = r.d;
        return `• ${d.product}${d.store ? ` · ${d.store}` : ""}${d.total ? ` · ${d.currency ?? ""}${d.total}` : ""} — ${STAGE_LABEL[(d.stage as OrderStage) || "unknown"]}${d.orderId ? ` · order ${d.orderId}` : ""}${d.eta ? ` · ETA ${d.eta}` : ""}${d.trackingUrl ? `\n  ${d.trackingUrl}` : ""} (id ${r.id})`;
      }).join("\n");
    },
  },
];
