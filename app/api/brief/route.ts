import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { openBrief } from "@/lib/brief-server";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const action = String(body.action || "sync");
    if (!["sync", "save", "now"].includes(action)) throw new RequestError("Unknown action.", 400);
    return NextResponse.json({ ok: true, ...(await openBrief(String(body.uid), action as "sync" | "save" | "now", body)) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Brief request failed." }, { status: requestStatus(err) });
  }
}
