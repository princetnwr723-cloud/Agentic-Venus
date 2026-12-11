// Conversations ("threads") of ONE coworker.
// The coworker stays one: same memory, skills, apps, computer and routines. Only the talk is split, so each thread keeps its own
// short history (cheaper and clearer for the model) while the coworker's brain is shared by all of them.
// A message belongs to a thread through `message.thread`; no tag = the "main" conversation, so every old chat just works.
import type { Chat, ChatMessage, ThreadMeta } from "@/lib/chats";

export const MAIN = "main";
export const MAX_THREADS = 40;

export const threadOf = (m: Pick<ChatMessage, "thread">): string => m.thread || MAIN;
export const newThreadId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const oneLine = (t: string) => t.replace(/\s+/g, " ").trim();
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export type ThreadInfo = { id: string; title: string; count: number; last: number; isMain: boolean; preview: string };

/** every conversation of a coworker, newest activity first (main is always there) */
export function threadsOf(chat: Pick<Chat, "messages" | "threads">): ThreadInfo[] {
  const meta = new Map<string, ThreadMeta>();
  for (const t of chat.threads ?? []) meta.set(t.id, t);
  const byId = new Map<string, ChatMessage[]>();
  for (const m of chat.messages) {
    const id = threadOf(m);
    const list = byId.get(id);
    if (list) list.push(m); else byId.set(id, [m]);
    // a tagged message whose thread was never saved (e.g. written by another device) still gets its tab
    if (id !== MAIN && !meta.has(id)) meta.set(id, { id, title: "", at: m.at });
  }
  const ids = new Set<string>([MAIN, ...meta.keys()]);
  const out: ThreadInfo[] = [];
  for (const id of ids) {
    const msgs = byId.get(id) ?? [];
    const first = msgs.find((m) => m.role === "user");
    const lastMsg = msgs[msgs.length - 1];
    const own = id === MAIN ? "Main" : oneLine(meta.get(id)?.title ?? "");
    out.push({
      id,
      title: own || (first ? clip(oneLine(first.content.replace(/^🔁 Routine: /, "")), 28) : "New conversation"),
      count: msgs.length,
      last: lastMsg?.at ?? meta.get(id)?.at ?? 0,
      isMain: id === MAIN,
      preview: lastMsg ? clip(oneLine(lastMsg.content), 90) : "",
    });
  }
  return out.sort((a, b) => (a.isMain ? -1 : b.isMain ? 1 : b.last - a.last));
}

export const messagesOf = (chat: Pick<Chat, "messages">, thread: string): ChatMessage[] =>
  thread === MAIN ? chat.messages.filter((m) => !m.thread || m.thread === MAIN) : chat.messages.filter((m) => m.thread === thread);

/** For the model: what the OTHER conversations with this person are about (titles + the last thing said), so a new thread is not blind. */
export function otherThreadsBrief(chat: Pick<Chat, "messages" | "threads">, active: string): string {
  const others = threadsOf(chat).filter((t) => t.id !== active && t.count > 0).slice(0, 5);
  if (!others.length) return "";
  const lines = others.map((t) => {
    const lastReply = [...messagesOf(chat, t.id)].reverse().find((m) => m.role === "assistant");
    return `- "${t.title}"${lastReply ? `: last reply was "${clip(oneLine(lastReply.content), 140)}"` : ""}`;
  });
  return `\n\nOTHER CONVERSATIONS with this same person (separate threads of the same coworker; you share one memory with them. Use this only if it helps, never quote it unprompted):\n${lines.join("\n")}`;
}

// which thread is open per coworker: kept in this browser
const KEY = "av:thread:";
export function readSelectedThread(chatId: string): string {
  try { return localStorage.getItem(KEY + chatId) || MAIN; } catch { return MAIN; }
}
export function saveSelectedThread(chatId: string, thread: string) {
  try { thread === MAIN ? localStorage.removeItem(KEY + chatId) : localStorage.setItem(KEY + chatId, thread); } catch { /* private mode */ }
}
