import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { analyticsFor, cleanSiteInput, getSettings, listSites, publishSite, removeSite, saveSettings, siteForArtifact, SITES_DOMAIN } from "@/lib/sites-server";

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
        const a = cleanSiteInput(body.artifact);
        if (!a) return fail("There is nothing to publish.");
        return NextResponse.json({ site: await publishSite(uid, chatId, a, body.slug ? slug : undefined), domain: SITES_DOMAIN });
      }
      case "for": return NextResponse.json({ site: await siteForArtifact(uid, chatId, String(body.artId || "")), domain: SITES_DOMAIN });
      case "settings": return NextResponse.json({ site: await getSettings(uid, slug), domain: SITES_DOMAIN });
      case "save": return NextResponse.json({ site: await saveSettings(uid, slug, body.settings) });
      case "analytics": return NextResponse.json(await analyticsFor(uid, slug, Math.min(30, Math.max(7, Number(body.days) || 14))));
      case "unpublish": return NextResponse.json({ ok: await removeSite(uid, slug) });
      case "list": return NextResponse.json({ items: await listSites(uid), domain: SITES_DOMAIN });
      default: return fail("Unknown action.");
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Websites failed.", (e as { status?: number })?.status ?? requestStatus(e));
  }
}
