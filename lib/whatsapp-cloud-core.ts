// WhatsApp Cloud API (Meta, direct, no Twilio in between). PURE (tested with node --test): signature check, parsing the webhook,
// building the messages. The network part is whatsapp-cloud-server.ts.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Meta signs every webhook body with the app secret: header "X-Hub-Signature-256: sha256=<hex>". Constant-time compare. */
export function verifySignature(rawBody: string, header: string | null | undefined, appSecret: string): boolean {
  if (!appSecret || !header) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const want = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const got = Buffer.from(m[1], "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export type Inbound = { id: string; from: string; text: string; kind: "text" | "button" };

/** What the owner sent. A tapped button comes back as the words the agent already understands ("yes" / "no"). Statuses, media and everything else are ignored. */
export function parseWebhook(body: unknown): Inbound[] {
  const out: Inbound[] = [];
  const b = body as { entry?: Array<{ changes?: Array<{ value?: { messages?: Array<Record<string, any>> } }> }> } | null;
  for (const e of b?.entry ?? []) for (const c of e.changes ?? []) for (const m of c.value?.messages ?? []) {
    const id = String(m?.id ?? ""), from = String(m?.from ?? "").replace(/\D/g, "");
    if (!id || !from) continue;
    if (m.type === "text" && typeof m.text?.body === "string") out.push({ id, from, text: m.text.body.slice(0, 4000), kind: "text" });
    else if (m.type === "interactive") {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      const t = buttonText(String(r?.id ?? ""));
      if (t) out.push({ id, from, text: t, kind: "button" });
    }
  }
  return out;
}

export const BUTTON_IDS = { yes: "venus:yes", no: "venus:no", stop: "venus:stop" } as const;
const buttonText = (id: string): string => (id === BUTTON_IDS.yes ? "yes" : id === BUTTON_IDS.no ? "no" : id === BUTTON_IDS.stop ? "stop" : "");

/** WhatsApp allows 4096 characters per message; split at line breaks and keep a safe margin. */
export function splitMessage(text: string, max = 3800): string[] {
  const out: string[] = [];
  let t = String(text ?? "").trim();
  while (t.length > max) {
    let cut = t.lastIndexOf("\n", max);
    if (cut < max * 0.5) cut = max;
    out.push(t.slice(0, cut).trim());
    t = t.slice(cut).trim();
  }
  if (t) out.push(t);
  return out.length ? out : [""];
}

export const textPayload = (to: string, body: string) => ({ messaging_product: "whatsapp", to: to.replace(/\D/g, ""), type: "text", text: { body: body.slice(0, 4096), preview_url: false } });

/** An approval card as tap buttons: at most 3 buttons, titles up to 20 characters, body up to 1024. */
export function buttonPayload(to: string, body: string, buttons: Array<{ id: string; title: string }>) {
  return {
    messaging_product: "whatsapp", to: to.replace(/\D/g, ""), type: "interactive",
    interactive: { type: "button", body: { text: body.slice(0, 1024) }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) } },
  };
}
/** The text of an approval question is recognised so it can be sent with Yes / No buttons: the agent's own wording already ends with a yes/no ask. */
export const looksLikeApproval = (t: string): boolean => /\b(approve|approval|reply (yes|y)|yes\s*\/\s*no|y\s*\/\s*n|confirm)\b/i.test(String(t ?? "").slice(0, 1500));

export const graphUrl = (phoneNumberId: string, version = "v21.0") => `https://graph.facebook.com/${version}/${phoneNumberId.replace(/\D/g, "")}/messages`;
export const validPhoneNumberId = (v: unknown): boolean => /^\d{8,20}$/.test(String(v ?? "").trim());
