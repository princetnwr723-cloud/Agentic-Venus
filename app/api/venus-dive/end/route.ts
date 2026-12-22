import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { endDiveSession } from "@/lib/billing-server";

export const runtime = "nodejs";
export const maxDuration = 30;

/** STOP/Finish: meter the final seconds of a dive session and forget it. No frames involved. */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    await endDiveSession(String(body.uid), String(body.sessionId || "default"));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not end the dive session." },
      { status: requestStatus(err) },
    );
  }
}
