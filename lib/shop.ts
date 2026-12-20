// Shopping cards. The agent searches stores, then shows the real products IN THE CHAT as a ```vshop block:
// a photo, the price, the store, a short honest opinion on each product, one top pick and a one-click "Order now" button.
// The block is made by OUR tools (shop.show), never typed by the model, so every picture and link in it was checked on the server.
//
// Pure code (imports only another pure file): used in the browser, on the server and in tests.
import { IMG_DATA, MAX_IMG, money, savingsPct, symbolOf } from "./pay-product.ts";

export type ShopItem = {
  id: string;
  name: string;
  /** "walmart.com", "bestbuy.com" ... */
  store: string;
  price: number | null;
  was: number | null;
  /** "$", "₹", "€" ... */
  currency: string;
  rating: number | null;
  reviews: number | null;
  /** Our own signed picture address (/api/shop/img?...) or a small data: image. Empty = no picture. */
  image: string;
  /** More pictures for the preview (same rules as image), max 3. */
  gallery: string[];
  /** https link to the product page. */
  url: string;
  /** The agent's own opinion, one or two short sentences, in English. */
  take: string;
  /** Short label such as "Best value". */
  badge: string;
  /** The agent's top choice. At most one per block. */
  pick: boolean;
};
export type ShopSpec = { title: string; verdict: string; query: string; items: ShopItem[] };

const str = (v: unknown, n = 200) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** 12.99, "$12.99", "₹1,299", "1.299,00" ... → a number, or null. */
export function numOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 && v < 1e9 ? Math.round(v * 100) / 100 : null;
  const t = String(v ?? "").replace(/[^0-9.,]/g, "");
  if (!/[0-9]/.test(t)) return null;
  const dot = t.lastIndexOf("."), com = t.lastIndexOf(",");
  let n = t;
  if (dot >= 0 && com >= 0) n = com > dot ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (com >= 0) n = t.length - com - 1 <= 2 && t.indexOf(",") === com ? t.replace(",", ".") : t.replace(/,/g, "");
  else if (dot >= 0 && t.indexOf(".") !== dot) n = t.replace(/\./g, "");
  const x = parseFloat(n);
  return Number.isFinite(x) && x > 0 && x < 1e9 ? Math.round(x * 100) / 100 : null;
}

/** Only these pictures are ever drawn: our signed proxy address, or a small inline image. A model-written address is refused. */
export const SHOP_IMG_PATH = /^\/api\/shop\/img\?u=[A-Za-z0-9_-]{8,1800}&s=[A-Za-z0-9_-]{43}$/;
export const shopImgOk = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  if (SHOP_IMG_PATH.test(v)) return true;
  return v.length <= MAX_IMG && IMG_DATA.test(v);
};

const httpsUrl = (v: unknown): string => {
  const u = str(v, 900);
  if (!/^https:\/\/[^\s]+$/.test(u)) return "";
  try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password ? x.toString() : ""; } catch { return ""; }
};

export const storeOf = (url: string, fallback = ""): string => {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return str(fallback, 40).toLowerCase(); }
};

/** Reads one product. Returns null when there is no name. */
export function normItem(raw: any, i = 0): ShopItem | null {
  if (!raw || typeof raw !== "object") return null;
  const name = str(raw.name ?? raw.title, 140);
  if (!name) return null;
  const url = httpsUrl(raw.url ?? raw.link);
  const price = numOf(raw.price);
  let was = numOf(raw.was ?? raw.list_price ?? raw.old_price);
  if (was !== null && price !== null && was <= price) was = null;
  const rating = numOf(raw.rating);
  const reviews = numOf(raw.reviews);
  const gallery = (Array.isArray(raw.gallery) ? raw.gallery : []).filter(shopImgOk).slice(0, 3) as string[];
  return {
    id: str(raw.id ?? `p${i + 1}`, 24).replace(/[^A-Za-z0-9_-]/g, "") || `p${i + 1}`,
    name,
    store: str(raw.store ?? raw.seller ?? storeOf(url), 40).toLowerCase(),
    price, was,
    currency: symbolOf(raw.currency ?? "$") || "$",
    rating: rating !== null && rating <= 5 ? rating : null,
    reviews: reviews !== null ? Math.round(reviews) : null,
    image: shopImgOk(raw.image) ? raw.image : "",
    gallery,
    url,
    take: str(raw.take ?? raw.opinion ?? raw.why, 220),
    badge: str(raw.badge, 24),
    pick: raw.pick === true || raw.top === true,
  };
}

/** The block's JSON → what the card draws. The top pick always comes first; at most one pick. */
export function normShop(raw: any): ShopSpec | null {
  const list: any[] = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw?.products) ? raw.products : Array.isArray(raw) ? raw : [];
  let items = list.slice(0, 12).map((r, i) => normItem(r, i)).filter(Boolean) as ShopItem[];
  if (!items.length) return null;
  const first = items.findIndex((x) => x.pick);
  items = items.map((x, i) => ({ ...x, pick: i === first }));
  if (first > 0) items = [items[first], ...items.slice(0, first), ...items.slice(first + 1)];
  return { title: str(raw?.title, 90), verdict: str(raw?.verdict ?? raw?.summary, 300), query: str(raw?.query, 100), items };
}

export const shopFence = (spec: ShopSpec): string => "```vshop\n" + JSON.stringify(spec) + "\n```";

/* ------------------------------------------------------------------ */
/* What a click sends to the agent                                     */
/* ------------------------------------------------------------------ */

const priceText = (it: ShopItem) => (it.price !== null ? money(it.price, it.currency) : "price on the page");

/** One click on "Order now": the agent takes it from here (the payment itself still needs the owner's approval card). */
export function orderMessage(it: ShopItem): string {
  return `Order this now: ${it.name} for ${priceText(it)} at ${it.store || "the store"}.${it.url ? ` Product page: ${it.url}` : ""}`;
}

/** The owner picks one of the products and wants to know more first. */
export function chooseMessage(it: ShopItem): string {
  return `I choose ${it.name} (${priceText(it)} at ${it.store || "the store"}). Anything I should check before I buy it?`;
}

export const ORDER_PREFIX = /^Order this now:/i;

/* ------------------------------------------------------------------ */
/* Splitting a reply into prose and shop cards                         */
/* ------------------------------------------------------------------ */

export type ShopPiece = { kind: "text"; text: string } | { kind: "vshop"; code: string } | { kind: "shoploading" };

const SHOP_CLOSED = /```vshop[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;
const SHOP_OPEN_TAIL = /```vshop[ \t]*(?:\r?\n[\s\S]*)?$/;

export const hasShop = (text: string) => /```\s*vshop\b/i.test(String(text ?? ""));

/** Prose stays prose, every ```vshop block becomes its own piece. A block still being written shows as "shoploading". */
export function splitShop(text: string): ShopPiece[] {
  const src = String(text ?? "");
  if (!hasShop(src)) return src.trim() ? [{ kind: "text", text: src }] : [];
  const out: ShopPiece[] = [];
  let last = 0;
  for (const m of src.matchAll(SHOP_CLOSED)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: "text", text: src.slice(last, at) });
    out.push({ kind: "vshop", code: m[1] });
    last = at + m[0].length;
  }
  let rest = src.slice(last);
  const tail = SHOP_OPEN_TAIL.exec(rest);
  if (tail) {
    const before = rest.slice(0, tail.index);
    if (before.trim()) out.push({ kind: "text", text: before });
    out.push({ kind: "shoploading" });
    rest = "";
  }
  if (rest.trim()) out.push({ kind: "text", text: rest });
  return out.map((s): ShopPiece => (s.kind === "text" ? { kind: "text", text: s.text.replace(/^\s+|\s+$/g, "") } : s)).filter((s) => s.kind !== "text" || s.text);
}

/* ------------------------------------------------------------------ */
/* Plain text for places that cannot draw cards (Telegram, WhatsApp, email, push)  */
/* ------------------------------------------------------------------ */

export function plainShop(code: string): string {
  let raw: any = null;
  try { raw = JSON.parse(code); } catch { return ""; }
  const spec = normShop(raw);
  if (!spec) return "";
  const lines = spec.items.slice(0, 6).map((it, i) => {
    const pct = savingsPct(it);
    const head = `${it.pick ? "⭐" : "•"} ${it.name} — ${priceText(it)}${pct ? ` (${pct}% off)` : ""}${it.store ? ` · ${it.store}` : ""}${it.rating ? ` · ★${it.rating}` : ""}`;
    return [head, it.take ? `  ${it.take}` : "", it.url ? `  ${it.url}` : ""].filter(Boolean).join("\n");
  });
  return ["🛍️ " + (spec.title || "Products"), spec.verdict, ...lines].filter(Boolean).join("\n");
}

/** The reply with every ```vshop block written as plain lines. A block that is cut off or broken is dropped. */
export function plainShopText(text: string): string {
  const src = String(text ?? "");
  if (!hasShop(src)) return src;
  return src.replace(SHOP_CLOSED, (_m, code: string) => plainShop(code)).replace(SHOP_OPEN_TAIL, "").replace(/\n{3,}/g, "\n\n").trim();
}

/* ------------------------------------------------------------------ */
/* What the agent is told                                              */
/* ------------------------------------------------------------------ */

export const SHOP_PROMPT =
  `\n\nSHOPPING: when the owner wants to buy, compare or find a product ("find me headphones under $400", "best phone under 20000", "order a mouse"), ` +
  `do it like a personal shopper and show REAL products in the chat as cards:\n` +
  `1. shop.search {"query":"Sony headphones","budget":400,"stores":"walmart.com,bestbuy.com"} (look in 2 stores when the owner names them; one search per store is fine). It returns real products with ref ids, price, store, rating and picture status. ` +
  `If it returns too little (a store blocked it), open the product pages with the cloud browser (browser.run), read the real price from the page, and pass what you saw to shop.show.\n` +
  `2. Choose. Pick the 3 to 6 best products for the owner's need and budget. Decide ONE top pick.\n` +
  `3. shop.show {"title":"Best Sony headphones under $400","verdict":"One sentence: which one you would buy and why.","items":[{"ref":"s2","take":"Your honest opinion in one or two short sentences: who it is for, the one real weakness.","pick":true,"badge":"Top pick"},{"ref":"s5","take":"..."}]}. ` +
  `The tool draws the cards (photo, price, store, Order now button) under your reply by itself. NEVER write a vshop block yourself and never paste product pictures or links by hand. For a product you found without shop.search, pass name, price, store, url and image_url instead of ref.\n` +
  `4. Your reply: ONE short English sentence that says what you compared and which one you would buy, then ONE closing line that asks the owner to choose, e.g. "Tell me which one you want, or tap Order now on your pick." Give an honest opinion (also say when a cheaper product is the smarter buy). Never invent a price, rating or product: only what the tools returned. Do not list the products again in words.\n` +
  `5. ORDERING. When the owner taps Order now, their message starts with "Order this now:". That IS the approval to buy that product: open its product page with the cloud browser, choose the options the owner already stated (size, colour; ask only if it is really unclear), add it to the cart, go to checkout with the owner's saved address, and ask for payment through the payment approval card (the owner taps Allow). Never type card numbers, never skip the approval card, never buy anything else, and stop if the total is higher than the price on the card. Tell the owner when the order is placed.\n` +
  `6. COMPARE + UPI + TRACKING. For "compare prices / cheapest / kahan sasta" use shop.compare first (several stores, same product grouped, real saving). At checkout, read the FINAL total and, for UPI, the merchant UPI id exactly as printed on the store checkout page, then call shop.checkout and show its card to the owner BEFORE any payment: it shows the UPI id, amount and a tap-to-pay link. NEVER guess a UPI id, never pay yourself, never ask for a UPI PIN: the owner pays in their own UPI app after approving. Then shop.order_update action:"approved" to save it, and action:"paid" only with the real order id / UTR. Track with shop.orders. Never say paid/placed/shipped without that evidence.\n` +
  `7. LANGUAGE for shopping: write the card texts (verdict, take) and your shopping sentences in clear English, even if the owner wrote in Hinglish or another language, unless the owner asks for another language.`;
