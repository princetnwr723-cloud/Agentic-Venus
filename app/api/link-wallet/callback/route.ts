import { NextResponse } from "next/server";
import { appBase, dropState, finishAuth } from "@/lib/link-wallet";
import { publicError } from "@/lib/request";

// Link sends the owner's browser back here after they approve (or decline). There is no sign-in header on a redirect, so the
// single-use random "state" saved when the owner pressed Connect is what proves who this is. Nothing secret goes in the address we redirect to.
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(req: Request) {
  const u = new URL(req.url);
  const state = u.searchParams.get("state") ?? "";
  const go = (base: string, q: string) => NextResponse.redirect(`${base}/vpassword?${q}`, 302);
  try {
    if (u.searchParams.get("error")) {
      await dropState(state);
      return go(appBase(req), "link=declined");
    }
    const r = await finishAuth(state, u.searchParams.get("code") ?? "");
    return go(r.base || appBase(req), "link=connected");
  } catch (e) {
    return go(appBase(req), "link=error&reason=" + encodeURIComponent((publicError(e, "Could not connect.")).slice(0, 160)));
  }
}
