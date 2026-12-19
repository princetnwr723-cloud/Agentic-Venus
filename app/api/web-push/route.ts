import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { verifyUser } from "@/lib/server-auth";
import { getAdminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const maxDuration = 15;

const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 40);

/** Saves one browser push subscription for the signed-in owner. */
export async function POST(req: Request) {
  try {
    const { uid } = await verifyUser(req);
    const b = (await req.json().catch(() => ({}))) as {
      endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown };
    };
    if (typeof b.endpoint !== "string" || !b.endpoint.startsWith("https://")
      || typeof b.keys?.p256dh !== "string" || typeof b.keys?.auth !== "string") {
      return NextResponse.json({ error: "Bad subscription." }, { status: 400 });
    }
    await getAdminDb().collection("users").doc(uid).collection("webPush").doc(idOf(b.endpoint))
      .set({ endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: b.keys.auth }, at: Date.now() });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const m = e instanceof Error ? e.message : "Request failed.";
    return NextResponse.json({ error: m }, { status: /session|sign in|token|auth/i.test(m) ? 401 : 500 });
  }
}
