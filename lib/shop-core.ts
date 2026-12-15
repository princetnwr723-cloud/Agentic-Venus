// Pure parts of the shopping tools (no network, no app imports): signed picture addresses, reading a product page, reading search results.
// Used by lib/tools/shop.ts on the server and by the tests.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { numOf, storeOf } from "./shop.ts";

export const s = (v: unknown, n = 400) => String(v ?? "").trim().slice(0, n);

const DEV_SECRET = randomBytes(32).toString("hex"); // only used when the server has no secret configured (local development)
const secret = () => process.env.SHOP_IMG_SECRET || process.env.ROUTINE_RUNNER_SECRET || DEV_SECRET;
const sign = (body: string) => createHmac("sha256", secret()).update("shop-img:" + body).digest("base64url");
export const MAX_IMG_URL = 1300;

/** "https://cdn.store.com/a.jpg" → "/api/shop/img?u=...&s=...". Empty when the address is not a public https picture. */
export function signImage(url: string): string {
  const u = s(url, 2000);
  if (!/^https:\/\/[^\s]+$/.test(u) || u.length > MAX_IMG_URL) return "";
  try { const x = new URL(u); if (x.username || x.password) return ""; } catch { return ""; }
  const body = Buffer.from(u).toString("base64url");
  return `/api/shop/img?u=${body}&s=${sign(body)}`;
}

/** The picture address inside a signed link, or null when the signature is wrong. */
export function verifyImage(body: string, sig: string): string | null {
  if (!/^[A-Za-z0-9_-]{8,1800}$/.test(body) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const url = Buffer.from(body, "base64url").toString("utf8");
  return /^https:\/\/[^\s]+$/.test(url) ? url : null;
}

/* ------------------------------------------------------------------ */
/* Reading a store page                                                */
/* ------------------------------------------------------------------ */

export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export const decode = (x: string) => x.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

export type Found = {
  name: string; brand: string; price: number | null; was: number | null; currency: string;
  rating: number | null; reviews: number | null; imageUrl: string; gallery: string[]; url: string; store: string; fromSnippet?: boolean;
};

function walkLd(node: any, out: any[], depth = 0) {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) { for (const n of node.slice(0, 40)) walkLd(n, out, depth + 1); return; }
  if (typeof node !== "object") return;
  const t = node["@type"];
  const types = (Array.isArray(t) ? t : [t]).map((x) => String(x ?? ""));
  if (types.some((x) => /^(Product|ProductGroup|IndividualProduct)$/i.test(x))) out.push(node);
  for (const k of ["@graph", "mainEntity", "itemListElement", "item", "hasVariant"]) if (node[k]) walkLd(node[k], out, depth + 1);
}

function offerPrice(offers: any): { price: number | null; currency: string } {
  const list: any[] = Array.isArray(offers) ? offers : offers ? [offers] : [];
  let best: { price: number; currency: string } | null = null;
  for (const o of list.slice(0, 20)) {
    if (!o || typeof o !== "object") continue;
    const spec = Array.isArray(o.priceSpecification) ? o.priceSpecification[0] : o.priceSpecification;
    const p = numOf(o.price ?? o.lowPrice ?? spec?.price);
    if (p === null) continue;
    const cur = s(o.priceCurrency ?? spec?.priceCurrency, 8);
    if (!best || p < best.price) best = { price: p, currency: cur };
  }
  return best ?? { price: null, currency: "" };
}

function ldImages(v: any): string[] {
  const out: string[] = [];
  const add = (x: any) => {
    if (typeof x === "string") out.push(x);
    else if (x && typeof x === "object") add(x.url ?? x.contentUrl);
  };
  if (Array.isArray(v)) v.slice(0, 6).forEach(add); else add(v);
  return out;
}

const metaOf = (html: string, key: string): string => {
  const a = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i").exec(html);
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${key}["']`, "i").exec(html);
  return decode((a ?? b)?.[1] ?? "");
};

const absHttps = (raw: string, base: string): string => {
  try { const u = new URL(decode(raw), base); return u.protocol === "https:" ? u.toString() : ""; } catch { return ""; }
};

/** Name, price, rating and pictures of the ONE product a page is about. Null when the page is not a product page. */
export function extractProduct(html: string, pageUrl: string): Found | null {
  const lds: any[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walkLd(JSON.parse(m[1].trim()), lds); } catch { /* damaged block: next */ }
  }
  const p = lds[0];
  let name = "", brand = "", price: number | null = null, currency = "", rating: number | null = null, reviews: number | null = null;
  let images: string[] = [];
  if (p) {
    name = decode(s(p.name, 200));
    brand = decode(s(typeof p.brand === "object" ? p.brand?.name : p.brand, 60));
    const o = offerPrice(p.offers);
    price = o.price; currency = o.currency;
    const ar = p.aggregateRating;
    rating = numOf(ar?.ratingValue);
    reviews = numOf(ar?.reviewCount ?? ar?.ratingCount);
    images = ldImages(p.image);
  }
  if (!name) name = metaOf(html, "og:title");
  if (price === null) {
    price = numOf(metaOf(html, "product:price:amount") || metaOf(html, "og:price:amount") || metaOf(html, "price"));
    currency = currency || metaOf(html, "product:price:currency") || metaOf(html, "og:price:currency") || metaOf(html, "priceCurrency");
  }
  const og = metaOf(html, "og:image");
  if (og) images.push(og);
  if (!name || (price === null && !images.length)) return null;
  const seen = new Set<string>();
  const pics = images.map((i) => absHttps(i, pageUrl)).filter((u) => u && u.length <= MAX_IMG_URL && !seen.has(u) && seen.add(u));
  return {
    name: name.replace(/\s*[|\-–—]\s*(walmart|best buy|amazon|flipkart|target|ebay)[^|]*$/i, "").slice(0, 140),
    brand, price, was: null, currency: currency || "USD", rating: rating !== null && rating <= 5 ? rating : null, reviews,
    imageUrl: pics[0] ?? "", gallery: pics.slice(1, 4), url: pageUrl, store: storeOf(pageUrl),
  };
}


export type Hit = { title: string; url: string; text: string };

/** webSearch() answers "1. title\n   url\n   snippet" blocks. */
export function parseHits(text: string): Hit[] {
  const hits: Hit[] = [];
  let cur: Hit | null = null;
  for (const line of String(text ?? "").split("\n")) {
    const head = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (head) { cur = { title: head[1].trim(), url: "", text: "" }; hits.push(cur); continue; }
    if (!cur) continue;
    const t = line.trim();
    if (!cur.url && /^https:\/\/\S+$/.test(t)) cur.url = t;
    else if (t) cur.text += (cur.text ? " " : "") + t;
  }
  return hits.filter((h) => h.url);
}

export const NOT_SHOPS = /(^|\.)(google|bing|duckduckgo|youtube|facebook|instagram|twitter|x|reddit|pinterest|quora|wikipedia|tiktok|linkedin)\.[a-z.]+$/i;
export const PRODUCTY = /\/(ip|dp|gp\/product|product|products|p|site|itm|pd|buy)\//i;

/** A price written in a search snippet, e.g. "$14.88" or "₹1,299". */
export const snippetPrice = (t: string): { price: number; currency: string } | null => {
  const m = /(\$|₹|€|£|Rs\.?\s?)\s?(\d[\d,]*(?:\.\d{1,2})?)/.exec(t);
  if (!m) return null;
  const price = numOf(m[2]);
  return price ? { price, currency: /Rs/i.test(m[1]) ? "₹" : m[1] } : null;
};

