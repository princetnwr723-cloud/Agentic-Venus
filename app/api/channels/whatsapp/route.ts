import { digits, runAfter, seen, verifyChannelToken } from "@/lib/channels";
import { handleInbound } from "@/lib/channel-agent";
import { parseWebhook, verifySignature } from "@/lib/whatsapp-cloud-core";
import { sendWa, waSecrets, loadWa } from "@/lib/whatsapp-cloud-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const ok = () => new Response("ok", { status: 200 });
const no = (s = 403) => new Response("forbidden", { status: s });

/** Meta's one-time check when the webhook is saved: it sends our verify token and expects its challenge back. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const uid = verifyChannelToken(u.searchParams.get("token") || "", "whatsapp_cloud");
  if (!uid) return no();
  const cfg = await loadWa(uid);
  if (u.searchParams.get("hub.mode") === "subscribe" && cfg && u.searchParams.get("hub.verify_token") === cfg.verifyToken) {
    return new Response(u.searchParams.get("hub.challenge") || "", { status: 200 });
  }
  return no();
}

export async function POST(req: Request) {
  const uid = verifyChannelToken(new URL(req.url).searchParams.get("token") || "", "whatsapp_cloud");
  if (!uid) return no();
  const raw = await req.text();
  const cfg = await waSecrets(uid);
  // nothing is read before Meta's signature is proven with the app secret
  if (!cfg || !verifySignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) return no();
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return ok(); }
  for (const m of parseWebhook(body)) {
    // allowlist: only the owner's own number is answered, everyone else is ignored silently
    if (digits(m.from) !== digits(cfg.owner)) continue;
    if (await seen(uid, `wa_${m.id}`)) continue; // Meta retries
    runAfter(handleInbound({ uid, chatId: cfg.chatId, channel: "whatsapp", from: m.from, text: m.text, reply: (t) => sendWa(uid, t) }));
  }
  return ok();
}
