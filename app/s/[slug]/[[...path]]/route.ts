// Serves a published site on  <name>.<SITES_DOMAIN>  (middleware.ts rewrites every request of such a host to /s/<name>/...).
//   GET/HEAD  the site's files, with window.AV and the "Made by AgenticVenus" badge added to every HTML page; HTML page views are counted here
//   POST      /_av/submit/<collection>   a visitor's form -> the owner's managed backend
// SECURITY: a visitor's browser must only ever reach this code through the site's OWN host. The same URL on the app's host
// (https://app.example/s/<name>/...) would run an owner's JavaScript on the app's origin, so every request is checked against its Host header first.
import { NextResponse, type NextRequest } from "next/server";
import { waitUntil } from "@vercel/functions";
import { clientIp, retryAfterSeconds, sharedLimiter } from "@/lib/rate-limit";
import {
  SITE_LIMITS, cleanSubmission, contentType, dayKey, deviceOf, fileCandidates, hasExtension, injectIntoHtml, isBot, isHtml, normalizePath,
  refHost, safeCollection, siteSlugFromHost,
} from "@/lib/site-core";
import { addRow, appBase, appPageExists, getSite, readFile, recordVisit, sitesDomain, statsTz, type SiteDoc } from "@/lib/site-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

type Ctx = { params: { slug: string; path?: string[] } };

const BASE_HEADERS: Record<string, string> = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" };
const page = (status: number, title: string, text: string) =>
  new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0b10;color:#e8e8f0;font:16px system-ui,sans-serif;text-align:center"><div style="padding:24px"><h1 style="font-size:22px;margin:0 0 8px">${title}</h1><p style="margin:0;color:#a0a0b4">${text}</p></div></body></html>`, {
    status, headers: { ...BASE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });

/** The site this request is for, only when the Host header really is that site's own address. */
function ownSite(req: NextRequest, slug: string): boolean {
  return siteSlugFromHost(req.headers.get("host"), sitesDomain()) === String(slug || "").toLowerCase();
}
/** The path inside the site: the rewritten /s/<name>/... prefix is removed when it is still there. */
function sitePath(req: NextRequest, slug: string): string | null {
  let p = req.nextUrl.pathname;
  const pre = `/s/${slug}`;
  if (p === pre) p = "/"; else if (p.startsWith(pre + "/")) p = p.slice(pre.length);
  return normalizePath(p);
}
const hostOf = (req: NextRequest) => String(req.headers.get("host") || "").toLowerCase();

async function serve(req: NextRequest, { params }: Ctx, head: boolean): Promise<NextResponse> {
  const slug = String(params.slug || "").toLowerCase();
  if (!ownSite(req, slug)) return page(404, "Not found", "There is nothing here.");
  const rel = sitePath(req, slug);
  if (rel === null) return page(404, "Not found", "There is nothing at this address.");
  const site = await getSite(slug);
  if (!site && appBase() && (await appPageExists(slug))) return NextResponse.redirect(`${appBase()}/a/${slug}${req.nextUrl.search}`, 307);   // a store / booking page made with Venus Apps
  if (!site || !site.files["index.html"]) return page(404, "This site is not online", "Nothing is published at this address (yet). Build and publish yours with AgenticVenus.");
  if (site.suspended) return page(451, "Site unavailable", "This site has been suspended.");

  let hit = fileCandidates(rel).find((c) => site.files[c]) ?? "";
  let status = 200;
  if (!hit) {
    if (site.files["404.html"]) { hit = "404.html"; status = 404; }
    else if (!hasExtension(rel)) hit = "index.html";            // single-page apps: any address without a file extension opens the front page
    else return page(404, "File not found", "This file does not exist on the site.");
  }
  const f = await readFile(site, hit);
  if (!f) return page(404, "File not found", "This file does not exist on the site.");

  if (!isHtml(hit)) {
    return new NextResponse(head ? null : new Uint8Array(f.buf), {
      status, headers: { ...BASE_HEADERS, "Content-Type": contentType(hit), "Content-Length": String(f.buf.length), "Cache-Control": "public, max-age=300, s-maxage=300" },
    });
  }
  const sb = site.backend.mode === "supabase" ? site.backend.supabase : undefined;
  const body = injectIntoHtml(f.buf.toString("utf8"), { badge: true, appUrl: appBase(), supabase: sb ? { url: sb.url, anonKey: sb.anonKey } : null });
  const headers: Record<string, string> = { ...BASE_HEADERS, "Content-Type": contentType(hit), "Cache-Control": "no-cache" };

  // count the visit: real browsers only, one page view per HTML page, one visitor per day (a cookie that holds today's date, nothing else)
  const ua = req.headers.get("user-agent") || "";
  const prefetch = /prefetch|prerender/i.test(`${req.headers.get("purpose") || ""} ${req.headers.get("sec-purpose") || ""}`);
  if (!head && status === 200 && !isBot(ua) && !prefetch) {
    const today = dayKey(Date.now(), statsTz());
    const seen = /(?:^|;\s*)av_d=([0-9-]+)/.exec(req.headers.get("cookie") || "")?.[1] === today;
    if (!seen) headers["Set-Cookie"] = `av_d=${today}; Path=/; Max-Age=86400; SameSite=Lax${req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https" ? "; Secure" : ""}`;
    const route = "/" + hit.replace(/(^|\/)index\.html$/, "$1");
    const p = recordVisit("site", slug, {
      path: route, ref: refHost(req.headers.get("referer"), hostOf(req)), country: (req.headers.get("x-vercel-ip-country") || "").toUpperCase(),
      device: deviceOf(ua), unique: !seen,
    });
    try { waitUntil(p); } catch { /* not on Vercel: the promise still runs */ }
  }
  return new NextResponse(head ? null : body, { status, headers });
}

export async function GET(req: NextRequest, ctx: Ctx) { try { return await serve(req, ctx, false); } catch { return page(500, "Something went wrong", "Please try again in a moment."); } }
export async function HEAD(req: NextRequest, ctx: Ctx) { try { return await serve(req, ctx, true); } catch { return page(500, "Something went wrong", "Please try again in a moment."); } }

// ---------------- forms: POST /_av/submit/<collection> ----------------
const json = (o: unknown, status = 200) => NextResponse.json(o, { status, headers: { ...BASE_HEADERS, "Cache-Control": "no-store" } });

async function readFields(req: NextRequest): Promise<Record<string, unknown> | null> {
  const type = (req.headers.get("content-type") || "").toLowerCase();
  if (Number(req.headers.get("content-length") || 0) > SITE_LIMITS.body * 4) return null;   // a little room for multipart framing
  if (type.includes("multipart/form-data") || type.includes("application/x-www-form-urlencoded")) {
    const fd = await req.formData();
    const out: Record<string, unknown> = {};
    for (const [k, v] of fd.entries()) {
      if (typeof v !== "string") continue;                                                    // uploaded files are not accepted
      out[k] = k in out ? [...(Array.isArray(out[k]) ? (out[k] as unknown[]) : [out[k]]), v] : v;
    }
    return out;
  }
  const raw = await req.text();
  if (raw.length > SITE_LIMITS.body) return null;
  try { const j = JSON.parse(raw || "{}"); return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null; } catch { return null; }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const slug = String(params.slug || "").toLowerCase();
  if (!ownSite(req, slug)) return json({ error: "Not found." }, 404);
  const rel = sitePath(req, slug) ?? "";
  const m = /^_av\/submit\/([A-Za-z0-9_-]{1,40})\/?$/.exec(rel);
  const collection = m ? safeCollection(m[1]) : "";
  if (!collection) return json({ error: "Not found." }, 404);

  // only the site's own pages may send forms to it
  const origin = req.headers.get("origin");
  if (origin && origin !== "null") { try { if (new URL(origin).host.toLowerCase() !== hostOf(req)) return json({ error: "Forbidden." }, 403); } catch { return json({ error: "Forbidden." }, 403); } }

  const h = sharedLimiter().hit(`ip:${clientIp(req.headers)}:site-submit:${slug}`, { name: "site-submit", limit: 8, windowMs: 10 * 60_000 });
  if (!h.ok) return json({ error: `Too many messages. Please wait ${retryAfterSeconds(h.retryAfterMs)} seconds.` }, 429);

  const site: SiteDoc | null = await getSite(slug);
  if (!site || site.suspended || !site.files["index.html"]) return json({ error: "This site is not available." }, 404);
  if (site.backend.mode !== "managed") return json({ error: "This site's forms are not turned on." }, 404);

  const wantsHtml = /text\/html/.test(req.headers.get("accept") || "") && !/json/.test(req.headers.get("accept") || "");
  const back = (note: string, status: number) => (wantsHtml
    ? page(status, status === 200 ? "Thank you!" : "Could not send", `${note} <a style="color:#9d8cff" href="javascript:history.back()">Go back</a>`)
    : json(status === 200 ? { ok: true } : { error: note }, status));
  try {
    const fields = await readFields(req);
    if (!fields) return back("The message was too large or not readable.", 400);
    const c = cleanSubmission(fields);
    if (!c.ok) return c.spam ? back("Thanks.", 200) : back(c.error, 400);                    // a bot gets a friendly answer and nothing is stored
    await addRow(slug, collection, c.d);
    return back("Your message was sent.", 200);
  } catch (e) {
    return back(e instanceof Error && !(e as { code?: unknown }).code ? e.message : "Something went wrong. Please try again.", 400);
  }
}
