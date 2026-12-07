import { NextResponse } from "next/server";
import { trackVisit } from "@/lib/sites-server";

export const runtime = "nodejs";

const device = (ua: string) => (/ipad|tablet/i.test(ua) ? "tablet" : /mobi|android|iphone/i.test(ua) ? "mobile" : "desktop");
// Public beacon: one visit. No cookies; the browser sends a random id it keeps for itself.
export async function POST(req: Request) {
  try {
    const b = await req.json().catch(() => ({}));
    const ref = (() => { try { return new URL(String(b.ref || "")).hostname.replace(/^www\./, ""); } catch { return "direct"; } })();
    await trackVisit(String(b.slug || ""), { vid: String(b.vid || "anon"), ref, device: device(req.headers.get("user-agent") || ""), country: req.headers.get("x-vercel-ip-country") || req.headers.get("cf-ipcountry") || "unknown", path: String(b.path || "home").slice(0, 40) });
  } catch { /* a counter must never break a page */ }
  return NextResponse.json({ ok: true });
}
