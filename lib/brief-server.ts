// Server-only. Morning brief + self-wake, the I/O side. The decisions live in brief-core.ts (tested); this file reads the owner's
// mail / calendar / GitHub / routines (through the watchers), asks the model to write the brief, and delivers it to the chat and
// to every connected channel (WhatsApp, Telegram, SMS, Slack, email).
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { callProvider } from "@/lib/ai-providers-server";
import { loadAgent } from "@/lib/voice-calls";
import { brainContext } from "@/lib/learning";
import { notifyOwner } from "@/lib/channels";
import { audit } from "@/lib/audit";
import { withNext } from "@/lib/suggest";
import { collectSignals, listProposals } from "@/lib/watchers-server";
import { DEFAULT_SETTINGS } from "@/lib/watchers-core";
import {
  buildBrief, briefDue, briefPrompt, checkWakeAllowed, cleanBrief, clampWakeMinutes, isEmptyBrief, looksGrounded, nextBriefAt,
  parseBriefReply, parseWakeName, renderBrief, tzOffsetMin, wakeInstructions, wakeName,
  type BriefSettings,
} from "@/lib/brief-core";

const db = () => getAdminDb();
const userDoc = (uid: string) => db().collection("users").doc(uid);
const settingsRef = (uid: string) => userDoc(uid).collection("brief").doc("settings");
const index = () => db().collection("briefUsers");
const HOUR = 3600_000;

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
const clean = <T extends object>(o: T): T => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- settings
export type StoredBrief = BriefSettings & { lastDay?: string; lastAt?: number; lastResult?: string };

export async function getBriefSettings(uid: string): Promise<StoredBrief> {
  const d = (await settingsRef(uid).get()).data() as (Record<string, unknown> & { lastDay?: string; lastAt?: number; lastResult?: string }) | undefined;
  return { ...cleanBrief(d ?? {}), ...(d?.lastDay ? { lastDay: d.lastDay } : {}), ...(d?.lastAt ? { lastAt: d.lastAt } : {}), ...(d?.lastResult ? { lastResult: d.lastResult } : {}) };
}

/** Merges the given fields into the saved settings (only known fields survive cleanBrief). */
export async function saveBriefSettings(uid: string, patch: Record<string, unknown>): Promise<BriefSettings> {
  const cur = await getBriefSettings(uid);
  const { lastDay: _a, lastAt: _b, lastResult: _c, ...base } = cur;
  const next = cleanBrief({ ...base, ...patch });
  await settingsRef(uid).set(clean(next), { merge: true });
  await index().doc(uid).set({ enabled: next.enabled, updatedAt: Date.now() }, { merge: true });
  return next;
}

// ---------------------------------------------------------------- one brief
export type BriefResult = { sent: boolean; why: string; text?: string; mode?: "ai" | "plain" };

/** One transaction decides who sends: two overlapping ticks can never both send the same day's brief. */
async function claimDay(uid: string, day: string): Promise<{ ok: boolean; prev?: string }> {
  return db().runTransaction(async (tx) => {
    const s = (await tx.get(settingsRef(uid))).data() as { lastDay?: string } | undefined;
    if (s?.lastDay === day) return { ok: false };
    tx.set(settingsRef(uid), { lastDay: day, lastAt: Date.now() }, { merge: true });
    return { ok: true, prev: s?.lastDay };
  });
}

export async function runBriefForUser(uid: string, now = Date.now(), o: { force?: boolean; chatId?: string } = {}): Promise<BriefResult> {
  const s = await getBriefSettings(uid);
  const due = briefDue({ ...s, enabled: s.enabled || Boolean(o.force) }, now, s.lastDay);
  if (!o.force && !due.due) return { sent: false, why: due.why };

  let claimed: { ok: boolean; prev?: string } | null = null;
  if (!o.force) {
    claimed = await claimDay(uid, due.day);
    if (!claimed.ok) return { sent: false, why: "already sent today" };
  }
  const undo = async () => { if (claimed?.ok) await settingsRef(uid).set({ lastDay: claimed.prev ?? FieldValue.delete() }, { merge: true }).catch(() => {}); };

  try {
    const watch = { ...DEFAULT_SETTINGS, enabled: true, sources: s.sources, leadHours: 36, tzOffsetMin: tzOffsetMin(now, s.tz) };
    const { signals, chatId: found } = await collectSignals(uid, watch, now);
    const chatId = o.chatId || found;
    if (!chatId) { await undo(); return { sent: false, why: "no chat yet" }; }

    const pending = (await listProposals(uid, 60).catch(() => [])).filter((p) => p.status === "pending").length;
    const data = buildBrief(signals, now, s, pending);
    if (isEmptyBrief(data) && !o.force) {
      await settingsRef(uid).set({ lastResult: "nothing to report", lastAt: now }, { merge: true });
      return { sent: false, why: "nothing to report" };
    }

    const plain = renderBrief(data, now, s);
    let text = plain, next: string[] = [], mode: "ai" | "plain" = "plain";
    try {
      const agent = await loadAgent(uid, chatId);
      const ctx = await brainContext(uid, chatId, "daily priorities, work, clients, deadlines").catch(() => ({ role: "", mem: "" }));
      const raw = await withTimeout(callProvider({
        provider: agent.provider, apiKey: agent.apiKey, model: agent.model, maxTokens: 700,
        messages: [{ role: "user", content: briefPrompt(data, { name: agent.name, role: ctx.role, profile: ctx.mem, now, tz: s.tz, lang: s.lang }) }],
      }), 30_000);
      const r = parseBriefReply(raw);
      if (r && looksGrounded(r.message, plain)) { text = r.message.startsWith("☀") ? r.message : `☀️ ${r.message}`; next = r.next; mode = "ai"; }
    } catch { /* the plain brief is already good */ }

    if (o.force && signals.length === 0) text += "\n\nTip: connect Gmail, Google Calendar or GitHub (Connectors) and this brief fills with your real day.";
    const chat = userDoc(uid).collection("chats").doc(chatId);
    await chat.update({ messages: FieldValue.arrayUnion({ role: "assistant", content: withNext(text, next), at: Date.now() }) }).catch(() => {});
    await notifyOwner(uid, chatId, text).catch(() => {});
    await userDoc(uid).collection("briefs").doc(due.day).set(clean({ text, at: now, mode, items: data.today.length + data.reply.length + data.code.length + data.broken.length + data.actions.length })).catch(() => {});
    await settingsRef(uid).set({ lastResult: `sent (${mode})`, lastAt: now }, { merge: true }).catch(() => {});
    await audit(uid, { kind: "morning_brief", chatId, text: `${mode} brief sent` }).catch(() => {});
    return { sent: true, why: "sent", text, mode };
  } catch (e) {
    await undo();
    return { sent: false, why: e instanceof Error ? e.message.slice(0, 120) : "failed" };
  }
}

/** Called by the scheduler every few minutes: sends the brief to everyone whose hour has come. */
export async function tickBriefs(now = Date.now(), maxUsers = 25, budgetMs = 45_000): Promise<{ checked: number; sent: number }> {
  const t0 = Date.now();
  const q = await index().where("enabled", "==", true).limit(150).get().catch(() => null);
  let checked = 0, sent = 0;
  for (const d of q?.docs ?? []) {
    if (checked >= maxUsers || Date.now() - t0 > budgetMs) break;
    checked++;
    try { if ((await runBriefForUser(d.id, now)).sent) sent++; } catch { /* one owner never blocks the others */ }
  }
  return { checked, sent };
}

export async function briefStatus(uid: string, now = Date.now()): Promise<string> {
  const s = await getBriefSettings(uid);
  const hh = `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`;
  const next = s.enabled ? new Date(nextBriefAt(s, now)).toISOString() : "-";
  return `Morning brief: ${s.enabled ? "ON" : "OFF"} · ${hh} (${s.tz})${s.weekdaysOnly ? " · weekdays only" : ""} · sources ${s.sources.join(", ")} · language ${s.lang} · self-wake ${s.selfWake ? "on" : "off"}\nLast: ${s.lastResult ?? "never sent"}${s.lastDay ? ` (day ${s.lastDay})` : ""}\nNext: ${next}`;
}

// ---------------------------------------------------------------- self-wake (built on routines: durable, visible, stoppable)
type RoutineLite = { id: string; name: string; enabled?: boolean; pausedReason?: string; createdAt?: number; nextRunAt?: number };

export async function listWakes(uid: string, chatId: string): Promise<RoutineLite[]> {
  const { listRoutinesServer } = await import("@/lib/routines-server");
  return (await listRoutinesServer(uid, chatId)).filter((r) => parseWakeName(r.name)) as RoutineLite[];
}

export async function createWake(
  uid: string, chatId: string, a: { topic: string; check: string; inMinutes: unknown; depth?: unknown }
): Promise<{ id: string; minutes: number; depth: number; at: number }> {
  const s = await getBriefSettings(uid);
  const topic = String(a.topic ?? "").trim().slice(0, 100);
  const check = String(a.check ?? "").trim().slice(0, 1200);
  if (topic.length < 3 || check.length < 8) throw new Error("Give a short topic and exact instructions of what to check.");
  const { createRoutineServer, deleteRoutineServer } = await import("@/lib/routines-server");
  const now = Date.now();
  const all = await listWakes(uid, chatId);

  // a finished wake is removed after 6 hours; a recent one with the same topic means this is a CONTINUATION (depth never resets)
  const same = all.filter((r) => parseWakeName(r.name)?.topic.toLowerCase() === topic.slice(0, 60).toLowerCase() && now - (r.createdAt ?? 0) < 6 * HOUR);
  const known = same.length ? Math.max(...same.map((r) => (parseWakeName(r.name)?.depth ?? 0) + 1)) : 0;
  const depth = Math.max(Math.max(0, Math.round(Number(a.depth)) || 0), known);
  for (const r of all) if (r.enabled === false && r.pausedReason === "completed" && now - (r.createdAt ?? 0) > 6 * HOUR) await deleteRoutineServer(uid, r.id).catch(() => {});

  const refused = checkWakeAllowed(all.filter((r) => r.enabled !== false), depth, s.selfWake);
  if (refused) throw new Error(refused);
  const minutes = clampWakeMinutes(a.inMinutes, depth);
  const { routine } = await createRoutineServer(uid, chatId, {
    name: wakeName(topic, depth), instructions: wakeInstructions(topic, check, depth),
    schedule: `in ${minutes} minutes`, timezone: s.tz, notify: "smart", mode: "agent", allowWrites: false, maxRuns: 1,
  });
  return { id: routine.id, minutes, depth, at: now + minutes * 60_000 };
}

export async function cancelWake(uid: string, chatId: string, id: string): Promise<boolean> {
  const mine = (await listWakes(uid, chatId)).find((r) => r.id === id);
  if (!mine) return false;
  const { deleteRoutineServer } = await import("@/lib/routines-server");
  await deleteRoutineServer(uid, id);
  return true;
}