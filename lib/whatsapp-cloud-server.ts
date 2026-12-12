// Server only. WhatsApp Cloud API (Meta) as a channel: the owner talks to the agent on WhatsApp, approvals arrive as Yes / No buttons.
// The access token and the app secret are kept in the vault; this document only holds references and the allowed number.
import { randomBytes } from "node:crypto";
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue, vaultDelete, vaultPut } from "@/lib/vault";
import { BUTTON_IDS, buttonPayload, graphUrl, looksLikeApproval, splitMessage, textPayload, validPhoneNumberId } from "@/lib/whatsapp-cloud-core";

const ref = (uid: string) => getAdminDb().collection("users").doc(uid).collection("channelsCloud").doc("whatsapp");

export type WaConfig = { phoneNumberId: string; owner: string; chatId: string; tokenRef: string; secretRef: string; verifyToken: string; createdAt: number };

export async function loadWa(uid: string): Promise<WaConfig | null> {
  const d = (await ref(uid).get()).data() as WaConfig | undefined;
  return d?.phoneNumberId && d.tokenRef ? d : null;
}

/** What the owner typed in the settings. Secrets go to the vault at once; nothing secret is ever returned. */
export async function saveWa(uid: string, i: { phoneNumberId: string; accessToken?: string; appSecret?: string; owner: string; chatId: string }): Promise<{ verifyToken: string }> {
  const prev = await loadWa(uid);
  if (!validPhoneNumberId(i.phoneNumberId)) throw Object.assign(new Error("The Phone number ID is the long number from Meta's WhatsApp > API setup page (digits only)."), { status: 400 });
  const owner = String(i.owner ?? "").replace(/\D/g, "");
  if (owner.length < 8 || owner.length > 15) throw Object.assign(new Error("Enter your own WhatsApp number with country code, digits only. Only this number is answered."), { status: 400 });
  if (!/^[A-Za-z0-9_-]{4,160}$/.test(String(i.chatId ?? ""))) throw Object.assign(new Error("Choose the chat this WhatsApp should talk to."), { status: 400 });
  const tokenRef = i.accessToken ? await vaultPut(uid, "wa_cloud_token", i.accessToken.trim()) : prev?.tokenRef;
  const secretRef = i.appSecret ? await vaultPut(uid, "wa_cloud_secret", i.appSecret.trim()) : prev?.secretRef;
  if (!tokenRef || !secretRef) throw Object.assign(new Error("The access token and the app secret are both needed (the app secret is what proves a message really comes from Meta)."), { status: 400 });
  const verifyToken = prev?.verifyToken ?? randomBytes(18).toString("base64url");
  await ref(uid).set({ phoneNumberId: i.phoneNumberId.trim(), owner, chatId: i.chatId, tokenRef, secretRef, verifyToken, createdAt: prev?.createdAt ?? Date.now() } satisfies WaConfig);
  return { verifyToken };
}

export async function removeWa(uid: string): Promise<void> {
  await vaultDelete(uid, "wa_cloud_token").catch(() => {});
  await vaultDelete(uid, "wa_cloud_secret").catch(() => {});
  await ref(uid).delete().catch(() => {});
}

export async function waSecrets(uid: string): Promise<(WaConfig & { token: string; appSecret: string }) | null> {
  const c = await loadWa(uid);
  if (!c) return null;
  try { return { ...c, token: await resolveValue(uid, c.tokenRef), appSecret: await resolveValue(uid, c.secretRef) }; } catch { return null; }
}

async function post(c: { phoneNumberId: string; token: string }, payload: unknown): Promise<void> {
  const r = await fetch(graphUrl(c.phoneNumberId), { method: "POST", headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`WhatsApp refused the message (HTTP ${r.status}${j?.error?.message ? `: ${String(j.error.message).slice(0, 160)}` : ""}). Outside 24 hours after your last message, Meta only allows approved template messages.`);
  }
}

/** Send to the owner. A question that asks for approval goes out with Yes / No buttons. Long texts are split. */
export async function sendWa(uid: string, text: string): Promise<void> {
  const c = await waSecrets(uid);
  if (!c) throw new Error("WhatsApp Cloud is not set up.");
  const parts = splitMessage(text);
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    if (last && looksLikeApproval(parts[i]) && parts[i].length <= 1000) {
      await post(c, buttonPayload(c.owner, parts[i], [{ id: BUTTON_IDS.yes, title: "Yes, go ahead" }, { id: BUTTON_IDS.no, title: "No" }, { id: BUTTON_IDS.stop, title: "Stop" }]));
    } else await post(c, textPayload(c.owner, parts[i]));
  }
}

/** For notifyOwner: only the chat this WhatsApp is attached to is notified here. */
export async function notifyWa(uid: string, chatId: string, text: string): Promise<void> {
  const c = await loadWa(uid);
  if (c && c.chatId === chatId) await sendWa(uid, text);
}
