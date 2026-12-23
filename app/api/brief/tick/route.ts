import { NextResponse } from "next/server";
import { cronDenied } from "@/lib/cron-auth";
import { tickBriefs } from "@/lib/brief-server";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// Scheduler entry (same secret as the routines). Sends the morning brief to every owner whose hour has come.
// It is safe to call every 5 minutes: one transaction per owner and day decides who sends, so nothing is sent twice.
export async function POST(req: Request) {
  const denied = cronDenied(req);
  if (denied) return denied;
  try { return NextResponse.json({ ok: true, ...(await tickBriefs()) }); }
  catch (err) { return NextResponse.json({ ok: false, error: publicError(err, "Brief tick failed.") }, { status: 500 }); }
}