// Vmaps: free map + lead tools for the agent (OpenStreetMap, no key, no billing). The work is done in lib/vmaps/core.ts.
// EVERYTHING here runs on the server, in seconds: no Cloud PC, no browser, no Venus Apps. The agent should call these tools
// directly (vmaps.find does the whole job from one sentence) and never open the computer for maps, places, routes or local leads.
// Tools that find places, routes or leads end their answer with a ```vmap / ```vleads block; the chat draws it as a live,
// animated map card (and the agent loop attaches the block by itself if the model forgets to copy it: lib/agent/cards.ts).
import type { Def } from "./plugins";
import { safeFetch } from "./net";
import { webSearch } from "@/lib/web-tools-server";
import {
  deepEnrichLeads, enrichLeads, fmtDist, fmtMin, geocode, knownCategory, nearbyCategories, normMode, parseLatLon, resolvePlace, reverseGeocode, route, searchLeads, searchNearby,
  vleadsFence, vmapFence, vmapsConfig,
  type MapMarker, type Place,
} from "@/lib/vmaps/core";
import { parseMapQuery, whatsappLink } from "@/lib/vmaps/leads";
import { leadsDigest } from "@/lib/vmaps/ui";

const s = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown): number | null => (v !== null && v !== undefined && s(v) !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const flag = (v: unknown): boolean | undefined => (v === undefined || v === null || s(v) === "" ? undefined : !/^(false|0|no|off)$/i.test(s(v)));

/** Lists arrive as real arrays or as JSON text, depending on the model. */
function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  const t = s(v);
  if (!t) return [];
  try { const j = JSON.parse(t); if (Array.isArray(j)) return j; } catch { /* not JSON: treat as one name per line / comma */ }
  return t.split(/\n|;/).map((x) => x.trim()).filter(Boolean);
}

const SHOW = "To show this map in the chat, put the block below in your reply exactly as it is (do not edit it):";
const stale = (on: boolean) => (on ? "\n(Note: the internet was not reachable, so this answer comes from saved results.)" : "");
const where = (p: Place) => `${p.name}${p.address && !p.address.startsWith(p.name) ? `, ${p.address}` : p.address && p.address !== p.name ? ` (${p.address})` : ""}`;

/** Reads one web page for lead enrichment. Website addresses come from map data (untrusted), so only public hosts are allowed. */
async function getHtml(url: string): Promise<string> {
  const res = await safeFetch(url, { headers: { "User-Agent": vmapsConfig().userAgent, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Language": "en" } }, 7_000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (type && !/html|text|xml/i.test(type)) throw new Error("not a web page");
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, 300_000);
  const dec = new TextDecoder();
  let out = "", n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    out += dec.decode(value, { stream: true });
    if (n > 300_000) { await reader.cancel().catch(() => undefined); break; } // a homepage never needs more
  }
  return out;
}

const contactLine = (p: Place) => [p.phone && `tel ${p.phone}`, p.email && `email ${p.email}`, p.website && `web ${p.website}`].filter(Boolean).join(" · ");

async function centreOf(a: Record<string, unknown>): Promise<Place> {
  const lat = num(a.lat), lon = num(a.lon ?? a.lng);
  if (lat !== null && lon !== null) return resolvePlace({ name: s(a.near) || "Your spot", lat, lon });
  const near = s(a.near ?? a.place ?? a.location ?? a.around ?? a.area ?? a.city);
  if (!near) throw new Error("Tell me where to look: near:\"a place name\" or lat and lon.");
  return resolvePlace(near);
}

/** A whole town needs a wider circle than a street corner. Only used when the owner did not say a distance. */
function wideRadius(centre: Place, base: number): number {
  const k = (centre.kind ?? "").toLowerCase();
  if (/^(city|administrative|municipality|state_district|district|county)$/.test(k)) return Math.max(base, 8000);
  if (/^(town|borough)$/.test(k)) return Math.max(base, 5000);
  return base;
}

// ---------------------------------------------------------------- the five jobs (shared by the single tools and by vmaps.find)

async function doNearby(a: Record<string, unknown>): Promise<string> {
  const centre = await centreOf(a);
  const asked = num(a.radius_m ?? a.radius);
  const { places, label, radiusM, stale: old } = await searchNearby(centre, s(a.category ?? a.type ?? a.kind), asked ?? 1000, num(a.limit) ?? 8);
  if (!places.length) {
    return `Vmaps found no ${label} within ${fmtDist(radiusM)} of ${centre.name}. Try a bigger radius_m (up to 20000) or another spelling of the place.${stale(old)}`;
  }
  const lines = places.map((p, i) => `${i + 1}. ${p.name} — ${fmtDist(p.distM ?? 0)}${p.address ? ` — ${p.address}` : ""}${p.extra ? ` — ${p.extra}` : ""}${contactLine(p) ? ` — ${contactLine(p)}` : ""} (lat ${p.lat}, lon ${p.lon})`);
  const markers: MapMarker[] = [
    { name: centre.name, lat: centre.lat, lon: centre.lon, role: "center", note: "search centre" },
    ...places.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, note: [fmtDist(p.distM ?? 0), p.phone, p.extra].filter(Boolean).join(" · ") })),
  ];
  return `${places.length} ${label} within ${fmtDist(radiusM)} of ${centre.name}, nearest first:\n${lines.join("\n")}${stale(old)}\n\n${SHOW}\n` +
    vmapFence({ title: `${label} near ${centre.name}`, markers, radiusM });
}

async function doLeads(a: Record<string, unknown>): Promise<string> {
  const centre = await centreOf(a);
  const categories = s(a.category ?? a.categories ?? a.type ?? a.kind).split(/[,;|\n]+/).map((x) => x.trim()).filter(Boolean);
  const explicitContact = flag(a.contact_only);
  const doEnrich = flag(a.enrich) ?? true;
  const limit = Math.min(20, Math.max(1, num(a.limit) ?? 10));
  const minScore = num(a.min_score) ?? 0;
  const radius = num(a.radius_m ?? a.radius) ?? wideRadius(centre, 3000);

  const t0 = Date.now(); // the whole job must answer in about a minute, never hang
  let contactOnly = explicitContact ?? true;
  let found = await searchLeads(centre, categories, radius, limit, { contactOnly, minScore, budgetMs: 40_000 });
  let relaxed = false;
  // OpenStreetMap often has no phone tag for small Indian businesses: when the owner did not insist, widen to every named place and read the web
  if (found.places.length < 3 && contactOnly && explicitContact === undefined && Date.now() - t0 < 25_000) {
    try {
      const wide = await searchLeads(centre, categories, radius, limit, { contactOnly: false, minScore, budgetMs: Math.max(8_000, 60_000 - (Date.now() - t0)) });
      if (wide.places.length > found.places.length) { found = wide; contactOnly = false; relaxed = true; }
    } catch { /* keep the first answer */ }
  }
  if (!found.places.length) {
    return contactOnly
      ? `Vmaps found no ${found.labels.join(" / ")} with a phone, website or email on the map within ${fmtDist(found.radiusM)} of ${centre.name}. Try contact_only:false (names and locations only), a bigger radius_m (up to 20000), or a bigger city name.${stale(found.stale)}`
      : `Vmaps found no ${found.labels.join(" / ")} within ${fmtDist(found.radiusM)} of ${centre.name}. Try a bigger radius_m or another area.${stale(found.stale)}`;
  }

  let leads = found.places;
  let read = 0, failed = 0, webFilled = 0;
  if (doEnrich && leads.some((p) => p.website) && Date.now() - t0 < 60_000) {
    const r = await enrichLeads(leads, getHtml, { concurrency: 4, budgetMs: 15_000 });
    leads = r.places; read = r.read; failed = r.failed;
  }
  const deep = flag(a.deep) ?? relaxed;
  if (deep && leads.some((p) => !p.phone || !p.email) && Date.now() - t0 < 75_000) {
    const d = await deepEnrichLeads(leads, (q) => webSearch(q), centre.name.split(",")[0], { max: 6, budgetMs: 12_000 });
    leads = d.places; webFilled = d.filled;
  }
  // best first again: new phones and e-mails change the score
  leads = [...leads].sort((x, y) => Number(x.name.startsWith("(")) - Number(y.name.startsWith("(")) || (y.score ?? 0) - (x.score ?? 0) || (x.distM ?? 0) - (y.distM ?? 0));

  const count = (f: (p: Place) => unknown) => leads.filter(f).length;
  const grade = (g: string) => leads.filter((p) => p.grade === g).length;
  const label = found.labels.join(" + ");
  const head = `${leads.length} ${label} leads within ${fmtDist(found.radiusM)} of ${centre.name} (${found.scanned} places checked, best first): ` +
    `${grade("A")} A / ${grade("B")} B / ${grade("C")} C / ${grade("D")} D — ${count((p) => p.phone)} with phone (${count((p) => p.whatsapp)} WhatsApp), ${count((p) => p.email)} with email, ${count((p) => p.website)} with website` +
    (doEnrich ? ` (${read} websites read${failed ? `, ${failed} unreachable` : ""})` : "") + (webFilled ? `; ${webFilled} filled by web search (check them)` : "") + ".";
  const note = relaxed
    ? "The map had too few places with contact details, so every named place was included and the web was searched for the missing phones: phone/email marked 'web' can be wrong, check before use.\n"
    : "";
  return `${head}\n${note}` +
    "Data = OpenStreetMap tags + each business's own public website. It can be outdated or incomplete: check before outreach and follow spam / data-protection rules (DPDP Act, TRAI/DND, WhatsApp policy).\n" +
    `Contacts (score in brackets):\n${leadsDigest(leads, 12)}\n` +
    `${stale(found.stale)}\n${SHOW}\nThe card has a ranked table, an animated map, WhatsApp buttons and a Download CSV button. After the block, tell the user in 2-3 lines which leads look most useful and offer the next step (WhatsApp / email message, sheet, call).\n` +
    vleadsFence(`${label} leads near ${centre.name}`, leads, { center: { name: centre.name, lat: centre.lat, lon: centre.lon }, radiusM: found.radiusM, scanned: found.scanned, labels: found.labels });
}

async function doRoute(a: Record<string, unknown>): Promise<string> {
  const from = await resolvePlace(a.from ?? a.origin ?? a.start);
  const to = await resolvePlace(a.to ?? a.destination ?? a.end, from);
  const r = await route(from, to, normMode(a.mode));
  const verb = r.mode === "driving" ? "driving" : r.mode === "walking" ? "on foot" : "by bike";
  return `Route ${verb}: ${r.km} km, about ${fmtMin(r.min)}.\nFrom ${where(from)}\nTo ${where(to)}\nSteps:\n${r.steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}` +
    `\nTimes are typical road estimates, with no live traffic.${stale(!!r.stale)}\n\n${SHOW}\n` +
    vmapFence({
      title: `${from.name} → ${to.name}`,
      markers: [{ name: from.name, lat: from.lat, lon: from.lon, role: "start" }, { name: to.name, lat: to.lat, lon: to.lon, role: "end" }],
      route: { coords: r.coords, km: r.km, min: r.min, mode: r.mode },
    });
}

async function doGeocode(a: Record<string, unknown>): Promise<string> {
  const q = s(a.query ?? a.place ?? a.address);
  const nearText = s(a.near);
  const bias = nearText ? await resolvePlace(nearText).catch(() => null) : null;
  const { places, stale: old } = await geocode(q, num(a.limit) ?? 5, bias ?? undefined);
  if (!places.length) return `Vmaps found nothing for "${q}". Try a fuller name (add the city or country).`;
  const text = `Vmaps found ${places.length} place(s) for "${q}":\n` + places.map((p, i) => `${i + 1}. ${where(p)} — lat ${p.lat}, lon ${p.lon}${p.kind ? ` [${p.kind}]` : ""}`).join("\n") + stale(old);
  return `${text}\n\n${SHOW}\n` + vmapFence({ title: q.slice(0, 80), markers: places.slice(0, 8).map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, note: (p.address ?? "").slice(0, 80) })) });
}

// ---------------------------------------------------------------- tools

export const VMAPS_TOOLS: Def[] = [
  {
    name: "vmaps.find",
    description:
      "Vmaps, ONE CALL for any map job: write what the owner wants in plain words and it finds the place, the nearby businesses, the leads or the route and shows a live animated map card in the chat. " +
      "Examples: \"dentists in Hisar\" (leads), \"cafes near India Gate 2 km\" (nearby), \"Hisar se Delhi tak\" (route), \"Hodal bus stand\" (place). Add leads:true for a lead list with phone / WhatsApp / email / website and a 0-100 score. " +
      "Runs on the server in seconds: NEVER open the Cloud PC, a browser, scout or Venus Apps for maps, places, routes or local business leads. Free, no key.",
    params: "query:string (what to find, any language: \"dentists in Hisar\", \"Hisar se Delhi tak\"), leads?:boolean (force a lead list), limit?:number (default 10, max 20), deep?:boolean (also search the web for missing phones), min_score?:number (0-100, keep only better leads)",
    risk: "read",
    run: async (a) => {
      const q = s(a.query ?? a.q ?? a.text);
      const intent = parseMapQuery(q, knownCategory);
      if (!intent) throw new Error("vmaps.find needs query: say what to find, for example \"dentists in Hisar\".");
      if (intent.intent === "route") return doRoute({ from: intent.from, to: intent.to, mode: intent.mode ?? a.mode });
      if (intent.intent === "place") {
        if (flag(a.leads)) throw new Error("For a lead list say what and where, for example \"dentists in Hisar\" (a kind of business, then the place).");
        return doGeocode({ query: intent.query, limit: a.limit });
      }
      const asLeads = flag(a.leads) ?? intent.intent === "leads";
      const args = { category: intent.category, near: intent.near, radius_m: intent.radiusM ?? a.radius_m, limit: a.limit, deep: a.deep, min_score: a.min_score, contact_only: a.contact_only, enrich: a.enrich };
      return asLeads ? doLeads(args) : doNearby(args);
    },
  },
  {
    name: "vmaps.leads",
    description:
      "Vmaps: build a LEAD LIST of local businesses (dentist, clinic, school, hotel, gym, lawyer, accountant, real estate, company, factory, restaurant, shop, agri shop ...) around a place. Several kinds at once: category:\"dentist, clinic\". " +
      "Each lead gets phone (mobile/landline), a WhatsApp link, email, website, social links, opening hours, a one-line description from its own website and a 0-100 SCORE (A = reachable today). " +
      "If the map has few contact details the web is searched for the missing phones. Shows a ranked table, an animated map and a Download CSV button. Runs on the server: no Cloud PC needed.",
    params: "category:string (one kind or several separated by commas), near:string (city / area name or \"lat,lon\"), radius_m?:number (default 3000, a whole town 5000-8000), limit?:number (default 10, max 20), enrich?:boolean (default true: read each website), contact_only?:boolean (default: auto), deep?:boolean (search the web for missing phones; default: auto), min_score?:number (0-100)",
    risk: "read",
    run: async (a) => doLeads(a),
  },
  {
    name: "vmaps.nearby",
    description:
      "Vmaps: find places of one kind around a spot (cafe, restaurant, hospital, pharmacy, atm, fuel, hotel, park, bus stop, police, toilet, ev charging, gym, ...). Truly nearest first; returns an animated map card block. " +
      `Categories: ${nearbyCategories().join(", ")}.`,
    params: "category:string, near:string (place name or \"lat,lon\"), radius_m?:number (default 1000), limit?:number (default 8)",
    risk: "read",
    run: async (a) => doNearby(a),
  },
  {
    name: "vmaps.geocode",
    description: "Vmaps: find a place by name or address and get its coordinates (and a map card). Free, no key. Use near to prefer results close to another place.",
    params: "query:string, near?:string, limit?:number",
    risk: "read",
    run: async (a) => doGeocode(a),
  },
  {
    name: "vmaps.reverse",
    description: "Vmaps: turn coordinates into the address / place name there.",
    params: "lat:number, lon:number",
    risk: "read",
    run: async (a) => {
      const lat = num(a.lat), lon = num(a.lon ?? a.lng);
      if (lat === null || lon === null) throw new Error("vmaps.reverse needs lat and lon as numbers.");
      const { place, stale: old } = await reverseGeocode(lat, lon);
      return `At ${lat}, ${lon}: ${where(place)}${stale(old)}`;
    },
  },
  {
    name: "vmaps.route",
    description: "Vmaps: directions between two places: distance, time, turn-by-turn steps and an animated map card with the route. mode is driving, walking or cycling.",
    params: "from:string (place name or \"lat,lon\"), to:string, mode?:driving|walking|cycling",
    risk: "read",
    run: async (a) => doRoute(a),
  },
  {
    name: "vmaps.whatsapp",
    description: "Vmaps: make a ready WhatsApp chat link (wa.me) with a first message for a mobile number. Use it for the leads you found; nothing is sent, the owner taps the link.",
    params: "phone:string, text?:string (the first message)",
    risk: "read",
    run: async (a) => {
      const link = whatsappLink(s(a.phone), s(a.text) || undefined);
      if (!link) throw new Error("That is not a mobile number WhatsApp can use (landlines and toll-free numbers cannot).");
      return `WhatsApp link: ${link}`;
    },
  },
  {
    name: "vmaps.show_map",
    description: "Vmaps: draw a map card with pins for places you already know. places is a list of names, or objects {name, lat, lon, note?}. Names are looked up for you.",
    params: "title?:string, places:array",
    risk: "read",
    run: async (a) => {
      const items = asList(a.places ?? a.markers ?? a.pins).slice(0, 12);
      if (!items.length) throw new Error("vmaps.show_map needs places: a list of names or {name, lat, lon}.");
      const markers: MapMarker[] = [];
      const missed: string[] = [];
      for (const it of items) {
        try {
          const label = typeof it === "string" ? it : s((it as Record<string, unknown>)?.name);
          const direct = typeof it === "string" ? parseLatLon(it) : null;
          const p = await resolvePlace(direct ? { name: label, ...direct } : it);
          const note = it && typeof it === "object" ? s((it as Record<string, unknown>).note) : "";
          markers.push({ name: p.name, lat: p.lat, lon: p.lon, note: note || undefined });
        } catch {
          missed.push(typeof it === "string" ? it : s((it as Record<string, unknown>)?.name) || "(unnamed)");
        }
      }
      if (!markers.length) throw new Error(`Vmaps could not place any of these: ${missed.join(", ")}.`);
      return `Map with ${markers.length} pin(s)${missed.length ? `; not found: ${missed.join(", ")}` : ""}.\n\n${SHOW}\n` + vmapFence({ title: s(a.title) || "Map", markers });
    },
  },
];
