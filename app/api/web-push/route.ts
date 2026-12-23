import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { verifyUser } from "@/lib/server-auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { getVapidKeys } from "@/lib/web-push-server";
import { vapidPublicView } from "@/lib/vapid-core";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 15;

const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 40);

function fail(e: unknown) {
  const m = publicError(e, "Request failed.");
  return NextResponse.json({ error: m }, { status: /session|sign in|token|auth/i.test(m) ? 401 : 500 });
}

/**
 * The VAPID public key a signed-in browser subscribes with. The pair
 * auto-provisions server-side on first use (Firestore ops/vapid), so this
 * works with zero manual setup. Only the public half ever leaves the server.
 */
export async function GET(req: Request) {
  try {
    await verifyUser(req);
    return NextResponse.json(vapidPublicView(await getVapidKeys()));
  } catch (e) {
    return fail(e);
  }
}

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
    return fail(e);
  }
}

/** Removes this browser's subscription (Settings → Turn off notifications). */
export async function DELETE(req: Request) {
  try {
    const { uid } = await verifyUser(req);
    const b = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
    if (typeof b.endpoint !== "string" || !b.endpoint.startsWith("https://")) {
      return NextResponse.json({ error: "Bad subscription." }, { status: 400 });
    }
    await getAdminDb().collection("users").doc(uid).collection("webPush").doc(idOf(b.endpoint))
      .delete().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
