import { NextResponse } from "next/server";
import { readBoundedJson } from "@/lib/site-body";
import { siteData } from "@/lib/sites-server";

export const runtime = "nodejs";

// Public: the data of a published website (window.storage). Shared by the visitors of that one site.
export async function POST(req: Request) {
  try {
    const b = await readBoundedJson(req, 260_000);
    const args = Array.isArray(b.args) ? b.args.map((x: unknown) => String(x ?? "")) : [];
    return NextResponse.json({ value: await siteData(String(b.slug || ""), String(b.op || ""), args) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: (e as { status?: number })?.status ?? 400 });
  }
}
