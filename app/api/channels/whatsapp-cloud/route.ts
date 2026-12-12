import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { signChannelToken } from "@/lib/channels";
import { appBaseUrl } from "@/lib/voice-server";
import { loadWa, removeWa, saveWa, sendWa } from "@/lib/whatsapp-cloud-server";

export const runtime = "nodejs";
export const maxDuration = 30;

// Settings for the WhatsApp Cloud channel. Secrets are accepted here and go straight to the vault; they are never sent back.
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "get");
    const info = async () => {
      const c = await loadWa(uid);
      let base = ""; try { base = appBaseUrl(req); } catch { base = new URL(req.url).origin; }
      return { configured: Boolean(c), phoneNumberId: c?.phoneNumberId ?? "", owner: c?.owner ?? "", chatId: c?.chatId ?? "", verifyToken: c?.verifyToken ?? "", webhookUrl: `${base}/api/channels/whatsapp?token=${encodeURIComponent(signChannelToken(uid, "whatsapp_cloud"))}` };
    };
    if (action === "get") return NextResponse.json({ ok: true, ...(await info()) });
    if (action === "save") {
      await saveWa(uid, { phoneNumberId: String(body.phoneNumberId ?? ""), accessToken: body.accessToken ? String(body.accessToken) : undefined, appSecret: body.appSecret ? String(body.appSecret) : undefined, owner: String(body.owner ?? ""), chatId: String(body.chatId ?? "") });
      return NextResponse.json({ ok: true, ...(await info()) });
    }
    if (action === "test") { await sendWa(uid, "✅ Venus is connected to this WhatsApp. Send me a task any time."); return NextResponse.json({ ok: true }); }
    if (action === "remove") { await removeWa(uid); return NextResponse.json({ ok: true, ...(await info()) }); }
    throw new RequestError("Unknown action.", 400);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "WhatsApp request failed." }, { status: requestStatus(err) });
  }
}
