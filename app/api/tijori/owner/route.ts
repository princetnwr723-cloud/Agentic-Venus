import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { isOwner, isOwnerEmail } from "@/lib/owner";

export const runtime = "nodejs";

// Owner tab gate for the tijori page. Returns only yes/no — never any key material.
export async function POST(req: Request) {
  try {
    const auth = await authFromRequest(req);
    if (auth.job) return NextResponse.json({ owner: false });
    // Tab visibility only — the owner vault is sealed under the caller's own
    // uid either way, so recognising Prince by his token email (even when
    // OWNER_EMAILS env is unset / email unverified) grants nothing extra.
    return NextResponse.json({ owner: (await isOwner(auth.uid)) || isOwnerEmail(auth.email) });
  } catch {
    return NextResponse.json({ owner: false }, { status: 401 });
  }
}
