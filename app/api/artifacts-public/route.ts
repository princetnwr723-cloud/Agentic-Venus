import { NextResponse } from "next/server";
import { countView, getPublished } from "@/lib/artifacts-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public, no login: returns only the artifact (never who owns it). The page that shows it runs it in a sandboxed iframe.
export async function GET(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get("id") || "";
    const v = await getPublished(id);
    if (!v) return NextResponse.json({ error: "This page does not exist (or was taken offline)." }, { status: 404 });
    if (new URL(req.url).searchParams.get("v") !== "0") void countView(v.id);
    return NextResponse.json(v, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load this page." }, { status: 500 });
  }
}
