import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { enforceUserLimit, requestStatus } from "@/lib/request";
import { appBase, disconnectLink, LinkError, linkStatus, setCountry, startAuth } from "@/lib/link-wallet";
import { providersFor } from "@/lib/pay-providers";

// The OWNER manages the Link wallet here (signed in). A running task can never call this route.
// The tokens never leave the server: this route only says "connected or not" and gives the address to approve at Link.
export const runtime = "nodejs";
export const maxDuration = 30;

const fail = (m: string, st = 500) => NextResponse.json({ error: m }, { status: st });

export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => ({}));
    const auth = await authFromRequest(req, raw?.uid);
    if (auth.job) return fail("Only the signed-in owner can manage the Link wallet.", 403);
    enforceUserLimit(req, auth.uid, false);
    const base = appBase(req);

    switch (String(raw?.action || "")) {
      case "status": {
        const st = await linkStatus(auth.uid, base);
        return NextResponse.json({ ...st, providers: providersFor(st.country) });
      }
      case "set_country": {
        const country = await setCountry(auth.uid, raw?.country);
        return NextResponse.json({ country, providers: providersFor(country) });
      }
      case "start":
        return NextResponse.json({ url: await startAuth(auth.uid, base) });
      case "disconnect":
        await disconnectLink(auth.uid);
        return NextResponse.json({ ok: true });
      default:
        return fail("Unknown action.", 400);
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Link wallet request failed.", err instanceof LinkError ? err.status : requestStatus(err));
  }
}
