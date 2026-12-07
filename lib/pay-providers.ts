// Which payment source can an agent use in which country. PURE (no imports): used by the server, the vPassword page and tested with node --test.
//
//   saved -> the owner's own card, saved in vPassword. Works in EVERY country (INR, EUR, AED ...). The agent never sees it,
//            every payment needs the owner's approval. Not single-use.
//   link  -> Stripe Link Agent Wallet: a NEW one-time card for each purchase, approved by the owner inside Link.
//            Stripe offers it to customers in the US and Canada today. When Stripe opens another country, set LINK_COUNTRIES
//            (for example "US,CA,GB", or "*" for everywhere) on the server. No code change is needed.
//
// A new provider for a new country = one entry in providersFor() plus one adapter file. Saved cards keep working everywhere meanwhile.

export type ProviderId = "saved" | "link";
export type ProviderInfo = { id: ProviderId; name: string; oneTime: boolean };
type Env = Record<string, string | undefined>;
const envOf = (): Env => (typeof process !== "undefined" ? process.env : {}) as Env;

export const COUNTRY_CODES: string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

/** "in", " IN " -> "IN". Anything that is not a real ISO 3166-1 alpha-2 code -> "". */
export function normCountry(v: unknown): string {
  const c = String(v ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) && COUNTRY_CODES.includes(c) ? c : "";
}

/** Countries where Link Agent Wallet is offered. Default US and CA (Stripe's current list). LINK_COUNTRIES overrides it. */
export function linkCountries(env: Env = envOf()): string[] | "*" {
  const raw = String(env.LINK_COUNTRIES ?? "").trim();
  if (raw === "*") return "*";
  const list = raw ? raw.split(/[\s,]+/).map(normCountry).filter(Boolean) : [];
  return list.length ? list : ["US", "CA"];
}

/** The payment sources open to a user in `country`, best first. "saved" is always there, so no country is ever left without a way to pay. */
export function providersFor(country: unknown, env: Env = envOf()): ProviderInfo[] {
  const c = normCountry(country);
  const lc = linkCountries(env);
  const out: ProviderInfo[] = [];
  if (c && (lc === "*" || lc.includes(c))) out.push({ id: "link", name: "Stripe Link wallet", oneTime: true });
  out.push({ id: "saved", name: "Saved card", oneTime: false });
  return out;
}

export const linkAvailableIn = (country: unknown, env?: Env): boolean => providersFor(country, env).some((p) => p.id === "link");

// ---------------- money ----------------

const SYM: Record<string, string> = { "$": "usd", "US$": "usd", "C$": "cad", "CA$": "cad", "A$": "aud", "£": "gbp", "€": "eur", "₹": "inr", "¥": "jpy" };
/** "USD" -> "usd", "€" -> "eur". A bare "$" is ambiguous, so the caller's fallback decides (CA customers -> "cad"). */
export function currencyCode(v: unknown, fallback = "usd"): string {
  const t = String(v ?? "").trim();
  if (/^[A-Za-z]{3}$/.test(t)) return t.toLowerCase();
  return t === "$" ? fallback : SYM[t] ?? fallback;
}

/** How many decimals the currency has (USD 2, JPY 0, KWD 3). Uses the runtime's own currency data, so new currencies need no table. */
export function currencyDigits(code: string): number {
  try {
    const d = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits;
    return typeof d === "number" ? d : 2;
  } catch { return 2; }
}

/** 35 USD -> 3500, 500 JPY -> 500. 0 when the amount is not a positive number. */
export function minorUnits(amount: number, currency: string): number {
  if (!Number.isFinite(amount) || !(amount > 0)) return 0;
  return Math.round(amount * 10 ** currencyDigits(currency) + 1e-9);
}

// ---------------- Link spend request (what the sandbox runs with the Link CLI) ----------------

const one = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** Values inside the CLI's key:value pairs may not hold commas or colons. */
const kv = (v: unknown, n: number) => one(v, n).replace(/[,:]/g, " ").replace(/\s+/g, " ").trim();

/** Link shows this to the customer when they approve. It must be at least 100 characters. */
export function buildLinkContext(p: { item?: string; host: string; amountText: string; note?: string }): string {
  const item = one(p.item, 120) || "an item";
  const note = one(p.note, 100);
  let s = `Purchasing ${item} from ${one(p.host, 80)} for ${one(p.amountText, 30)}. The customer asked their AgenticVenus shopping agent to buy this${note ? " (" + note + ")" : ""} and will approve it here before anything is charged.`;
  if (s.length < 100) s += " The agent pays with a one-time card that works for this purchase only.";
  return s;
}

export type LinkCreateInput = {
  amountMinor: number; currency: string; context: string; merchantName: string; merchantUrl: string;
  itemName?: string; qty?: number; idempotencyKey: string; test?: boolean;
};
/** The argument list for "link-cli ...". An array (never one shell string), so nothing from a web page can become a command. */
export function linkCreateArgs(i: LinkCreateInput): string[] {
  const a = [
    "spend-request", "create",
    "--amount", String(i.amountMinor),
    "--currency", i.currency,
    "--context", i.context,
    "--merchant-name", kv(i.merchantName, 80) || "Online store",
    "--merchant-url", i.merchantUrl,
    "--total", `type:total,display_text:Total,amount:${i.amountMinor}`,
    "--idempotency-key", one(i.idempotencyKey, 120),
    "--format", "json",
  ];
  const name = kv(i.itemName, 100);
  if (name) a.push("--line-item", `name:${name},quantity:${Math.min(99, Math.max(1, Math.round(Number(i.qty) || 1)))}`);
  if (i.test) a.push("--test");
  return a;
}

export type LinkState = "pending" | "approved" | "denied" | "expired" | "action";
/** Link's spend request status -> what the chat shows. "action" = Link needs the customer to do something first. */
export function mapLinkStatus(s: unknown): LinkState {
  switch (String(s ?? "")) {
    case "approved": case "submitted": case "succeeded": return "approved";
    case "denied": return "denied";
    case "expired": case "canceled": case "failed": return "expired";
    case "requires_action": return "action";
    default: return "pending"; // created, pending_approval, anything new
  }
}

/** Only Link's own pages may be offered to the owner as "Approve in Link". */
export function isLinkUrl(u: unknown): boolean {
  try {
    const x = new URL(String(u));
    return x.protocol === "https:" && (x.hostname === "link.com" || x.hostname.endsWith(".link.com"));
  } catch { return false; }
}

/** The merchant page without its query string or fragment (those can hold tokens). https only. */
export function cleanMerchantUrl(u: unknown, host: string): string {
  try {
    const x = new URL(String(u));
    const h = x.hostname.replace(/^www\./, "").toLowerCase();
    if (x.protocol !== "https:" || !h || h !== host.replace(/^www\./, "").toLowerCase()) return "https://" + host;
    return x.origin + x.pathname;
  } catch { return "https://" + host; }
}
