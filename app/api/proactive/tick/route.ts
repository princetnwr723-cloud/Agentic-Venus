import { NextResponse } from "next/server";
import { runProactive } from "@/lib/proactive";
import { cronDenied } from "@/lib/cron-auth";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// Called every few minutes by the GitHub Actions workflow with the same secret as the other ticks.
export async function POST(req: Request) {
  const denied = cronDenied(req);
  if (denied) return denied;
  try {
    const results = await runProactive();
    return NextResponse.json({ checked: results.length, results });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Proactive tick failed.") }, { status: 500 });
  }
}