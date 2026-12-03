import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import {
  connectSupabase, deleteRow, getAppInsights, getOwnedSite, getStatsView, listRows, listSites, sitesDomain, supabaseRows, supabaseTables, tierFor, unpublish, urlFor, switchToManaged,
  type SiteDoc,
} from "@/lib/site-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
// What the panel may see about a site. Keys never leave the server: only whether a secret key is saved.
const view = (s: SiteDoc) => ({
  slug: s.slug, title: s.title, url: urlFor(s.slug), version: s.version, files: Object.keys(s.files).length, bytes: s.total, rows: s.rows,
  createdAt: s.createdAt, updatedAt: s.updatedAt, suspended: !!s.suspended,
  backend: s.backend.mode === "supabase" && s.backend.supabase
    ? { mode: "supabase" as const, url: s.backend.supabase.url, hasService: s.backend.supabase.hasService }
    : { mode: "managed" as const },
});

// The owner's side of hosted sites (the Sites panel). Everything is scoped by the verified uid that readBody forces:
// getOwnedSite answers "not found" for a site that belongs to somebody else.
export async function POST(req: Request) {
  try {
    const body = await readBody(req, { maxBytes: 32 * 1024 });
    const uid = String(body.uid), action = str(body.action, 24), slug = str(body.slug, 40);
    const fresh = (s: SiteDoc) => ({ ...view(s) });

    const tierInfo = async () => { const t = await tierFor(uid); return { id: t.id, name: t.name, sites: t.sites, historyDays: t.historyDays }; };
    if (action === "list") return NextResponse.json({ ok: true, enabled: !!sitesDomain(), domain: sitesDomain(), tier: await tierInfo(), sites: (await listSites(uid)).map(view) }, { headers: { "Cache-Control": "no-store" } });
    // the numbers of one Venus App (its public page: visits, orders / bookings / enquiries, money), cut to the plan
    if (action === "app_insights") {
      const appId = str(body.appId, 90);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(appId)) throw new RequestError("Missing app id.", 400);
      return NextResponse.json({ ok: true, ...(await getAppInsights(uid, appId, await tierFor(uid), Number(body.days) || 30)) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!slug) throw new RequestError("Missing site.", 400);

    if (action === "stats") { const s = await getOwnedSite(uid, slug); return NextResponse.json({ ok: true, stats: await getStatsView("site", s.slug, await tierFor(uid), Number(body.days) || 30) }, { headers: { "Cache-Control": "no-store" } }); }
    if (action === "rows") {
      const s = await getOwnedSite(uid, slug);
      return NextResponse.json({ ok: true, ...(await listRows(s.slug, str(body.collection, 40) || undefined, 100)) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "row_delete") { const s = await getOwnedSite(uid, slug); return NextResponse.json({ ok: true, deleted: await deleteRow(s.slug, str(body.id, 40)) }); }
    if (action === "unpublish") { await unpublish(uid, slug); return NextResponse.json({ ok: true }); }
    if (action === "connect_supabase") {
      await connectSupabase(uid, slug, { url: body.url, anonKey: body.anonKey, serviceKey: body.serviceKey });
      return NextResponse.json({ ok: true, site: fresh(await getOwnedSite(uid, slug)) });
    }
    if (action === "use_managed") { await switchToManaged(uid, slug); return NextResponse.json({ ok: true, site: fresh(await getOwnedSite(uid, slug)) }); }
    if (action === "sb_tables") return NextResponse.json({ ok: true, ...(await supabaseTables(uid, slug)) }, { headers: { "Cache-Control": "no-store" } });
    if (action === "sb_rows") return NextResponse.json({ ok: true, ...(await supabaseRows(uid, slug, body.table, 50)) }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sites request failed." }, { status: requestStatus(e, e instanceof Error && /not found|not allowed/i.test(e.message) ? 404 : 400) });
  }
}
