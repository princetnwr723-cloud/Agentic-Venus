// Lead intelligence for Vmaps. PURE code: no imports, no network, no "@/..." paths, so the server tools, the chat cards
// and the node tests all share the same logic.
//
//  - phoneInfo / whatsappLink : understands Indian numbers (mobile vs landline vs toll-free) and gives a WhatsApp link
//  - scoreLead                : 0-100 "how easy is this lead to reach and how complete is it", plus a grade A-D
//  - socialsFromHtml          : Facebook / Instagram / LinkedIn / X / YouTube links found on a business website
//  - phonesFromText           : phone numbers found in a page or a web-search snippet
//  - mergeLeads               : one list from several searches, no duplicates, richer record wins
//  - parseMapQuery            : "dentists in Hisar", "Hisar se Delhi tak", "cafes near India Gate 2 km" -> a map action

export type Socials = { facebook?: string; instagram?: string; linkedin?: string; twitter?: string; youtube?: string };
export type PhoneKind = "mobile" | "landline" | "tollfree" | "intl" | "unknown";
export type PhoneInfo = { display: string; e164?: string; kind: PhoneKind };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const digitsOf = (s: string) => s.replace(/\D/g, "");

// ---------------------------------------------------------------- phones

/** What kind of number is this, and what is its international (E.164) form? India is the default country. */
export function phoneInfo(raw: unknown, country: "IN" | "" = "IN"): PhoneInfo {
  const display = String(raw ?? "").replace(/[^0-9+()\-\s]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
  const d = digitsOf(display);
  if (d.length < 6) return { display, kind: "unknown" };
  // toll-free (1800 / 1860 ...): reachable, but not for WhatsApp
  if (/^(1800|1860|1900)\d{6,8}$/.test(d)) return { display, kind: "tollfree" };
  if (country === "IN" || display.startsWith("+91")) {
    let national = "";
    if (display.startsWith("+91") || (d.startsWith("91") && d.length === 12)) national = d.slice(-10);
    else if (d.length === 11 && d.startsWith("0")) national = d.slice(1);
    else if (d.length === 10) national = d;
    if (national.length === 10) {
      if (/^[6-9]/.test(national)) return { display, e164: `+91${national}`, kind: "mobile" };
      if (/^[1-5]/.test(national)) return { display, e164: `+91${national}`, kind: "landline" };
    }
  }
  if (display.startsWith("+") && d.length >= 8 && d.length <= 15) return { display, e164: `+${d}`, kind: "intl" };
  return { display, kind: "unknown" };
}

/** WhatsApp chat link for a mobile number (landlines cannot use WhatsApp). */
export function whatsappLink(phone: unknown, text?: string): string | undefined {
  const p = phoneInfo(phone);
  if (!p.e164 || (p.kind !== "mobile" && p.kind !== "intl")) return undefined;
  const q = text ? `?text=${encodeURIComponent(String(text).slice(0, 300))}` : "";
  return `https://wa.me/${digitsOf(p.e164)}${q}`;
}

const MOBILE_IN = /(?<![\d])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d])/g;
const LANDLINE_IN = /(?<![\d])0\d{2,4}[\s-]?\d{6,8}(?![\d])/g;

/** Phone numbers written in free text (a website, a search snippet). Only numbers that look valid are returned. */
export function phonesFromText(text: string, max = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const p = phoneInfo(raw.trim());
    const key = p.e164 ?? digitsOf(p.display);
    if (!p.e164 || p.kind === "unknown" || seen.has(key)) return;
    seen.add(key);
    out.push(p.display);
  };
  const t = text.slice(0, 200_000);
  for (const m of t.matchAll(MOBILE_IN)) { push(m[0]); if (out.length >= max) return out; }
  for (const m of t.matchAll(LANDLINE_IN)) { push(m[0]); if (out.length >= max) return out; }
  return out;
}

// ---------------------------------------------------------------- scoring

export type Scorable = {
  name?: string; phone?: string; email?: string; website?: string; about?: string; address?: string; hours?: string; socials?: Socials;
};
export type Grade = "A" | "B" | "C" | "D";

const hostOf = (u?: string) => { try { return u ? new URL(u).hostname.replace(/^www\./, "").toLowerCase() : ""; } catch { return ""; } };
export const socialCount = (s?: Socials) => (s ? Object.values(s).filter(Boolean).length : 0);

/** 0-100: how reachable and how complete a lead is. A = call or WhatsApp today, D = just a pin on a map. */
export function scoreLead(p: Scorable): { score: number; grade: Grade; tags: string[] } {
  let score = 0;
  const tags: string[] = [];
  const ph = p.phone ? phoneInfo(p.phone) : null;
  if (ph?.kind === "mobile") { score += 30; tags.push("mobile"); }
  else if (ph?.kind === "landline" || ph?.kind === "tollfree") { score += 18; tags.push("landline"); }
  else if (ph && ph.display) { score += 12; tags.push("phone"); }
  if (p.email) {
    score += 25; tags.push("email");
    const eh = p.email.split("@")[1]?.toLowerCase();
    const wh = hostOf(p.website);
    if (eh && wh && (wh === eh || wh.endsWith(`.${eh}`) || eh.endsWith(`.${wh}`))) { score += 3; tags.push("own-domain"); }
  }
  if (p.website) { score += 15; tags.push("website"); }
  if (p.about) { score += 8; tags.push("about"); }
  if (p.address) score += 5;
  if (p.hours) score += 4;
  const sc = socialCount(p.socials);
  if (sc) { score += Math.min(6, sc * 3); tags.push("social"); }
  if (p.name && !p.name.startsWith("(")) score += 4; else score -= 20;
  score = clamp(Math.round(score), 0, 100);
  return { score, grade: score >= 70 ? "A" : score >= 45 ? "B" : score >= 25 ? "C" : "D", tags };
}

// ---------------------------------------------------------------- social links

const SOCIAL_RULES: Array<[keyof Socials, RegExp]> = [
  ["facebook", /^(?:www\.|m\.)?facebook\.com\/(?!sharer|share|plugins|dialog|tr\b|login|policies|help|events\/|groups\/|watch|marketplace|hashtag)([A-Za-z0-9._\-/]{3,80})/i],
  ["instagram", /^(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore|accounts|stories|direct|about)([A-Za-z0-9._]{2,40})/i],
  ["linkedin", /^(?:[a-z]{2,3}\.)?linkedin\.com\/(company|in|school)\/([A-Za-z0-9._\-%]{2,80})/i],
  ["twitter", /^(?:www\.)?(?:twitter|x)\.com\/(?!intent|share|home|search|hashtag|i\/)([A-Za-z0-9_]{2,30})/i],
  ["youtube", /^(?:www\.)?youtube\.com\/(@[A-Za-z0-9._\-]{2,40}|channel\/[A-Za-z0-9_\-]{10,40}|c\/[A-Za-z0-9._\-]{2,40}|user\/[A-Za-z0-9._\-]{2,40})/i],
];

/** Public social profile links on a page. Only profile-looking links are kept (no share buttons, no login pages). */
export function socialsFromHtml(html: string): Socials {
  const out: Socials = {};
  const page = html.slice(0, 400_000);
  for (const m of page.matchAll(/href=["']([^"'#\s]{8,300})["']/gi)) {
    const href = m[1].replace(/&amp;/g, "&");
    const bare = href.replace(/^https?:\/\//i, "").replace(/^\/\//, "");
    if (!/^[a-z0-9.\-]+\.[a-z]{2,}\//i.test(bare)) continue;
    for (const [key, re] of SOCIAL_RULES) {
      if (out[key]) continue;
      if (re.test(bare)) {
        const url = `https://${bare.split(/[?#]/)[0].replace(/\/+$/, "")}`;
        if (url.length <= 160 && !/[<>"'`]/.test(url)) out[key] = url;
      }
    }
  }
  return out;
}

/** Same rule for tag values from OpenStreetMap (contact:facebook may be a full link or only the page name). */
export function socialFromTag(kind: keyof Socials, v: unknown): string | undefined {
  const t = String(v ?? "").split(";")[0].trim();
  if (!t) return undefined;
  if (/^https?:\/\//i.test(t) || /^[a-z0-9.\-]+\.[a-z]{2,}\//i.test(t)) {
    const found = socialsFromHtml(`<a href="${t.replace(/^https?:\/\//i, "https://").replace(/"/g, "")}">`);
    return found[kind];
  }
  if (!/^[A-Za-z0-9._\-]{2,40}$/.test(t)) return undefined;
  const base: Record<keyof Socials, string> = {
    facebook: "https://facebook.com/", instagram: "https://instagram.com/", linkedin: "https://linkedin.com/company/", twitter: "https://x.com/", youtube: "https://youtube.com/@",
  };
  return base[kind] + t.replace(/^@/, "");
}

// ---------------------------------------------------------------- merge / dedupe

export type Mergeable = Scorable & { id?: string; lat: number; lon: number; name: string; distM?: number; score?: number; kind?: string };

const GENERIC = new Set(["the", "and", "clinic", "centre", "center", "shop", "store", "hospital", "dental", "pvt", "ltd", "private", "limited", "services", "service", "care", "&"]);
const nameTokens = (n: string) => n.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").split(" ").filter((w) => w.length >= 2 && !GENERIC.has(w));

/** True when `text` (a web page or snippet) clearly talks about this business: its first two real name words both appear. */
export function nameAppearsIn(name: string, text: string): boolean {
  const toks = nameTokens(name).slice(0, 2);
  if (!toks.length || name.startsWith("(")) return false;
  const t = text.toLowerCase();
  return toks.every((w) => t.includes(w));
}

const richness = (p: Mergeable) => (p.phone ? 3 : 0) + (p.email ? 3 : 0) + (p.website ? 2 : 0) + (p.about ? 1 : 0) + (p.address ? 1 : 0) + socialCount(p.socials);

/** One list from several searches. Same OpenStreetMap object, or same name within ~60 m, is one lead; the richer record wins and the gaps are filled from the other. */
export function mergeLeads<T extends Mergeable>(lists: T[][]): T[] {
  const out: T[] = [];
  const byId = new Map<string, number>();
  const byName = new Map<string, number[]>();
  for (const list of lists) {
    for (const p of list) {
      const key = nameTokens(p.name).join(" ");
      let at = p.id ? byId.get(p.id) : undefined;
      if (at === undefined && key) {
        for (const i of byName.get(key) ?? []) {
          const q = out[i];
          const dLat = (q.lat - p.lat) * 111_000, dLon = (q.lon - p.lon) * 111_000 * Math.cos((p.lat * Math.PI) / 180);
          if (Math.hypot(dLat, dLon) < 60) { at = i; break; }
        }
      }
      if (at === undefined) {
        out.push({ ...p });
        const i = out.length - 1;
        if (p.id) byId.set(p.id, i);
        if (key) byName.set(key, [...(byName.get(key) ?? []), i]);
        continue;
      }
      const a = out[at], b = p;
      const [keep, other] = richness(b) > richness(a) ? [b, a] : [a, b];
      const merged = { ...other, ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined && v !== "")) } as T;
      if (a.socials || b.socials) merged.socials = { ...(other.socials ?? {}), ...(keep.socials ?? {}) };
      out[at] = merged;
      if (p.id) byId.set(p.id, at);
    }
  }
  return out;
}

/** Rescore a list and sort it: best leads first, nearest first inside the same score band. */
export function rankLeads<T extends Mergeable>(items: T[]): T[] {
  return items
    .map((p) => ({ ...p, score: scoreLead(p).score }))
    .sort((a, b) => Number(a.name.startsWith("(")) - Number(b.name.startsWith("(")) || (b.score ?? 0) - (a.score ?? 0) || (a.distM ?? 0) - (b.distM ?? 0));
}

// ---------------------------------------------------------------- natural language -> map action

export type MapIntent =
  | { intent: "route"; from: string; to: string; mode?: string }
  | { intent: "leads" | "nearby"; category: string; near: string; radiusM?: number }
  | { intent: "place"; query: string };

const LEAD_WORDS = /\b(leads?|contacts?|customers?|clients?|prospects?|business(?:es)?|phone numbers?|numbers?|emails?|e-?mail ids?|whatsapp|database|data ?base|sales|outreach|dealers?|suppliers?|vendors?)\b/i;
const ROUTE_WORDS = /\b(route|directions?|rasta|raasta|distance|how far|kitni door|kitna door|navigate|driving|drive)\b/i;
const FILLER = /\b(?:please|plz|bhai|find|show|display|give|get|list|top|best|nearest|nearby|all|some|many|me|mujhe|hamen|humein|batao|dikhao|dikha do|nikalo|nikal do|chahiye|do|karo|kro|ke liye|for|of|the|a|an|my|map|maps|on|leads?|contacts?|customers?|clients?|prospects?|database|with|phone|numbers?|emails?|whatsapp|ka|ki|ke|ko|kuch|saare|sab|vmaps?)\b/gi;

const tidy = (s: string) => s.replace(/[?!.,;:]+$/g, "").replace(/\s+/g, " ").trim();
const modeOf = (s: string) => /\b(walk|walking|foot|paidal)\b/i.test(s) ? "walking" : /\b(cycle|cycling|bike|bicycle|bicycle)\b/i.test(s) && !/motor ?bike/i.test(s) ? "cycling" : /\b(car|drive|driving|gaadi|gadi)\b/i.test(s) ? "driving" : undefined;

// Kinds of business that people want as LEADS (a call list), not just as "what is near me".
const BUSINESS_KIND = /\b(dentists?|doctors?|clinics?|lawyers?|advocates?|accountants?|ca|chartered accountants?|real estate|property dealers?|brokers?|insurance|architects?|compan(?:y|ies)|it compan(?:y|ies)|software compan(?:y|ies)|coaching|tuition|driving schools?|schools?|colleges?|hotels?|gyms?|salons?|parlou?rs?|jewell?ery|jewell?ers?|clothes|boutiques?|electronics|mobile shops?|hardware|furniture|opticians?|veterinar(?:y|ians?)|florists?|book ?shops?|photographers?|tailors?|car dealers?|laborator(?:y|ies)|diagnostic(?: centres?| centers?)?|factor(?:y|ies)|warehouses?|travel agen(?:cy|ts?)|banquets?|wedding halls?|event venues?|electricians?|plumbers?|carpenters?|builders?|contractors?|agri(?:culture)? shops?|fertili[sz]er shops?|seed shops?|pesticide shops?|couriers?|printing|bike shops?|interior designers?|sweet shops?|halwai|pet shops?|gift shops?|tyres?(?: shops?)?|paint shops?|kindergartens?|nursing homes?|ngos?|hospitals?)\b/i;

const LEADING = /^(?:(?:please|plz|bhai|hey|ok|okay)\s+)*(?:(?:can you|could you|kindly)\s+)?(?:show|find|give|get|list|display|search(?: for)?|look for|batao|dikhao|nikalo|dhundo|khojo)\s+(?:(?:me|mujhe|us|hamein|humein)\s+)?/i;
const CONNECTORS: RegExp[] = [
  /\b(?:ke paas|ke pass|ke aaspaas|ke aas pass|ke nazdik|ke nazdeek)\b/i,
  /\b(?:near|nearby|around|close to|inside|within|in|at)\b/i,
  /\b(?:mein|me|mai|pe|par)\b/i,
];

/**
 * "dentists in Hisar", "cafes near India Gate 2 km", "Hisar me dentist ke leads nikalo", "Hisar se Delhi tak" -> what the map tools should do.
 * `known` (optional) says whether a word is a business category the map understands: it lets "Hisar me dentists" be read the right way round.
 */
export function parseMapQuery(input: string, known?: (word: string) => boolean): MapIntent | null {
  const text = tidy(String(input ?? "")).slice(0, 300);
  if (!text) return null;

  // route: "from A to B", "A to B route", "A se B tak"
  const wantsRoute = ROUTE_WORDS.test(text) || /^from\s+.+\s+to\s+.+/i.test(text) || /\bse\b.+\btak\b/i.test(text);
  if (wantsRoute) {
    const cleaned = text.replace(/\b(?:route|directions?|rasta|raasta|distance|how far is it|how far|kitni door hai|kitni door|kitna door|navigate|driving|drive|by car|by bike|by foot|on foot|walking|batao|dikhao|show|me|mujhe|please|from|between|is|hai)\b/gi, " ").replace(/\s+/g, " ").trim();
    const m = /^(.+?)\s+(?:to|se|→|->|and)\s+(.+?)(?:\s+tak)?$/i.exec(cleaned);
    if (m && tidy(m[1]) && tidy(m[2])) return { intent: "route", from: tidy(m[1]), to: tidy(m[2]), mode: modeOf(text) };
  }

  // "<what> in/near <where>" (the order can be swapped in Hindi: "Hisar me dentists")
  const radius = /(\d+(?:\.\d+)?)\s*(km|kms|kilometers?|kilometres?|m|meters?|metres?)\b/i.exec(text);
  const radiusM = radius ? Math.round(Number(radius[1]) * (/^k/i.test(radius[2]) ? 1000 : 1)) : undefined;
  const base = (radius ? text.replace(radius[0], " ") : text).replace(LEADING, "").replace(/\s+/g, " ").trim();
  for (const re of CONNECTORS) {
    const m = re.exec(base);
    if (!m || m.index === undefined) continue;
    const left = base.slice(0, m.index).trim(), right = base.slice(m.index + m[0].length).trim();
    if (!left || !right) continue;
    let category = tidy(left.replace(FILLER, " "));
    let near = tidy(right.replace(/\b(?:area|city|ke|ka|ki|me|mein|mai|within|radius|of|the)\b/gi, " "));
    if (known) {
      const rightAsCategory = tidy(right.replace(FILLER, " "));
      if (rightAsCategory && !known(category) && known(rightAsCategory)) { near = tidy(left.replace(/\b(?:area|city|ke|ka|ki|within|radius|of|the)\b/gi, " ")); category = rightAsCategory; }
    }
    if (!category || !near) continue;
    const leadish = LEAD_WORDS.test(text) || BUSINESS_KIND.test(category);
    return { intent: leadish ? "leads" : "nearby", category, near, radiusM };
  }
  return { intent: "place", query: text };
}

/** True when a message is a local map job ("dentists in Hisar", "agri shop leads near Hodal", "Hisar se Delhi tak"), as opposed to a web search. */
export function localSearchIntent(input: string): boolean {
  const q = parseMapQuery(input);
  if (!q || q.intent === "place") return false;
  if (q.intent === "route") return true;
  return LEAD_WORDS.test(input) || BUSINESS_KIND.test(q.category) || BUSINESS_KIND.test(q.near);
}
