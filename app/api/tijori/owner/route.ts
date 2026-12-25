import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { isOwner } from "@/lib/owner";

export const runtime = "nodejs";

// Owner tab gate for the tijori page. Returns only yes/no — never any key material.
export async function POST(req: Request) {
  try {
    const auth = await authFromRequest(req);
    if (auth.job) return NextResponse.json({ owner: false });
    return NextResponse.json({ owner: await isOwner(auth.uid) });
  } catch {
    return NextResponse.json({ owner: false }, { status: 401 });
  }
}
