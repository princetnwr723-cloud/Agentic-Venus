import { NextResponse } from "next/server";
import { readBody, requestStatus, publicError } from "@/lib/request";
import { addCustomDomain, analyticsFor, checkCustomDomain, cleanSiteInput, getSettings, isProUser, listSites, publishSite, removeCustomDomain, removeSite, saveSettings, siteForArtifact, SITES_DOMAIN } from "@/lib/sites-server";
import { assertPaidAccess } from "@/lib/paid-access-server";

export const runtime = "nodejs";
export const maxDuration = 30;
const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

// Signed-in owner: publish an artifact as a website, settings, analytics, list, take offline.
export async function POST(req: Request) {
  try {
    const body = await readBody(req, { maxBytes: 1_600_000 });
    const uid = String(body.uid);
    const chatId = String(body.chatId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    const slug = String(body.slug || "");
    switch (String(body.action || "list")) {
      case "publish": {
        await assertPaidAccess(uid); // trial-only: publishing needs a plan/trial (existing sites, list, analytics stay open)
        const a = cleanSiteInput(body.artifact);
        if (!a) return fail("There is nothing to publish.");
        return NextResponse.json({ site: await publishSite(uid, chatId, a, body.slug ? slug : undefined), domain: SITES_DOMAIN });
      }
      case "for": return NextResponse.json({ site: await siteForArtifact(uid, chatId, String(body.artId || "")), domain: SITES_DOMAIN, pro: await isProUser(uid) });
      case "domain-add": return NextResponse.json(await addCustomDomain(uid, slug, String(body.domain || "")));
      case "domain-check": return NextResponse.json(await checkCustomDomain(uid, slug));
      case "domain-remove": return NextResponse.json(await removeCustomDomain(uid, slug));
      case "settings": return NextResponse.json({ site: await getSettings(uid, slug), domain: SITES_DOMAIN });
      case "save": return NextResponse.json({ site: await saveSettings(uid, slug, body.settings) });
      case "analytics": return NextResponse.json(await analyticsFor(uid, slug, Math.min(30, Math.max(7, Number(body.days) || 14))));
      case "unpublish": return NextResponse.json({ ok: await removeSite(uid, slug) });
      case "list": return NextResponse.json({ items: await listSites(uid), domain: SITES_DOMAIN });
      default: return fail("Unknown action.");
    }
  } catch (e) {
    return fail(publicError(e, "Websites failed."), (e as { status?: number })?.status ?? requestStatus(e));
  }
}
