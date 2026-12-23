// Edge middleware: a per-IP flood guard for every /api/* request. It runs before any route code.
// It is deliberately generous (normal use never gets near it) and skips webhooks that prove themselves with signatures
// (Telegram, Slack, Twilio, Paddle, the meeting bot, cron ticks). The per-user limits live in lib/request.ts.
// Switch it off in an emergency with RATE_LIMIT=off.
import { NextResponse, type NextRequest } from "next/server";
import { clientIp, ipRuleFor, rateLimitOn, retryAfterSeconds, sharedLimiter } from "@/lib/rate-limit";

// every page and file, except the build's own static assets
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|json|txt|xml|woff2?|ttf|mp4|webm|mp3|wav|webmanifest)$).*)"] };

// Published websites: https://<name>.<SITES_DOMAIN> shows the page of that name (the same page is also at /site/<name>).
const SITES_DOMAIN = (process.env.SITES_DOMAIN || process.env.NEXT_PUBLIC_SITES_DOMAIN || "agenticvnus.xyz").toLowerCase();
// These names are never websites: they stay the normal app (e.g. app.agenticvnus.xyz, www.agenticvnus.xyz). Keep in sync with RESERVED in lib/sites-server.ts.
const RESERVED_SUBS = new Set(["www", "app", "api", "admin", "mail", "ftp", "static", "assets", "cdn", "dashboard", "login", "account", "support", "help", "blog", "docs", "status"]);

// Custom domains (Pro): set APP_HOSTS=agenticvnus.xyz,www.agenticvnus.xyz,app.agenticvnus.xyz (every host of the app itself).
// Any OTHER host that reaches this deployment is a customer domain and shows the website connected to it (/site/__domain).
const APP_HOSTS = new Set(String(process.env.APP_HOSTS || process.env.NEXT_PUBLIC_APP_HOSTS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean));
function isCustomHost(host: string): boolean {
  if (!APP_HOSTS.size || APP_HOSTS.has(host)) return false;
  if (host === SITES_DOMAIN || host.endsWith("." + SITES_DOMAIN)) return false;
  return !(host === "localhost" || host.endsWith(".vercel.app") || /^[\d.]+$/.test(host) || !host.includes("."));
}

export function middleware(req: NextRequest) {
  const host = (req.headers.get("host") || "").toLowerCase().split(":")[0];
  const p0 = req.nextUrl.pathname;
  if (isCustomHost(host) && !p0.startsWith("/api/") && !p0.startsWith("/_next/") && !/\.[a-z0-9]{1,6}$/i.test(p0)) {
    const url = req.nextUrl.clone();
    url.pathname = "/site/__domain";
    return NextResponse.rewrite(url);
  }
  if (host.endsWith("." + SITES_DOMAIN) && !req.nextUrl.pathname.startsWith("/api/") && !req.nextUrl.pathname.startsWith("/_next/")) {
    const sub = host.slice(0, -(SITES_DOMAIN.length + 1));
    if (/^[a-z0-9-]{3,40}$/.test(sub) && !RESERVED_SUBS.has(sub)) {
      const url = req.nextUrl.clone();
      url.pathname = `/site/${sub}`;
      return NextResponse.rewrite(url);
    }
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
