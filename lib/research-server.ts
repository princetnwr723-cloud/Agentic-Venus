// Server only. Proactive read-only research: starts the morning run, collects its answer, tells the owner, and starts a normal run
// when the owner says yes to a suggestion. The decisions live in research-core.ts (tested); the run itself is the ordinary agent worker
// started with readOnly = true, so it has only read tools and the gate blocks every write.
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { vaultDelete } from "@/lib/vault";
import { startRun, store } from "@/lib/agent/worker";
import { latchReason } from "@/lib/agent/latch-server";
import { loadChatModel } from "@/lib/team-server";
import { notifyOwner } from "@/lib/channels";
import { DEFAULT_RESEARCH, buildTask, cleanSettings, digestText, isDue, localParts, parseSuggestions, type ResearchSettings, type Suggestion } from "@/lib/research-core";
import type { ProviderId } from "@/lib/providers";

const db = () => getAdminDb();
const settingsRef = (uid: string) => db().collection("researchSettings").doc(uid);
const briefRef = (uid: string, day: string) => db().collection("users").doc(uid).collection("research").doc(day);
const say = (uid: string, chatId: string, text: string) =>
  db().collection("users").doc(uid).collection("chats").doc(chatId).update({ messages: FieldValue.arrayUnion({ role: "assistant", content: text, at: Date.now() }) }).catch(() => {});

export async function loadResearch(uid: string): Promise<ResearchSettings> {
  const d = (await settingsRef(uid).get()).data() as Partial<ResearchSettings> | undefined;
  return d ? cleanSettings({ ...d, sources: d.sources }, { ...DEFAULT_RESEARCH, ...d } as ResearchSettings) : { ...DEFAULT_RESEARCH };
}
export async function saveResearch(uid: string, raw: unknown): Promise<ResearchSettings> {
  const prev = await loadResearch(uid);
  const next = cleanSettings(raw, prev);
  await settingsRef(uid).set({ ...next, uid, updatedAt: Date.now() });
  return next;
}

/** Starts one read-only research run for this owner now. */
export async function launchResearch(uid: string, site: string, opts: { manual?: boolean } = {}): Promise<{ runId: string; day: string }> {
  const s = await loadResearch(uid);
  if (!s.chatId) throw Object.assign(new Error("Choose the chat the research should run in first."), { status: 400 });
  const l = await latchReason(uid);
  if (l) throw Object.assign(new Error(l.text), { status: 429 });
  const now = Date.now();
  const day = localParts(now, s.tz).day;
  const seed = `rs${now.toString(36)}`;
  const m = await loadChatModel(uid, s.chatId, seed);
  const runId = await startRun(uid, {
    chatId: s.chatId, task: buildTask(s, now), provider: m.provider as ProviderId, model: m.model, keyRef: m.keyRef, fallbacks: m.fallbacks,
    origin: site, maxRounds: 25, readOnly: true, source: "research",
  });
  await settingsRef(uid).set({ ...s, uid, lastDay: opts.manual ? s.lastDay : day, last: { runId, day, settled: false, temps: m.temps }, updatedAt: now });
  return { runId, day };
}

/** The owner said yes: an ordinary run (NOT read-only) with the suggestion's instruction. Every write inside it still goes through the gate and the approval cards. */
export async function actOnSuggestion(uid: string, site: string, text: string): Promise<string> {
  const s = await loadResearch(uid);
  if (!s.chatId) throw Object.assign(new Error("Choose a chat for the research first."), { status: 400 });
  const l = await latchReason(uid);
  if (l) throw Object.assign(new Error(l.text), { status: 429 });
  const m = await loadChatModel(uid, s.chatId, `ra${Date.now().toString(36)}`);
  const task = `The owner approved this suggestion from the morning research. Do exactly this and nothing more:\n${String(text).slice(0, 600)}\nAnything that sends, posts, pays or deletes will ask the owner first.`;
  const runId = await startRun(uid, { chatId: s.chatId, task, provider: m.provider as ProviderId, model: m.model, keyRef: m.keyRef, fallbacks: m.fallbacks, origin: site, maxRounds: 30, source: "research-act", ...(m.temps[0] ? { tempKey: m.temps[0] } : {}) });
  return runId;
}

export async function loadBrief(uid: string, day?: string): Promise<{ day: string; suggestions: Suggestion[]; runId?: string; at?: number } | null> {
  if (day) { const d = (await briefRef(uid, day).get()).data() as { suggestions?: Suggestion[]; runId?: string; at?: number } | undefined; return d ? { day, suggestions: d.suggestions ?? [], runId: d.runId, at: d.at } : null; }
  const s = await db().collection("users").doc(uid).collection("research").orderBy("at", "desc").limit(1).get();
  const d = s.docs[0];
  return d ? { day: d.id, ...(d.data() as { suggestions?: Suggestion[]; runId?: string; at?: number }), suggestions: (d.data() as { suggestions?: Suggestion[] }).suggestions ?? [] } : null;
}

/** Collects a finished run: saves the suggestions, tells the owner, frees the temporary keys. */
async function settle(uid: string, s: ResearchSettings): Promise<void> {
  const last = s.last;
  if (!last || last.settled) return;
  const r = await store().getRun(uid, last.runId).catch(() => null);
  if (r && !["done", "error", "stopped", "budget"].includes(r.status)) return; // still working
  const suggestions = r?.status === "done" ? parseSuggestions(String(r.result ?? "")) : [];
  if (r?.status === "done") {
    await briefRef(uid, last.day).set({ suggestions, runId: last.runId, at: Date.now(), raw: String(r.result ?? "").slice(0, 6000) });
    const text = digestText(suggestions, last.day);
    await say(uid, s.chatId, text);
    await notifyOwner(uid, s.chatId, text.slice(0, 1500)).catch(() => {});
  }
  for (const t of last.temps ?? []) await vaultDelete(uid, t).catch(() => {});
  await settingsRef(uid).set({ ...s, uid, last: { ...last, settled: true, temps: [] }, updatedAt: Date.now() });
}

/** Called from /api/agent/tick (every few minutes). */
export async function tickResearch(site: string, now = Date.now()): Promise<{ checked: number; started: number; settled: number }> {
  const out = { checked: 0, started: 0, settled: 0 };
  const snap = await db().collection("researchSettings").where("enabled", "==", true).limit(100).get();
  for (const d of snap.docs) {
    out.checked++;
    const uid = d.id;
    try {
      let s = await loadResearch(uid);
      if (s.last && !s.last.settled) { await settle(uid, s); out.settled++; s = await loadResearch(uid); }
      if (isDue(s, now) && (!s.last || s.last.settled)) { await launchResearch(uid, site); out.started++; }
    } catch (e) { console.error("research tick failed", uid, e); }
  }
  return out;
}
