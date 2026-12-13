// Server-only. The extra reading the brief does, only from tools the owner has connected.
import { getAdminDb } from "@/lib/firebase-admin";
import { loadAgent } from "@/lib/voice-calls";
import { callTool } from "@/lib/tools/registry";
import { makeCtx } from "@/lib/tools/connectors";
import { parseGmailRows, type Signal } from "@/lib/watchers-core";
import { findPromises } from "@/lib/brief-plus-core";

const user = (uid: string) => getAdminDb().collection("users").doc(uid);

/** Connectors are saved per chat: use the recent chat that has the most of them. */
export async function bestAgent(uid: string) {
  const q = await user(uid).collection("chats").orderBy("createdAt", "desc").limit(8).get();
  let best: Awaited<ReturnType<typeof loadAgent>> | null = null;
  for (const d of q.docs) {
    const a = await loadAgent(uid, d.id).catch(() => null);
    if (a && (!best || Object.keys(a.connectors).length > Object.keys(best.connectors).length)) best = a;
  }
  return best;
}

export async function hasAppDevice(uid: string): Promise<boolean> {
  const q = await user(uid).collection("devices").limit(1).get().catch(() => null);
  return Boolean(q && !q.empty);
}

export async function readExtras(uid: string, agent: NonNullable<Awaited<ReturnType<typeof bestAgent>>>, signals: Signal[]) {
  const ctx = makeCtx(uid, agent.chatId);
  const failed: string[] = [];
  const call = async (label: string, name: string, args: Record<string, unknown>) => {
    try {
      const r = await callTool(agent.connectors, name, args, false, { ctx });
      if (r.ok) return r.text;
    } catch { /* reported below */ }
    if (!failed.includes(label)) failed.push(label);
    return "";
  };
  const c = agent.connectors;
  let promises: string[] = [];
  let prep: { meeting: string; mails: string[] }[] = [];
  if (c["oauth:google"]) {
    promises = findPromises(parseGmailRows(await call("Gmail", "gmail.search", { q: "in:sent newer_than:4d", max: 15 })));
    const meetings = signals.filter((s) => s.source === "calendar" && (s.when ?? 0) < Date.now() + 24 * 3600_000).slice(0, 3);
    prep = (await Promise.all(meetings.map(async (m) => {
      const words = m.title.replace(/[^\p{L}\p{N} ]/gu, " ").trim().slice(0, 60);
      const rows = words.length < 4 ? [] : parseGmailRows(await call("Gmail", "gmail.search", { q: `subject:(${words}) newer_than:30d`, max: 3 }));
      return { meeting: m.title, mails: rows.slice(0, 2).map((r) => r.title) };
    }))).filter((p) => p.mails.length);
    const cal = await call("Calendar", "oauth_google.request", { method: "GET", path: "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1" });
    if (!cal && !failed.includes("Calendar")) failed.push("Calendar");
  }
  if (c.github || c["oauth:github"]) await call("GitHub", "github.search_issues", { q: "is:open assignee:@me" });
  return { failed, promises, prep };
}
