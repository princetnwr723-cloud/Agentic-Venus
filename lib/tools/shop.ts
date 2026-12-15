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

export { signImage, verifyImage, extractProduct, parseHits };

/* ------------------------------------------------------------------ */
/* Reading pages and pictures (network)                                */
/* ------------------------------------------------------------------ */

async function getHtml(url: string): Promise<string> {
  const res = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Language": "en-US,en;q=0.9" } }, 8_000);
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
  const stores = (opts.stores ?? []).map((x) => x.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase()).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x)).slice(0, 3);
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
      const mem = memOf(ctx);
      const lines = items.map((f) => {
        const id = "s" + mem.next++;
        mem.items.set(id, f);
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
];
