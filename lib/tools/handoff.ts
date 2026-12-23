import type { Def } from "./plugins";
import {
  flightHandoff, foodHandoff, genericHandoff, handoffFence, hotelHandoff, localeFor,
  shoppingHandoff, trainHandoff, type Handoff, type LocaleInfo,
} from "@/lib/handoff-core";

// handoff.link: builds the "Open & pay" card by CODE, so the link really carries
// what the card claims (lib/handoff-core verifies every carried selection against
// the URL). The model supplies the chosen item; it never writes the card itself.

const s = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

async function ownerLocale(ctx?: { uid: string } | null): Promise<LocaleInfo> {
  if (!ctx?.uid) return localeFor(null);
  try {
    const { getAdminDb } = await import("@/lib/firebase-admin");
    const d = (await getAdminDb().collection("users").doc(ctx.uid).get()).data() as
      { locale?: string; timezone?: string; timeZone?: string; country?: string } | undefined;
    return localeFor({ locale: d?.locale, timeZone: d?.timezone || d?.timeZone, country: d?.country });
  } catch {
    return localeFor(null);
  }
}

export const HANDOFF_TOOLS: Def[] = [
  {
    name: "handoff.link", risk: "read",
    params:
      "kind:string (flight|hotel|shopping|train|food|generic), title?:string, detail?:string, price?:number|string (the real price you saw), " +
      "from?:string, to?:string, depart?:string (yyyy-mm-dd), return_date?:string, passengers?:number, cabin?:string, airline?:string, flight_no?:string, " +
      "city?:string, hotel?:string, checkin?:string, checkout?:string, guests?:number, rooms?:number, children?:number, " +
      "name?:string, url?:string, store?:string, asin?:string, variant_id?:string, variant?:string, quantity?:number, " +
      "date?:string, train?:string, class?:string, query?:string, restaurant?:string, selections?:object (generic: name->value URL parameters)",
    description:
      "Build the owner's \"Open & pay\" handoff card after you found the real option and price: a link that opens in THEIR browser with route/dates/passengers (flight), dates/guests/rooms (hotel), item/quantity (shopping cart where the store supports it) already selected, so only payment is left. The card honestly lists what the link carries and what they still tap. Use it for every flight/hotel/train/ticket/food/shopping booking instead of paying or filling checkout yourself. Never invent a price: pass only a price you actually saw.",
    run: async (a, _cred, ctx) => {
      const locale = await ownerLocale(ctx);
      const kind = s(a.kind, 20).toLowerCase();
      const price = typeof a.price === "string" && /[₹$£€]/.test(a.price) ? s(a.price, 40) : num(a.price);
      let h: Handoff;
      if (kind === "flight") {
        if (!s(a.from) || !s(a.to) || !s(a.depart)) throw new Error("handoff.link flight needs from, to and depart (yyyy-mm-dd).");
        h = flightHandoff({
          from: s(a.from, 60), to: s(a.to, 60), depart: s(a.depart, 30), returnDate: s(a.return_date, 30) || undefined,
          passengers: Number(a.passengers) || undefined, cabin: s(a.cabin, 30), airline: s(a.airline, 40),
          flightNo: s(a.flight_no, 20), price, locale,
        });
      } else if (kind === "hotel") {
        if (!s(a.city) || !s(a.checkin) || !s(a.checkout)) throw new Error("handoff.link hotel needs city, checkin and checkout (yyyy-mm-dd).");
        h = hotelHandoff({
          city: s(a.city, 60), hotel: s(a.hotel, 80), checkin: s(a.checkin, 30), checkout: s(a.checkout, 30),
          guests: Number(a.guests) || undefined, rooms: Number(a.rooms) || undefined,
          children: Number(a.children) || undefined, price, locale,
        });
      } else if (kind === "shopping") {
        if (!s(a.name) && !s(a.asin)) throw new Error("handoff.link shopping needs the product name (and url/asin/variant_id when you have them).");
        h = shoppingHandoff({
          name: s(a.name, 120), url: s(a.url, 900), store: s(a.store, 60), asin: s(a.asin, 20),
          variantId: s(a.variant_id, 30), variant: s(a.variant, 60), quantity: Number(a.quantity) || undefined,
          price, locale,
        });
      } else if (kind === "train") {
        if (!s(a.from) || !s(a.to) || !s(a.date)) throw new Error("handoff.link train needs from, to and date (yyyy-mm-dd).");
        h = trainHandoff({
          from: s(a.from, 60), to: s(a.to, 60), date: s(a.date, 30), train: s(a.train, 60),
          className: s(a.class, 30), passengers: Number(a.passengers) || undefined, price, locale,
        });
      } else if (kind === "food") {
        if (!s(a.query) && !s(a.restaurant)) throw new Error("handoff.link food needs query or restaurant.");
        h = foodHandoff({ query: s(a.query, 80), restaurant: s(a.restaurant, 80), price, locale });
      } else {
        if (!s(a.url)) throw new Error("handoff.link generic needs the https url (plus selections as URL parameters when the site accepts them).");
        const selections: Record<string, string> = {};
        if (a.selections && typeof a.selections === "object") {
          for (const [k, v] of Object.entries(a.selections as Record<string, unknown>).slice(0, 10)) selections[s(k, 40)] = s(v, 120);
        }
        h = genericHandoff({ title: s(a.title, 140) || "Ready for you", url: s(a.url, 900), detail: s(a.detail, 220), price, selections, locale });
      }
      if (s(a.title, 140) && kind !== "generic") h = { ...h, title: s(a.title, 140) };
      if (s(a.detail, 220) && kind !== "generic") h = { ...h, detail: s(a.detail, 220) };
      return [
        `Handoff card ready: ${h.title}${h.price ? ` — ${h.price}` : ""}.`,
        h.carried.length ? `The link already carries: ${h.carried.join(", ")}.` : "The link carries no selections (the site does not accept them in a URL) — the card lists the exact taps, do not claim anything is pre-selected.",
        `The owner still taps: ${h.tap.join("; ")}.`,
        "Tell the owner the price and this in one or two plain English sentences. The card below is attached to your answer automatically; do not paste the link or the block yourself.",
        handoffFence(h),
      ].join("\n");
    },
  },
];
