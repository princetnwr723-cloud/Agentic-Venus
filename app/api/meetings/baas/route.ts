import { NextResponse } from "next/server";
import { appBaseUrl } from "@/lib/voice-server";
import { handleBaasCallback } from "@/lib/meetings-server";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// MeetingBaaS calls this when a bot has finished (bot.completed) or failed (bot.failed). The secret it sends in the x-mb-secret header is the key of that one meeting.
export async function POST(req: Request) {
  const secret = req.headers.get("x-mb-secret") || "";
  const text = await req.text().catch(() => "");
  if (text.length > 2_000_000) return NextResponse.json({ ok: false, error: "Too large." }, { status: 413 });
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 }); }
  if (!secret) return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  let site = "";
  try { site = appBaseUrl(req); } catch { site = new URL(req.url).origin; }
  try {
    const r = await handleBaasCallback(body, secret, site);
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) {
    // a 500 makes MeetingBaaS try again, which is what we want for a short database problem
    return NextResponse.json({ ok: false, error: publicError(e, "The meeting bot could not start.") }, { status: 500 });
  }
}
