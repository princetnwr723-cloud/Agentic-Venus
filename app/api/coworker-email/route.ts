import { NextResponse } from "next/server";
import { readBody, publicError, requestStatus } from "@/lib/request";
import { ensureCoworkerAddress, resendConfig, usageText, emailDomain } from "@/lib/resend-server";
import { getAdminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const maxDuration = 30;

// Coworker email status for Settings + the coworker profile.
// Before Resend setup this answers calmly with configured:false — no errors.
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid ?? "");
    const action = String(body.action ?? "status");
    const configured = Boolean(resendConfig());

    if (action === "status") {
      const chatId = String(body.chatId ?? "");
      const one = chatId ? await ensureCoworkerAddress(uid, chatId) : null;
      const chatsSnap = await getAdminDb().collection("users").doc(uid).collection("chats").limit(60).get().catch(() => null);
      const coworkers = (chatsSnap?.docs ?? [])
        .map((d) => d.data() as any)
        .filter((c) => c.kind !== "group")
        .map((c) => ({ name: String(c.agentName ?? "Coworker"), address: String(c.emailAddress ?? "") }))
        .filter((c) => c.address);
      const usage = configured ? await usageText() : null;
      return NextResponse.json({
        ok: true, configured, domain: emailDomain(),
        address: one?.address ?? null,
        coworkers,
        usage: usage ? { dayCount: usage.dayCount, monthCount: usage.monthCount, warn: usage.warn, text: usage.text } : null,
      });
    }
    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: publicError(e, "Email status could not load just now. Please try again in a moment.") }, { status: requestStatus(e) });
  }
}
