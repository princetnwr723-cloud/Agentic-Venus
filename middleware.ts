// Edge middleware: a per-IP flood guard for every /api/* request. It runs before any route code.
// It is deliberately generous (normal use never gets near it) and skips webhooks that prove themselves with signatures
// (Telegram, Slack, Twilio, Gumroad, the meeting bot, cron ticks). The per-user limits live in lib/request.ts.
// Switch it off in an emergency with RATE_LIMIT=off.
// Hosted sites: a request whose Host is <name>.<SITES_DOMAIN> (a user's published site) is rewritten to app/s/[slug], EVERYTHING of it, /api/* included,
// so nothing of the app itself can be reached through a site's address. With SITES_DOMAIN unset this does nothing.
import { NextResponse, type NextRequest } from "next/server";
import { clientIp, ipRuleFor, rateLimitOn, retryAfterSeconds, sharedLimiter } from "@/lib/rate-limit";
import { siteSlugFromHost } from "@/lib/site-core";

// every page and file, except the build's own static assets; the site check below returns at once for the app's own host
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };

export function middleware(req: NextRequest) {
  const slug = siteSlugFromHost(req.headers.get("host"), process.env.SITES_DOMAIN);
  if (slug) {
    const url = req.nextUrl.clone();
    url.pathname = `/s/${slug}${req.nextUrl.pathname === "/" ? "" : req.nextUrl.pathname}`;
    return NextResponse.rewrite(url);
  }
  if (!req.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();
  if (!rateLimitOn()) return NextResponse.next();
  const rule = ipRuleFor(req.nextUrl.pathname);
  if (!rule) return NextResponse.next();
  const ip = clientIp(req.headers);
  const h = sharedLimiter().hit(`ip:${ip}:${rule.name}`, rule);
  if (h.ok) return NextResponse.next();
  const secs = retryAfterSeconds(h.retryAfterMs);
  return NextResponse.json(
    { error: `Too many requests from this network. Please wait ${secs} seconds and try again.` },
    { status: 429, headers: { "Retry-After": String(secs), "Cache-Control": "no-store" } }
  );
}
