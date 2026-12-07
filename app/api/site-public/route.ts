import { NextResponse } from "next/server";
import { getPublicSite } from "@/lib/sites-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public, no login: only the page and its public settings (never who owns it).
export async function GET(req: Request) {
  try {
    const v = await getPublicSite(new URL(req.url).searchParams.get("slug") || "");
    if (!v) return NextResponse.json({ error: "This website does not exist (or was taken offline)." }, { status: 404 });
    return NextResponse.json(v, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Could not load this website." }, { status: 500 }); }
}
