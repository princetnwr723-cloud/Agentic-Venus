// Handoff links: the agent does the searching and choosing, then hands the owner ONE
// link that opens in their OWN browser with everything the URL can carry already
// selected, so only payment is left. The agent never pays.
//
// Honesty rule (the whole point of this file): a selection is only listed under
// `carried` when it is verifiably present in the URL itself. Anything the site does
// not accept in the URL (IRCTC train search, a specific seat, a variant with no
// permalink) goes under `tap` with the exact thing to tap. Never claim "selected"
// for something the link does not carry.
//
// Pure code, no I/O: used by the handoff.link tool, the chat card, plain-text
// channels (Telegram/WhatsApp/push) and tests.

export type LocaleInfo = { locale: string; currency: string; gl: string; hl: string; timeZone: string };

const TZ_LOCALE: Record<string, LocaleInfo> = {
  "Asia/Kolkata": { locale: "en-IN", currency: "INR", gl: "IN", hl: "en-IN", timeZone: "Asia/Kolkata" },
  "Asia/Calcutta": { locale: "en-IN", currency: "INR", gl: "IN", hl: "en-IN", timeZone: "Asia/Kolkata" },
  "Asia/Dubai": { locale: "en-AE", currency: "AED", gl: "AE", hl: "en", timeZone: "Asia/Dubai" },
  "Asia/Singapore": { locale: "en-SG", currency: "SGD", gl: "SG", hl: "en", timeZone: "Asia/Singapore" },
  "Europe/London": { locale: "en-GB", currency: "GBP", gl: "GB", hl: "en-GB", timeZone: "Europe/London" },
  "America/New_York": { locale: "en-US", currency: "USD", gl: "US", hl: "en", timeZone: "America/New_York" },
  "America/Chicago": { locale: "en-US", currency: "USD", gl: "US", hl: "en", timeZone: "America/Chicago" },
  "America/Denver": { locale: "en-US", currency: "USD", gl: "US", hl: "en", timeZone: "America/Denver" },
  "America/Los_Angeles": { locale: "en-US", currency: "USD", gl: "US", hl: "en", timeZone: "America/Los_Angeles" },
  "Australia/Sydney": { locale: "en-AU", currency: "AUD", gl: "AU", hl: "en", timeZone: "Australia/Sydney" },
};

const COUNTRY_CURRENCY: Record<string, string> = {
  IN: "INR", US: "USD", GB: "GBP", AE: "AED", SG: "SGD", AU: "AUD", CA: "CAD",
  DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", JP: "JPY", PK: "PKR",
  BD: "BDT", NP: "NPR", LK: "LKR", SA: "SAR", QA: "QAR", KW: "KWD", MY: "MYR", TH: "THB",
};

/**
 * The owner's locale from whatever we know: an explicit locale, their time zone
 * (the iPad reports Asia/Kolkata even when the cloud browser sits in the US), or a
 * country code. India -> en-IN + ₹, never US dollars by accident.
 */
export function localeFor(input?: { locale?: string; timeZone?: string; country?: string } | null): LocaleInfo {
  const tz = String(input?.timeZone ?? "").trim();
  if (tz && TZ_LOCALE[tz]) {
    const base = TZ_LOCALE[tz];
    const loc = String(input?.locale ?? "").trim();
    // keep the owner's language, but the money/country follow where they are
    return loc && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(loc) ? { ...base, locale: loc, hl: loc } : base;
  }
  const loc = String(input?.locale ?? "").trim();
  const country = String(input?.country ?? "").trim().toUpperCase() || (/-([A-Za-z]{2})$/.exec(loc)?.[1] ?? "").toUpperCase();
  if (country && COUNTRY_CURRENCY[country]) {
    return {
      locale: loc || `en-${country}`, currency: COUNTRY_CURRENCY[country], gl: country,
      hl: loc || `en-${country}`, timeZone: tz || "UTC",
    };
  }
  if (tz.startsWith("Asia/Kolkata") || tz.startsWith("Asia/Calcutta")) return TZ_LOCALE["Asia/Kolkata"];
  return { locale: loc || "en-US", currency: "USD", gl: "US", hl: loc || "en", timeZone: tz || "UTC" };
}

export const CURRENCY_SYMBOL: Record<string, string> = {
  INR: "₹", USD: "$", GBP: "£", EUR: "€", AED: "د.إ", SGD: "S$", AUD: "A$", CAD: "C$",
  JPY: "¥", PKR: "Rs ", BDT: "৳", NPR: "Rs ", LKR: "Rs ", SAR: "SAR ", QAR: "QAR ", KWD: "KWD ", MYR: "RM", THB: "฿",
};

/** "₹4,599" in Indian grouping for INR, normal grouping otherwise. */
export function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "";
  const cur = String(currency || "USD").toUpperCase();
  const sym = CURRENCY_SYMBOL[cur] ?? `${cur} `;
  try {
    const n = new Intl.NumberFormat(cur === "INR" ? "en-IN" : "en-US", { maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
    return `${sym}${n}`;
  } catch {
    return `${sym}${Math.round(amount).toLocaleString("en-US")}`;
  }
}

/* ------------------------------------------------------------------ dates */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

function realDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? iso(y, m, d) : null;
}

/** Any date the owner/model wrote -> ISO yyyy-mm-dd, or null. Day-first for slash dates (India). */
export function parseDateLoose(value: unknown, todayISO?: string): string | null {
  const t = String(value ?? "").trim();
  if (!t) return null;
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayISO ?? "")) ? String(todayISO) : new Date().toISOString().slice(0, 10);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t); // 28/12/2026 (day first)
  if (m) return realDate(+m[3], +m[2], +m[1]) ?? realDate(+m[3], +m[1], +m[2]);
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?$/.exec(t); // 28 Dec / 28 December 2026
  if (m && MONTHS[m[2].toLowerCase()]) return realDate(m[3] ? +m[3] : +today.slice(0, 4), MONTHS[m[2].toLowerCase()], +m[1]);
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t); // Dec 28, 2026
  if (m && MONTHS[m[1].toLowerCase()]) return realDate(m[3] ? +m[3] : +today.slice(0, 4), MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}

/**
 * A travel/booking date is never in the past. The iPad bug typed the year 2023 for a
 * December trip: a past year is bumped forward to the next time that day comes round
 * (>= today), keeping month and day. Returns ISO, or null when unparseable.
 */
export function resolveFutureDate(value: unknown, todayISO?: string): string | null {
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayISO ?? "")) ? String(todayISO) : new Date().toISOString().slice(0, 10);
  let d = parseDateLoose(value, today);
  if (!d) return null;
  let guard = 0;
  while (d < today && guard++ < 10) {
    const [y, mo, da]: number[] = d.split("-").map(Number);
    d = realDate(y + 1, mo, da) ?? realDate(y + 1, mo, da - 1) ?? d; // 29 Feb -> 28 Feb next year
    if (d < today && guard >= 10) break;
  }
  return d;
}

/** "Mon, 28 Dec 2026" for cards and summaries. */
export function prettyDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ""));
  if (!m) return String(isoDate ?? "");
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[dt.getUTCDay()]}, ${+m[3]} ${months[+m[2] - 1]} ${m[1]}`;
}

/* ------------------------------------------------------------ handoff card */

export type HandoffKind = "flight" | "hotel" | "shopping" | "train" | "food" | "tickets" | "generic";

export type Handoff = {
  kind: HandoffKind;
  /** What was chosen, in plain English: "Delhi → Mumbai · IndiGo 6E-2041" */
  title: string;
  /** One line of detail: dates, passengers, room, variant... */
  detail: string;
  /** Price text exactly as seen, e.g. "₹4,599". Empty when no price was verified. */
  price: string;
  url: string;
  site: string;
  /** Selections verifiably carried by the URL. */
  carried: string[];
  /** Exact things the owner still has to tap (never hidden). */
  tap: string[];
};

const str = (v: unknown, n = 200) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const list = (v: unknown, n = 8) => (Array.isArray(v) ? v.map((x) => str(x, 120)).filter(Boolean).slice(0, n) : []);

export function httpsOnly(v: unknown): string {
  const u = str(v, 1200);
  if (!/^https:\/\/[^\s]+$/.test(u)) return "";
  try {
    const x = new URL(u);
    return x.protocol === "https:" && !x.username && !x.password ? x.toString() : "";
  } catch { return ""; }
}

/** Reads a handoff card back. Returns null without a title and a real https link. */
export function normHandoff(raw: any): Handoff | null {
  if (!raw || typeof raw !== "object") return null;
  const url = httpsOnly(raw.url);
  const title = str(raw.title, 140);
  if (!url || !title) return null;
  const kinds: HandoffKind[] = ["flight", "hotel", "shopping", "train", "food", "tickets", "generic"];
  let site = str(raw.site, 60).toLowerCase();
  if (!site) { try { site = new URL(url).hostname.replace(/^www\./, ""); } catch { site = ""; } }
  const tap = list(raw.tap);
  return {
    kind: kinds.includes(raw.kind) ? raw.kind : "generic",
    title, detail: str(raw.detail, 220), price: str(raw.price, 40), url, site,
    carried: list(raw.carried),
    tap: tap.length ? tap : ["Check the details, then pay"],
  };
}

export const handoffFence = (h: Handoff): string => "```vhandoff\n" + JSON.stringify(h) + "\n```";

const HANDOFF_CLOSED = /```vhandoff[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;
export const hasHandoff = (text: string) => /```\s*vhandoff\b/i.test(String(text ?? ""));

export type HandoffPiece = { kind: "text"; text: string } | { kind: "vhandoff"; code: string };

export function splitHandoff(text: string): HandoffPiece[] {
  const src = String(text ?? "");
  if (!hasHandoff(src)) return src.trim() ? [{ kind: "text", text: src }] : [];
  const out: HandoffPiece[] = [];
  let last = 0;
  for (const m of src.matchAll(HANDOFF_CLOSED)) {
    const at = m.index ?? 0;
    if (at > last && src.slice(last, at).trim()) out.push({ kind: "text", text: src.slice(last, at).trim() });
    out.push({ kind: "vhandoff", code: m[1] });
    last = at + m[0].length;
  }
  const rest = src.slice(last).replace(/```vhandoff[ \t]*(?:\r?\n[\s\S]*)?$/, "").trim();
  if (rest) out.push({ kind: "text", text: rest });
  return out;
}

/** Plain lines for Telegram / WhatsApp / email / push, where cards cannot draw. */
export function plainHandoff(code: string): string {
  let raw: any = null;
  try { raw = JSON.parse(code); } catch { return ""; }
  const h = normHandoff(raw);
  if (!h) return "";
  return [
    `🔗 Ready for you: ${h.title}${h.price ? ` — ${h.price}` : ""}`,
    h.detail,
    h.carried.length ? `Already selected in the link: ${h.carried.join(", ")}` : "",
    `You only need to: ${h.tap.join("; ")}`,
    `Open & pay: ${h.url}`,
  ].filter(Boolean).join("\n");
}

export function plainHandoffText(text: string): string {
  const src = String(text ?? "");
  if (!hasHandoff(src)) return src;
  return src.replace(HANDOFF_CLOSED, (_m, code: string) => plainHandoff(code)).replace(/\n{3,}/g, "\n\n").trim();
}

/* ------------------------------------------------------------- verification */

/** True only when every token really is in the URL (decoded). This gates `carried`. */
export function urlCarries(url: string, tokens: string[]): boolean {
  let hay = String(url ?? "");
  try { hay = decodeURIComponent(hay.replace(/\+/g, " ")); } catch { /* keep raw */ }
  const low = hay.toLowerCase();
  return tokens.every((t) => t && low.includes(String(t).toLowerCase()));
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/* ---------------------------------------------------------------- builders */

export type FlightInput = {
  from: string; to: string; depart: string; returnDate?: string;
  passengers?: number; cabin?: string; airline?: string; flightNo?: string;
  price?: number | string; locale?: LocaleInfo; today?: string;
};

/**
 * Google Flights with the whole search in the link: route, dates, passengers and
 * cabin ride in the `q` text Google parses, money/language in curr/hl/gl. A specific
 * flight cannot be pre-selected by URL, so choosing it stays an honest `tap` step.
 */
export function flightHandoff(input: FlightInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const from = str(input.from, 60), to = str(input.to, 60);
  const depart = resolveFutureDate(input.depart, input.today) ?? str(input.depart, 20);
  const retRaw = input.returnDate ? parseDateLoose(input.returnDate, input.today) : null;
  const ret = retRaw && retRaw >= depart ? retRaw : null; // a return before departure is dropped, never bumped a year
  const pax = clampInt(input.passengers, 1, 9, 1);
  const cabin = /business/i.test(String(input.cabin ?? "")) ? "business class"
    : /first/i.test(String(input.cabin ?? "")) ? "first class"
    : /premium/i.test(String(input.cabin ?? "")) ? "premium economy" : "economy";
  const q = [
    `Flights from ${from} to ${to} on ${depart}`,
    ret ? `returning ${ret}` : "one way",
    pax > 1 ? `${pax} passengers` : "1 passenger",
    cabin,
    input.airline ? str(input.airline, 40) : "",
    input.flightNo ? str(input.flightNo, 20) : "",
  ].filter(Boolean).join(" ");
  const url = `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=${loc.currency}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
  const carried: string[] = [];
  if (urlCarries(url, [from, to])) carried.push(`${from} → ${to}`);
  if (urlCarries(url, [depart])) carried.push(`Depart ${prettyDate(depart)}`);
  if (ret && urlCarries(url, [ret])) carried.push(`Return ${prettyDate(ret)}`);
  if (urlCarries(url, [`${pax} passenger`])) carried.push(`${pax} passenger${pax > 1 ? "s" : ""}`);
  if (urlCarries(url, [cabin])) carried.push(cabin[0].toUpperCase() + cabin.slice(1));
  if (urlCarries(url, [loc.currency])) carried.push(`Prices in ${loc.currency}`);
  const chosen = [input.airline, input.flightNo].filter(Boolean).join(" ");
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  return {
    kind: "flight",
    title: chosen ? `${from} → ${to} · ${chosen}` : `${from} → ${to} flights`,
    detail: `${prettyDate(depart)}${ret ? ` → ${prettyDate(ret)}` : " · One way"} · ${pax} passenger${pax > 1 ? "s" : ""} · ${cabin}`,
    price, url, site: "google.com/travel/flights", carried,
    tap: [chosen ? `Tap the ${chosen} flight` : "Tap the flight you like", "Add passenger details", "Pay"],
  };
}

export type HotelInput = {
  city: string; hotel?: string; checkin: string; checkout: string;
  guests?: number; rooms?: number; children?: number; price?: number | string;
  locale?: LocaleInfo; today?: string;
};

/** Booking.com search with dates, guests, rooms and currency in the URL. */
export function hotelHandoff(input: HotelInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const checkin = resolveFutureDate(input.checkin, input.today) ?? str(input.checkin, 20);
  // Checkout is relative to check-in, not a year later: a checkout on/before
  // check-in becomes the next day (handled below), never +1 year.
  let checkout = parseDateLoose(input.checkout, input.today) ?? "";
  if (checkout && checkout < checkin && resolveFutureDate(input.checkout, input.today) === checkout) checkout = "";
  if (!checkout || checkout <= checkin) {
    const d = new Date(`${checkin}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) { d.setUTCDate(d.getUTCDate() + 1); checkout = d.toISOString().slice(0, 10); }
  }
  const guests = clampInt(input.guests, 1, 30, 2);
  const rooms = clampInt(input.rooms, 1, 30, 1);
  const children = clampInt(input.children, 0, 10, 0);
  const ss = [str(input.hotel, 80), str(input.city, 60)].filter(Boolean).join(", ");
  const params = new URLSearchParams({
    ss, checkin, checkout,
    group_adults: String(guests), group_children: String(children), no_rooms: String(rooms),
    selected_currency: loc.currency, lang: loc.hl,
  });
  const url = `https://www.booking.com/searchresults.html?${params.toString()}`;
  const carried: string[] = [];
  if (urlCarries(url, [ss])) carried.push(ss);
  if (urlCarries(url, [checkin, checkout])) carried.push(`${prettyDate(checkin)} → ${prettyDate(checkout)}`);
  if (urlCarries(url, [`group_adults=${guests}`])) carried.push(`${guests} guest${guests > 1 ? "s" : ""}`);
  if (urlCarries(url, [`no_rooms=${rooms}`])) carried.push(`${rooms} room${rooms > 1 ? "s" : ""}`);
  if (urlCarries(url, [loc.currency])) carried.push(`Prices in ${loc.currency}`);
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  return {
    kind: "hotel",
    title: input.hotel ? `${str(input.hotel, 80)}, ${str(input.city, 60)}` : `Hotels in ${str(input.city, 60)}`,
    detail: `${prettyDate(checkin)} → ${prettyDate(checkout)} · ${guests} guest${guests > 1 ? "s" : ""} · ${rooms} room${rooms > 1 ? "s" : ""}`,
    price, url, site: "booking.com", carried,
    tap: [input.hotel ? "Tap the hotel, then choose your room" : "Tap the hotel you like, then choose your room", "Pay"],
  };
}

export type ShoppingInput = {
  name: string; url?: string; store?: string; asin?: string; variantId?: string;
  variant?: string; quantity?: number; price?: number | string; locale?: LocaleInfo;
};

/**
 * Shopping: Amazon cart-add and Shopify cart permalinks really carry the item and
 * quantity. Any other store gets its product link, with the variant/quantity listed
 * as exact taps when the URL cannot carry them.
 */
export function shoppingHandoff(input: ShoppingInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const qty = clampInt(input.quantity, 1, 99, 1);
  const name = str(input.name, 120) || "Your item";
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  const asin = str(input.asin, 20).toUpperCase();
  const productUrl = httpsOnly(input.url);
  let host = "";
  try { host = productUrl ? new URL(productUrl).hostname.replace(/^www\./, "") : ""; } catch { host = ""; }
  const store = str(input.store, 60).toLowerCase() || host;

  if (/^[A-Z0-9]{10}$/.test(asin) && (/amazon\./.test(host) || /amazon/.test(store) || !productUrl)) {
    const domain = /amazon\.[a-z.]+$/.test(host) ? host : loc.gl === "IN" ? "amazon.in" : "amazon.com";
    const url = `https://www.${domain}/gp/aws/cart/add.html?ASIN.1=${asin}&Quantity.1=${qty}`;
    const carried = urlCarries(url, [asin, `Quantity.1=${qty}`]) ? [name, `Quantity ${qty}`] : [];
    return {
      kind: "shopping", title: name, detail: `${store || domain}${input.variant ? ` · ${str(input.variant, 60)}` : ""} · Qty ${qty}`,
      price, url, site: domain, carried,
      tap: [...(input.variant ? [`Check the variant: ${str(input.variant, 60)}`] : []), "Go to checkout", "Pay"],
    };
  }

  const variantId = str(input.variantId, 30);
  if (productUrl && variantId && /^[0-9]+$/.test(variantId) && !/amazon\.|flipkart\.|ebay\./.test(host)) {
    // Shopify cart permalink: /cart/<variant_id>:<qty> on the store's own domain.
    const url = `https://${host}/cart/${variantId}:${qty}`;
    return {
      kind: "shopping", title: name, detail: `${store || host}${input.variant ? ` · ${str(input.variant, 60)}` : ""} · Qty ${qty}`,
      price, url, site: host,
      carried: urlCarries(url, [`${variantId}:${qty}`]) ? [name, ...(input.variant ? [str(input.variant, 60)] : []), `Quantity ${qty}`] : [],
      tap: ["Check the cart", "Pay"],
    };
  }

  const url = productUrl || `https://www.google.com/search?q=${encodeURIComponent(`${name} buy`)}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
  return {
    kind: "shopping", title: name,
    detail: `${store || "Store"}${input.variant ? ` · ${str(input.variant, 60)}` : ""} · Qty ${qty}`,
    price, url, site: host || "google.com",
    carried: productUrl ? [name] : [],
    tap: [
      ...(input.variant ? [`Choose: ${str(input.variant, 60)}`] : []),
      ...(qty > 1 ? [`Set quantity to ${qty}`] : []),
      "Add to cart, then checkout", "Pay",
    ],
  };
}

export type TrainInput = {
  from: string; to: string; date: string; train?: string; className?: string;
  passengers?: number; price?: number | string; locale?: LocaleInfo; today?: string;
};

/**
 * Trains. IRCTC accepts no search state in a URL (login + form only), so for India
 * the link is the official search page and every selection is an honest tap step.
 * Elsewhere Trainline carries origin/destination/date in the URL.
 */
export function trainHandoff(input: TrainInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const date = resolveFutureDate(input.date, input.today) ?? str(input.date, 20);
  const pax = clampInt(input.passengers, 1, 10, 1);
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  const detail = `${prettyDate(date)} · ${pax} passenger${pax > 1 ? "s" : ""}${input.className ? ` · ${str(input.className, 30)}` : ""}${input.train ? ` · ${str(input.train, 60)}` : ""}`;
  if (loc.gl === "IN") {
    return {
      kind: "train", title: `${str(input.from, 60)} → ${str(input.to, 60)} train`, detail, price,
      url: "https://www.irctc.co.in/nget/train-search", site: "irctc.co.in",
      carried: [],
      tap: [
        `From: ${str(input.from, 60)}`, `To: ${str(input.to, 60)}`, `Date: ${prettyDate(date)}`,
        ...(input.train ? [`Choose train: ${str(input.train, 60)}`] : ["Choose your train"]),
        ...(input.className ? [`Class: ${str(input.className, 30)}`] : []),
        "Book and pay",
      ],
    };
  }
  const params = new URLSearchParams({
    origin: str(input.from, 60), destination: str(input.to, 60),
    outwardDate: `${date}T09:00:00`, outwardDateType: "departAfter",
    journeySearchType: "single", passengers: String(pax),
  });
  const url = `https://www.thetrainline.com/book/results?${params.toString()}`;
  const carried: string[] = [];
  if (urlCarries(url, [str(input.from, 60), str(input.to, 60)])) carried.push(`${str(input.from, 60)} → ${str(input.to, 60)}`);
  if (urlCarries(url, [date])) carried.push(prettyDate(date));
  return {
    kind: "train", title: `${str(input.from, 60)} → ${str(input.to, 60)} train`, detail, price,
    url, site: "thetrainline.com", carried,
    tap: [input.train ? `Choose train: ${str(input.train, 60)}` : "Choose your train", "Pay"],
  };
}

export type FoodInput = { query: string; restaurant?: string; price?: number | string; locale?: LocaleInfo };

/** Food: the search text rides in the URL; the dish/restaurant tap stays honest. */
export function foodHandoff(input: FoodInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const q = [str(input.restaurant, 80), str(input.query, 80)].filter(Boolean).join(" ");
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  if (loc.gl === "IN") {
    const url = `https://www.swiggy.com/search?query=${encodeURIComponent(q)}`;
    return {
      kind: "food", title: input.restaurant ? `${str(input.restaurant, 80)} — ${str(input.query, 80)}` : str(input.query, 100),
      detail: "Swiggy · opens in your browser", price, url, site: "swiggy.com",
      carried: urlCarries(url, [q]) ? [`Search: ${q}`] : [],
      tap: ["Tap the restaurant and dish", "Add to cart", "Pay"],
    };
  }
  const url = `https://www.google.com/search?q=${encodeURIComponent(`${q} order online near me`)}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
  return {
    kind: "food", title: str(input.query, 100) || "Food order", detail: "Opens in your browser", price,
    url, site: "google.com", carried: urlCarries(url, [q]) ? [`Search: ${q}`] : [],
    tap: ["Tap the restaurant and dish", "Add to cart", "Pay"],
  };
}

export type GenericInput = {
  title: string; url: string; detail?: string; price?: number | string;
  selections?: Record<string, string>; locale?: LocaleInfo;
};

/** Any other site: selections become URL parameters, each one verified in the URL. */
export function genericHandoff(input: GenericInput): Handoff {
  const loc = input.locale ?? localeFor(null);
  const base = httpsOnly(input.url);
  if (!base) throw new Error("A handoff link needs a real https address.");
  const u = new URL(base);
  const carried: string[] = [];
  const tap: string[] = [];
  for (const [k, v] of Object.entries(input.selections ?? {}).slice(0, 10)) {
    const key = str(k, 40).replace(/[^\w.-]/g, "");
    const val = str(v, 120);
    if (!key || !val) continue;
    u.searchParams.set(key, val);
    if (urlCarries(u.toString(), [`${key}=${val}`])) carried.push(`${key}: ${val}`);
    else tap.push(`Set ${key} to ${val}`);
  }
  const price = typeof input.price === "number" ? formatMoney(input.price, loc.currency) : str(input.price, 40);
  return {
    kind: "generic", title: str(input.title, 140) || "Ready for you", detail: str(input.detail, 220),
    price, url: u.toString(), site: u.hostname.replace(/^www\./, ""), carried,
    tap: [...tap, "Check the details", "Pay"],
  };
}

/* --------------------------------------------------------- fast-path URLs */

/**
 * Direct search-results URLs for known sites, so the agent never clicks through a
 * home page form when the address bar can carry the whole search. Used by the
 * browser prompt and as the loop-detector's change-of-strategy route.
 */
export function fastSearchUrl(kind: string, query: string, locale?: LocaleInfo): string {
  const loc = locale ?? localeFor(null);
  const q = str(query, 200);
  const e = encodeURIComponent(q);
  switch (String(kind).toLowerCase()) {
    case "flight": case "flights":
      return `https://www.google.com/travel/flights?q=${e}&curr=${loc.currency}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
    case "hotel": case "hotels":
      return `https://www.booking.com/searchresults.html?ss=${e}&selected_currency=${loc.currency}&lang=${encodeURIComponent(loc.hl)}`;
    case "amazon":
      return `https://www.${loc.gl === "IN" ? "amazon.in" : "amazon.com"}/s?k=${e}`;
    case "flipkart":
      return `https://www.flipkart.com/search?q=${e}`;
    case "youtube":
      return `https://www.youtube.com/results?search_query=${e}`;
    case "maps":
      return `https://www.google.com/maps/search/${e}?hl=${encodeURIComponent(loc.hl)}`;
    case "food":
      return loc.gl === "IN" ? `https://www.swiggy.com/search?query=${e}` : `https://www.google.com/search?q=${encodeURIComponent(`${q} order online`)}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
    default:
      return `https://www.google.com/search?q=${e}&hl=${encodeURIComponent(loc.hl)}&gl=${loc.gl}`;
  }
}

export const HANDOFF_PROMPT =
  `\n\nBOOKING / BUYING HANDOFF (flights, hotels, trains, tickets, food, shopping): the owner pays in their OWN browser, never you. ` +
  `Find the real options and prices first (fast path: open a direct search-results URL with the whole search in it, e.g. Google Flights ` +
  `https://www.google.com/travel/flights?q=Flights+from+DEL+to+BOM+on+2026-12-28+one+way+1+passenger+economy&curr=INR&hl=en-IN&gl=IN — use the owner's currency/language, India = INR/en-IN/₹), ` +
  `tell the owner the prices in chat, then call handoff.link with the chosen item so they get ONE "Open & pay" card with everything the link can carry already selected. ` +
  `Never type card details, never pay, never claim a seat/room/variant is selected unless handoff.link says the URL carries it. Dates are never in the past: use the current year or later. ` +
  `NEVER INVENT DATES OR PRICES: if the owner gave no dates, ask for them before booking — or, only if you must proceed, say clearly \"I assumed <dates> — tell me if these dates don't work and I will change them\" BEFORE the card. ` +
  `Prices come only from live results you actually saw, with the source named (e.g. \"₹12,400 on Booking.com\"); no approximate or remembered prices, ever. If you could not verify a price, say so and put no price on the card. ` +
  `The card is attached automatically under your message: never paste the link or the card block yourself, and never tell the owner to tap a card unless handoff.link really returned one.`;
