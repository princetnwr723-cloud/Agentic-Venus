import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { gateState } from "@/lib/coworker-gate-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

/** The open chat asks which apps its coworker still needs. Same check the server runs before every reply. */
export async function POST(req: Request) {
  try {
    const b = await readBody(req, { maxBytes: 2 * 1024 });
    const chatId = String(b.chatId || "");
    if (!/^[A-Za-z0-9_-]{4,160}$/.test(chatId)) return NextResponse.json({ error: "Bad chat." }, { status: 400 });
    const g = await gateState(String(b.uid), chatId);
    return NextResponse.json({ ok: true, requires: g.requires, missing: g.missing, ready: g.missing.length === 0 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not check." }, { status: requestStatus(err) });
  }
}
