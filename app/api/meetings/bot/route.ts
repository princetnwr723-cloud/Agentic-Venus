import { NextResponse } from "next/server";
import { appBaseUrl } from "@/lib/voice-server";
import { handleBotRequest } from "@/lib/meetings-server";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// The meeting bridge (services/meeting-bridge, which holds the live stream of the MeetingBaaS bot) reports here every second or two: the lines that were said.
// The answer tells it what to say next (with the voice of the agent). The key in the header works for that one meeting only.
export async function POST(req: Request) {
  const token = req.headers.get("x-venus-meeting") || "";
  const text = await req.text().catch(() => "");
  if (text.length > 4_000_000) return NextResponse.json({ ok: false, error: "Too large." }, { status: 413 });
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 }); }
  const botId = String((body as { botId?: unknown }).botId ?? "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
  if (!botId || !token) return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  let site = "";
  try { site = appBaseUrl(req); } catch { site = new URL(req.url).origin; }
  try {
    const r = await handleBotRequest(botId, token, body, site);
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) {
    // the bot tries again by itself: say so, and keep the reason short
    return NextResponse.json({ ok: false, error: publicError(e, "The meeting bot could not start.") }, { status: 500 });
  }
}
