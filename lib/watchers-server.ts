// Proactive engine, server side: scans mail / calendar / GitHub / routines, saves proposals, tells the owner, and starts a mission
// when (and only when) the owner approves. The decisions live in watchers-core.ts (tested); this file only does the I/O.
import { FieldPath } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { loadAgent } from "@/lib/voice-calls";
import { callTool } from "@/lib/tools/registry";
import { makeCtx } from "@/lib/tools/connectors";
import { notifyOwner } from "@/lib/channels";
import { audit } from "@/lib/audit";
import { hasRunAccess } from "@/lib/paid-access-server";
import {
  cleanSettings, DEFAULT_SETTINGS, parseCalendarEvents, parseGithubRows, parseGmailRows, proposalMessage, selectToSend, signalsToProposals,
  type Proposal, type Settings, type Signal,
} from "@/lib/watchers-core";

const db = () => getAdminDb();
const userDoc = (uid: string) => db().collection("users").doc(uid);
const settingsRef = (uid: string) => userDoc(uid).collection("watchers").doc("settings");
const proposals = (uid: string) => userDoc(uid).collection("proposals");
const index = () => db().collection("watcherUsers");
const MIN = 60_000, DAY = 24 * 3600_000;
const RUN_EVERY_MS = 20 * MIN;

const clean = <T extends object>(o: T): T => JSON.parse(JSON.stringify(o));

export async function getSettings(uid: string): Promise<Settings & { lastRunAt?: number }> {
  const d = (await settingsRef(uid).get()).data() as (Record<string, unknown> & { lastRunAt?: number }) | undefined;
  return { ...cleanSettings(d ?? DEFAULT_SETTINGS), ...(d?.lastRunAt ? { lastRunAt: d.lastRunAt } : {}) };
}
export async function saveSettings(uid: string, raw: unknown): Promise<Settings> {
  const s = cleanSettings({ ...(await getSettings(uid)), ...(raw && typeof raw === "object" ? raw : {}) });
  await settingsRef(uid).set(clean(s), { merge: true });
  await index().doc(uid).set({ enabled: s.enabled, updatedAt: Date.now() }, { merge: true });
  return s;
}

/** The owner's proposals, newest first. Pending ones are always included: a card must not be buried under newer answered ones. */
export async function listProposals(uid: string, limit = 30): Promise<Proposal[]> {
  const cap = Math.min(100, Math.max(1, limit));
  const [recent, pending] = await Promise.all([
    proposals(uid).orderBy("createdAt", "desc").limit(cap).get(),
    proposals(uid).where("status", "==", "pending").limit(100).get().catch(() => null),
  ]);
  const byId = new Map<string, Proposal>();
  for (const d of pending?.docs ?? []) byId.set(d.id, d.data() as Proposal);
  for (const d of recent.docs) if (!byId.has(d.id) && byId.size < cap + (pending?.size ?? 0)) byId.set(d.id, d.data() as Proposal);
  return [...byId.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

// ---------------------------------------------------------------- collecting signals (every source is optional and failure-tolerant)
type Agent = Awaited<ReturnType<typeof loadAgent>>;
export async function collectSignals(uid: string, s: Settings, now: number, from?: { chatId: string; connectors: Record<string, string> }): Promise<{ signals: Signal[]; chatId: string | null }> {
  let agent: Pick<Agent, "chatId" | "connectors">;
  try { agent = from ?? await loadAgent(uid); } catch { return { signals: [], chatId: null }; }
  const ctx = makeCtx(uid, agent.chatId);
  const call = async (name: string, args: Record<string, unknown>) => {
    try { const r = await callTool(agent.connectors, name, args, false, { ctx }); return r.ok ? r.text : null; } catch { return null; }
  };
  const signals: Signal[] = [];
  const jobs: Array<Promise<void>> = [];

  if (s.sources.includes("gmail")) jobs.push((async () => {
    const t = await call("gmail.search", { q: "is:unread newer_than:3d -category:promotions -category:social", max: 15 });
    if (t) signals.push(...parseGmailRows(t));
  })());

  if (s.sources.includes("calendar")) jobs.push((async () => {
    const min = new Date(now).toISOString(), max = new Date(now + s.leadHours * 3600_000).toISOString();
    const t = await call("oauth_google.request", { method: "GET", path: `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=20&timeMin=${encodeURIComponent(min)}&timeMax=${encodeURIComponent(max)}` });
    const body = t ? t.slice(t.indexOf("{")) : "";
    try { if (body) signals.push(...parseCalendarEvents(JSON.parse(body))); } catch { /* truncated or not JSON: skip */ }
  })());

  if (s.sources.includes("github")) jobs.push((async () => {
    const a = await call("github.search_issues", { q: "is:open is:pr review-requested:@me" });
    if (a) signals.push(...parseGithubRows(a, "review requested"));
    const b = await call("github.search_issues", { q: "is:open assignee:@me" });
    if (b) signals.push(...parseGithubRows(b, "assigned to you"));
  })());

  if (s.sources.includes("routine")) jobs.push((async () => {
    const q = await userDoc(uid).collection("routines").where("enabled", "==", true).limit(40).get().catch(() => null);
    for (const d of q?.docs ?? []) {
      const r = d.data() as { name?: string; lastStatus?: string; lastRunAt?: number; lastResult?: string };
      if (/error|fail/i.test(r.lastStatus ?? "") && (r.lastRunAt ?? 0) > now - DAY) signals.push({ source: "routine", id: `${d.id}:${r.lastRunAt}`, title: r.name || d.id, text: r.lastResult ?? r.lastStatus ?? "" });
    }
  })());

  await Promise.all(jobs);
  return { signals, chatId: agent.chatId };
}

// ---------------------------------------------------------------- one user
export async function runWatchersForUser(uid: string, site: string, now = Date.now(), force = false): Promise<{ found: number; sent: number }> {
  if (!(await hasRunAccess(uid))) return { found: 0, sent: 0 }; // trial-only: no proactive scanning without a plan/trial
  const s = await getSettings(uid);
  if (!s.enabled && !force) return { found: 0, sent: 0 };
  // Claim this scan in a transaction: two overlapping ticks (or a tick + "Scan now") must not both
  // collect, save and notify the same proposals. The claim clears when the scan finishes.
  const claimed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(settingsRef(uid));
    const d = (snap.data() ?? {}) as { lastRunAt?: number; runClaimAt?: number };
    if (!force && d.lastRunAt && now - d.lastRunAt < RUN_EVERY_MS) return false;
    if (d.runClaimAt && now - d.runClaimAt < 90_000) return false;
    tx.set(settingsRef(uid), { lastRunAt: now, runClaimAt: now }, { merge: true });
    return true;
  }).catch(() => false);
  if (!claimed) return { found: 0, sent: 0 };

  try {
    const { signals, chatId } = await collectSignals(uid, s, now);
    if (!chatId) return { found: 0, sent: 0 };
    const found = signalsToProposals(signals, now, s);

    // Exact dedupe by id, however old the answered proposal is: a "no" must stay final even after
    // hundreds of newer proposals (a newest-500 window used to resurrect dismissed cards).
    const existing = new Set<string>();
    for (let i = 0; i < found.length; i += 30) {
      const ids = found.slice(i, i + 30).map((p) => p.id);
      const q = await proposals(uid).where(FieldPath.documentId(), "in", ids).get().catch(() => null);
      for (const d of q?.docs ?? []) existing.add(d.id);
    }
    const startOfDay = now - (((now + s.tzOffsetMin * MIN) % DAY) + DAY) % DAY;
    const sentSnap = await proposals(uid).where("sentAt", ">=", startOfDay).limit(100).get().catch(() => null);
    const sentToday = sentSnap?.size ?? 0;

    let sent = 0;
    for (const p of selectToSend(found, existing, sentToday, now, s)) {
      // create-only: if another path saved this id first, never overwrite its status or notify again
      const added = await addProposal(uid, chatId, p, site, false);
      if (!added) continue;
      await notifyOwner(uid, chatId, proposalMessage(p, `${site}/dashboard`)).catch(() => {});
      sent++;
    }
    if (sent) await audit(uid, { kind: "watchers_proposed", chatId, text: `${sent} proposal(s)` }).catch(() => {});
    return { found: found.length, sent };
  } finally {
    await settingsRef(uid).set({ runClaimAt: 0 }, { merge: true }).catch(() => {});
  }
}

/** Called by the scheduler (agent/tick and /api/watchers/tick). */
export async function tickWatchers(site: string, now = Date.now(), maxUsers = 15): Promise<{ checked: number; sent: number }> {
  const q = await index().where("enabled", "==", true).limit(60).get().catch(() => null);
  let checked = 0, sent = 0;
  for (const d of q?.docs ?? []) {
    if (checked >= maxUsers) break;
    try { const r = await runWatchersForUser(d.id, site, now); if (r.found || r.sent) { sent += r.sent; } checked++; } catch { checked++; }
  }
  return { checked, sent };
}

// ---------------------------------------------------------------- the owner's answer
/** Approve starts a mission with the proposal's goal (drafts only: writes still need approval); dismiss is final. */
export async function decideProposal(uid: string, id: string, approve: boolean, by = "owner"): Promise<{ ok: boolean; message: string; missionId?: string }> {
  const ref = proposals(uid).doc(id);
  const now = Date.now();
  // Claim the decision in a transaction BEFORE starting any work: a double Yes (two tabs, card + chat
  // reply, Yes racing No) must start at most one mission, and the first answer is the final one.
  const claim = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { kind: "missing" as const };
    const p = snap.data() as Proposal & { chatId: string };
    if (p.status !== "pending") return { kind: "done" as const, status: p.status };
    tx.set(ref, { status: approve ? "approved" : "dismissed", decidedAt: now, decidedBy: by }, { merge: true });
    return { kind: "claimed" as const, p };
  });
  if (claim.kind === "missing") return { ok: false, message: "I could not find that proposal (it may be too old)." };
  if (claim.kind === "done") return { ok: false, message: `That proposal is already ${claim.status}.` };
  const p = claim.p;
  if (!approve) return { ok: true, message: "Okay, skipped. I will not suggest this again." };
  try {
    const { startMission } = await import("@/lib/mission");
    const m = await startMission(uid, { chatId: p.chatId, goal: p.goal, allowWrites: false, maxSteps: 40, maxCalls: 0 });
    await ref.set({ status: "approved", decidedAt: now, decidedBy: by, missionId: m.id }, { merge: true });
    await audit(uid, { kind: "watchers_approved", chatId: p.chatId, text: `${id} -> mission ${m.id} by ${by}` }).catch(() => {});
    return { ok: true, message: `Started. I am preparing it now (mission ${m.id}); the result comes to this chat.`, missionId: m.id };
  } catch (e) {
    await ref.set({ status: "failed", decidedAt: now, decidedBy: by }, { merge: true }).catch(() => {});
    return { ok: false, message: `Could not start it: ${e instanceof Error ? e.message.slice(0, 160) : "unknown error"}` };
  }
}

/** Used by other modules (meetings) to add a proposal without a scan. Same dedupe rule: an id that exists is never added again. */
export async function addProposal(uid: string, chatId: string, p: Proposal, site: string, notify = true): Promise<boolean> {
  const ref = proposals(uid).doc(p.id);
  // Create-only, atomically: concurrent scans/connects cannot both add (and notify) the same card,
  // and an answered card can never be overwritten back to pending.
  const added = await db().runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false;
    tx.set(ref, clean({ ...p, chatId, sentAt: Date.now() }));
    return true;
  }).catch(() => false);
  if (!added) return false;
  if (notify) await notifyOwner(uid, chatId, proposalMessage(p, `${site}/dashboard`)).catch(() => {});
  return true;
}
