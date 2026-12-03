import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { clientIp, retryAfterSeconds, sharedLimiter } from "@/lib/rate-limit";
import { deviceOf, isBot, refHost } from "@/lib/site-core";
import { recordVisit } from "@/lib/site-server";
import { createPublic, loadPublic, publicClaimPaid, publicMenu, publicStatus } from "@/lib/vapp-server";
import { publicFields } from "@/lib/vapp-core";

export const runtime = "nodejs";
export const maxDuration = 30;

// The customer side of a Venus App: no login. It only ever shows what the owner chose to publish, writes only the fields the owner
// exposes, recomputes every price from the stored menu, and is rate-limited per address and per page.
const MIN = 60_000;
const gate = (req: Request, slug: string, name: string, limit: number, windowMs: number): NextResponse | null => {
  const h = sharedLimiter().hit(`ip:${clientIp(req.headers)}:${name}:${slug}`, { name, limit, windowMs });
  return h.ok ? null : NextResponse.json({ error: `Too many requests. Please wait ${retryAfterSeconds(h.retryAfterMs)} seconds.` }, { status: 429 });
};
const NO_STORE = { "Cache-Control": "no-store" };
// Firebase errors carry a `code`; those are ours to log, not the customer's to read.
const safe = (e: unknown) => (e instanceof Error && !(e as { code?: unknown }).code ? e.message : "Something went wrong. Please try again.");

export async function GET(req: Request) {
  try {
    const u = new URL(req.url), slug = (u.searchParams.get("slug") || "").toLowerCase().slice(0, 40);
    const limited = gate(req, slug, "vapp-pub-get", 120, MIN); if (limited) return limited;
    const p = await loadPublic(slug);
    if (!p) return NextResponse.json({ error: "This page is not available." }, { status: 404, headers: NO_STORE });

    const order = u.searchParams.get("order");
    if (order) {
      const st = await publicStatus(slug, order.slice(0, 40), (u.searchParams.get("key") || "").slice(0, 40));
      return st ? NextResponse.json({ ok: true, ...st }, { headers: NO_STORE }) : NextResponse.json({ error: "Order not found." }, { status: 404, headers: NO_STORE });
    }
    const { spec } = p.app, cfg = spec.public!;
    // one page view of the public page (the page asks with view=1 when it opens). Real browsers only; a table QR counts as its own page.
    if (u.searchParams.get("view") === "1" && !isBot(req.headers.get("user-agent"))) {
      const t = (u.searchParams.get("t") || "").replace(/[^A-Za-z0-9 -]/g, "").slice(0, 12).trim();
      const v = recordVisit("app", slug, {
        path: t ? `/table/${t}` : "/", ref: refHost((u.searchParams.get("r") || "").slice(0, 300), u.host), country: (req.headers.get("x-vercel-ip-country") || "").toUpperCase(),
        device: deviceOf(req.headers.get("user-agent")), unique: u.searchParams.get("u") === "1",
      });
      try { waitUntil(v); } catch { /* not on Vercel: the promise still runs */ }
    }
    const menu = cfg.kind === "order"
      ? (await publicMenu(p.uid, p.appId)).filter((m) => m.d.available !== false && m.d.name && Number.isFinite(Number(m.d.price)))
          .sort((a, b) => String(a.d.category ?? "").localeCompare(String(b.d.category ?? "")) || a.ts - b.ts)
          .map((m) => ({ id: m.id, name: String(m.d.name), category: String(m.d.category ?? "Menu"), price: Number(m.d.price), veg: m.d.veg === true ? true : m.d.veg === false ? false : null }))
      : [];
    return NextResponse.json({
      ok: true, title: cfg.title || spec.title, name: spec.title, icon: spec.icon, accent: spec.accent, currency: spec.currency, kind: cfg.kind,
      intro: cfg.intro || "", whatsapp: cfg.whatsapp || "", upi: !!cfg.upi, tables: cfg.tables || 0, menu,
      fields: cfg.kind === "order" ? publicFields(spec).filter((f) => ["customer", "name", "phone", "note"].includes(f.key)) : publicFields(spec),
    }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: safe(e) }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(req: Request) {
  try {
    if (Number(req.headers.get("content-length") || 0) > 32_000) return NextResponse.json({ error: "Request too large." }, { status: 413 });
    const raw = await req.text();
    if (raw.length > 32_000) return NextResponse.json({ error: "Request too large." }, { status: 413 });
    let body: Record<string, unknown> = {};
    try { const j = JSON.parse(raw || "{}"); if (j && typeof j === "object" && !Array.isArray(j)) body = j; } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
    const slug = String(body.slug ?? "").toLowerCase().slice(0, 40);
    const action = String(body.action ?? "submit");
    const limited = action === "paid" ? gate(req, slug, "vapp-pub-paid", 20, 10 * MIN) : gate(req, slug, "vapp-pub-post", 10, 10 * MIN);
    if (limited) return limited;
    if (action === "paid") {
      const ok = await publicClaimPaid(slug, String(body.id ?? "").slice(0, 40), String(body.key ?? "").slice(0, 40));
      return NextResponse.json({ ok }, { headers: NO_STORE });
    }
    const r = await createPublic(slug, body);
    return NextResponse.json({ ok: true, ...r }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: safe(e) }, { status: 400, headers: NO_STORE });
  }
}
