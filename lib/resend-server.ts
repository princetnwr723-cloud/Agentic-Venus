// Server-only. Coworker email through Resend (docs/RESEND_SETUP.md).
//   - each coworker has a stable address on the agents subdomain
//   - inbound: signed webhook -> fetch the mail -> route to the coworker ->
//     always-on run (token usage counts in the weekly pool like any run)
//   - outbound: only through email.send, which the owner approves first
//   - free-tier usage (100/day, 3,000/month, sent + received) is counted;
//     sends beyond the daily cap queue and flush after midnight UTC
// Before setup (no env vars) everything answers "not set up yet" calmly.
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import {
  DEFAULT_EMAIL_DOMAIN, MAX_ATTACHMENT_BYTES, MAX_BODY_CHARS, coworkerAddress, dayKey, inboundDecision,
  inboundTask, isCoworkerAddress, monthKey, normalizeAddress, replyHeaders, replySubject, usageState, type Usage,
} from "@/lib/coworker-email-core";
import { friendlyErrorText } from "@/lib/friendly-error";
import { hasRunAccess } from "@/lib/paid-access-server";
import { TRIAL_ONLY_MESSAGE } from "@/lib/trial-only-core";
export { verifyResendSignature } from "@/lib/resend-signature";

export type ResendConfig = { apiKey: string; webhookSecret: string; domain: string };
export function resendConfig(): ResendConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET?.trim() ?? "";
  const domain = (process.env.RESEND_DOMAIN?.trim() || DEFAULT_EMAIL_DOMAIN).toLowerCase();
  return apiKey && webhookSecret ? { apiKey, webhookSecret, domain } : null;
}
export const emailDomain = () => (process.env.RESEND_DOMAIN?.trim() || DEFAULT_EMAIL_DOMAIN).toLowerCase();
export const NOT_SET_UP = "Email is not set up yet. The owner adds Resend once (docs/RESEND_SETUP.md) and every coworker gets an address automatically.";

const db = () => getAdminDb();
const routeRef = (address: string) => db().collection("emailRoutes").doc(normalizeAddress(address));
const usageRef = () => db().collection("ops").doc("resendUsage");
const mailCol = (uid: string) => db().collection("users").doc(uid).collection("coworkerMail");


async function resendFetch(path: string, init?: RequestInit): Promise<any> {
  const cfg = resendConfig();
  if (!cfg) throw new Error(NOT_SET_UP);
  const res = await fetch(`https://api.resend.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(friendlyErrorText(j?.message ?? "", "The email service could not do that just now. Please try again in a moment."));
  return j;
}

/** Create (or return) this coworker's stable address + routing entry. */
export async function ensureCoworkerAddress(uid: string, chatId: string): Promise<{ address: string; configured: boolean }> {
  const chatRef = db().collection("users").doc(uid).collection("chats").doc(chatId);
  const chat = (await chatRef.get()).data() as { agentName?: string; emailAddress?: string; kind?: string } | undefined;
  const configured = Boolean(resendConfig());
  if (chat?.emailAddress) {
    await routeRef(chat.emailAddress).set({ uid, chatId, address: chat.emailAddress, updatedAt: Date.now() }, { merge: true }).catch(() => {});
    return { address: chat.emailAddress, configured };
  }
  const address = coworkerAddress(chat?.agentName ?? "coworker", uid, chatId, emailDomain());
  await chatRef.set({ emailAddress: address }, { merge: true }).catch(() => {});
  await routeRef(address).set({ uid, chatId, address, createdAt: Date.now(), updatedAt: Date.now() }, { merge: true });
  return { address, configured };
}

export async function readUsage(): Promise<Usage> {
  const d = (await usageRef().get().catch(() => null))?.data() as Partial<Usage> | undefined;
  return { day: d?.day ?? "", dayCount: Number(d?.dayCount ?? 0), month: d?.month ?? "", monthCount: Number(d?.monthCount ?? 0) };
}

async function countUsage(n = 1): Promise<Usage> {
  const now = Date.now();
  const ref = usageRef();
  return db().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as Partial<Usage> | undefined;
    const next: Usage = {
      day: dayKey(now), dayCount: (d?.day === dayKey(now) ? Number(d.dayCount ?? 0) : 0) + n,
      month: monthKey(now), monthCount: (d?.month === monthKey(now) ? Number(d.monthCount ?? 0) : 0) + n,
    };
    tx.set(ref, next);
    return next;
  });
}

export type SendResult = { sent: boolean; queued: boolean; text: string };

/** Send from the coworker's address. Beyond the free daily cap it queues. */
export async function sendCoworkerEmail(input: {
  uid: string; chatId: string; fromName: string; to: string; subject: string; body: string;
  inReplyTo?: string; references?: string;
}): Promise<SendResult> {
  // Trial-only: coworker email sending needs a plan/trial (the address and past mail stay readable).
  if (!(await hasRunAccess(input.uid))) return { sent: false, queued: false, text: TRIAL_ONLY_MESSAGE };
  const cfg = resendConfig();
  if (!cfg) return { sent: false, queued: false, text: NOT_SET_UP };
  const { address } = await ensureCoworkerAddress(input.uid, input.chatId);
  const usage = usageState(await readUsage(), Date.now());
  const payload = {
    from: `${input.fromName.replace(/[<>"]/g, "").slice(0, 60) || "AgenticVenus coworker"} <${address}>`,
    to: [normalizeAddress(input.to)],
    subject: String(input.subject ?? "").slice(0, 200) || "Hello",
    text: String(input.body ?? "").slice(0, MAX_BODY_CHARS),
    headers: replyHeaders({ messageId: input.inReplyTo, references: input.references }),
  };
  if (usage.dailyFull || usage.monthlyFull) {
    await db().collection("emailQueue").add({ ...payload, uid: input.uid, chatId: input.chatId, queuedAt: Date.now(), status: "queued" });
    return { sent: false, queued: true, text: usage.text + " This reply is queued and sends by itself." };
  }
  await resendFetch("/emails", { method: "POST", body: JSON.stringify(payload), headers: { "Idempotency-Key": `${input.chatId}-${Date.now()}` } });
  await countUsage(1).catch(() => {});
  return { sent: true, queued: false, text: `Email sent from ${address} to ${payload.to[0]}.` };
}

/** Flush queued sends when the daily cap has reset (called from the agent tick). */
export async function flushEmailQueue(): Promise<{ sent: number }> {
  if (!resendConfig()) return { sent: 0 };
  const usage = usageState(await readUsage(), Date.now());
  if (usage.dailyFull || usage.monthlyFull) return { sent: 0 };
  const snap = await db().collection("emailQueue").where("status", "==", "queued").limit(20).get().catch(() => null);
  let sent = 0;
  for (const doc of snap?.docs ?? []) {
    const q = doc.data() as any;
    if (q.uid && !(await hasRunAccess(String(q.uid)))) continue; // trial-only: stays queued until a plan/trial starts
    try {
      await resendFetch("/emails", { method: "POST", body: JSON.stringify({ from: q.from, to: q.to, subject: q.subject, text: q.text, headers: q.headers ?? {} }) });
      await doc.ref.set({ status: "sent", sentAt: Date.now() }, { merge: true });
      await countUsage(1).catch(() => {});
      sent++;
      if (usageState(await readUsage(), Date.now()).dailyFull) break;
    } catch { /* stays queued for the next tick */ }
  }
  return { sent };
}

type ReceivedMail = {
  id: string; from: string; to: string[]; subject: string; text: string; html: string;
  messageId: string; references: string; auth: { spf?: string; dkim?: string; dmarc?: string } | null;
  attachments: Array<{ id: string; filename: string; size: number; contentType: string }>;
};

async function fetchReceived(emailId: string): Promise<ReceivedMail> {
  const j = await resendFetch(`/emails/receiving/${encodeURIComponent(emailId)}`);
  const headers = (j?.headers ?? {}) as Record<string, string>;
  return {
    id: String(j?.id ?? emailId),
    from: normalizeAddress(String(j?.from ?? "")),
    to: (Array.isArray(j?.to) ? j.to : [j?.to]).map((t: unknown) => normalizeAddress(String(t ?? ""))).filter(Boolean),
    subject: String(j?.subject ?? "").slice(0, 300),
    text: String(j?.text ?? "").slice(0, MAX_BODY_CHARS),
    html: String(j?.html ?? "").slice(0, MAX_BODY_CHARS),
    messageId: String(j?.message_id ?? headers["message-id"] ?? ""),
    references: String(headers["references"] ?? ""),
    auth: j?.authentication ?? null,
    attachments: (Array.isArray(j?.attachments) ? j.attachments : []).map((a: any) => ({
      id: String(a?.id ?? ""), filename: String(a?.filename ?? "attachment").slice(0, 120),
      size: Number(a?.size ?? 0), contentType: String(a?.content_type ?? "application/octet-stream"),
    })),
  };
}

const stripHtml = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Store mail attachments in the chat's private attachment storage (capped, best effort). */
async function storeAttachments(uid: string, chatId: string, mail: ReceivedMail): Promise<string[]> {
  const names: string[] = [];
  for (const a of mail.attachments.slice(0, 5)) {
    if (!a.id || a.size > MAX_ATTACHMENT_BYTES) continue;
    try {
      const meta = await resendFetch(`/emails/receiving/${encodeURIComponent(mail.id)}/attachments/${encodeURIComponent(a.id)}`);
      const url = String(meta?.download_url ?? "");
      if (!url) continue;
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_ATTACHMENT_BYTES) continue;
      const { signAttachment, markReady } = await import("@/lib/attachments-server");
      const signed = await signAttachment(uid, chatId, { name: a.filename, size: buf.byteLength, mime: a.contentType });
      const put = await fetch(signed.uploadUrl, { method: "PUT", body: new Uint8Array(buf), headers: { "Content-Type": a.contentType } });
      if (put.ok) { await markReady(uid, chatId, signed.id); names.push(a.filename); }
    } catch { /* an attachment that cannot be stored never blocks the mail */ }
  }
  return names;
}

/**
 * One inbound mail, end to end. Idempotent by Resend email id.
 * Returns a short internal status (never shown raw to the owner).
 */
export async function processInbound(emailId: string, origin: string): Promise<string> {
  const cfg = resendConfig();
  if (!cfg) return "not-configured";
  const mail = await fetchReceived(emailId);
  const to = mail.to.find((t) => isCoworkerAddress(t, cfg.domain)) ?? mail.to[0] ?? "";
  const route = (await routeRef(to).get().catch(() => null))?.data() as { uid?: string; chatId?: string } | undefined;
  if (!route?.uid || !route.chatId) return "no-route";
  const { uid, chatId } = route;

  const mailRef = mailCol(uid).doc(mail.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || emailId);
  if ((await mailRef.get().catch(() => null))?.exists) return "duplicate";

  const ownerEmail = await getAdminAuth().getUser(uid).then((u) => u.email ?? null).catch(() => null);
  const today = dayKey(Date.now());
  const [fromSnap, toSnap] = await Promise.all([
    mailCol(uid).where("from", "==", mail.from).where("day", "==", today).limit(25).get().catch(() => null),
    mailCol(uid).where("to", "==", to).where("day", "==", today).limit(60).get().catch(() => null),
  ]);
  const body = mail.text || stripHtml(mail.html);
  const decision = inboundDecision({
    from: mail.from, ownerEmail, auth: mail.auth, bodyChars: body.length,
    attachmentBytes: mail.attachments.reduce((n, a) => n + a.size, 0), attachmentCount: mail.attachments.length,
    fromSenderToday: fromSnap?.size ?? 0, toAddressToday: toSnap?.size ?? 0,
  });
  await countUsage(1).catch(() => {}); // received mail counts on the free tier too
  await mailRef.set({
    id: mail.id, chatId, from: mail.from, to, subject: mail.subject, body: body.slice(0, MAX_BODY_CHARS),
    messageId: mail.messageId, references: mail.references, ownerInstruction: decision.ownerInstruction,
    accepted: decision.accept, reason: decision.reason, day: today, at: Date.now(),
    attachments: mail.attachments.map((a) => ({ filename: a.filename, size: a.size })),
  });
  if (!decision.accept) return `dropped:${decision.reason}`;

  const stored = await storeAttachments(uid, chatId, mail).catch(() => [] as string[]);
  const { postToChat } = await import("@/lib/chat-post");
  const note = decision.ownerInstruction
    ? `📧 You forwarded an email: “${mail.subject || "No subject"}”. I am working on it now.`
    : `📧 New email from ${mail.from}: “${mail.subject || "No subject"}”${stored.length ? ` (attachment${stored.length > 1 ? "s" : ""}: ${stored.join(", ")})` : ""}. I am reading it now — any reply needs your approval first.`;
  await postToChat(uid, chatId, [{ role: "assistant", content: note }]).catch(() => {});
  const { notifyOwner } = await import("@/lib/channels");
  await notifyOwner(uid, chatId, note).catch(() => ({ sent: [], failed: [] }));

  // Always-on run: same worker, same weekly token pool, fallbacks included.
  try {
    const { loadChatModel } = await import("@/lib/team-server");
    const { startRun } = await import("@/lib/agent/worker");
    const m = await loadChatModel(uid, chatId, `em${Date.now().toString(36)}`);
    await startRun(uid, {
      chatId, task: inboundTask({ from: mail.from, subject: mail.subject, body, ownerInstruction: decision.ownerInstruction, address: to }),
      provider: m.provider, model: m.model, keyRef: m.keyRef, fallbacks: m.fallbacks,
      origin, maxRounds: 40, source: "email", clientRequestId: `email-${mail.id}`,
    });
    return "started";
  } catch (e) {
    // No model/key yet or the weekly pool is full: the mail is saved and the
    // owner is told calmly; nothing is lost and no raw error is shown.
    await postToChat(uid, chatId, [{ role: "assistant", content: friendlyErrorText(e, "The email is saved here. I could not start work on it just now — open this chat and ask me to handle it.") }]).catch(() => {});
    return "saved-not-started";
  }
}

export { replySubject };
export const usageText = async () => usageState(await readUsage(), Date.now());
export { FieldValue };
