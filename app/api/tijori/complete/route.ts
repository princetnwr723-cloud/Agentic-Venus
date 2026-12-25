import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { isOwner, isOwnerEmail } from "@/lib/owner";
import { markTijoriComplete } from "@/lib/tijori-setup";

export const runtime = "nodejs";

// Prince bands the tijori page after saving keys: verifies every required
// key name is in his sealed owner vault, then /tijori becomes a 404 for
// everyone. Re-enable only via Firestore ops/tijoriSetup enabled=true.
export async function POST(req: Request) {
  try {
    const auth = await authFromRequest(req);
    if (auth.job || !((await isOwner(auth.uid)) || isOwnerEmail(auth.email))) {
      return NextResponse.json({ ok: false }, { status: 403 });
    }
    const r = await markTijoriComplete(auth.uid);
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
}
