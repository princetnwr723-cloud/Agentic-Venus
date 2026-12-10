"use client";
// Inbox: the replies your coworkers sent that you have not looked at yet.
// A chat is "unread" when its newest message is from the agent and is newer than the moment you last had that chat open.
// The "seen" times live only in this browser (nothing is sent anywhere).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lastActivity, type Chat } from "@/lib/chats";

const KEY = "av:inbox:seen";
type Seen = Record<string, number>;

function read(): Seen {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" ? (v as Seen) : {};
  } catch {
    return {};
  }
}
function write(s: Seen) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: the inbox just resets on reload */ }
}

/** the time of the newest message of a chat (0 when it has none) */
function newest(c: Chat): { at: number; fromAgent: boolean } {
  const m = c.messages[c.messages.length - 1];
  return m ? { at: Number(m.at) || 0, fromAgent: m.role === "assistant" } : { at: 0, fromAgent: false };
}

export type InboxItem = { chat: Chat; at: number };

export function useInbox(chats: Chat[], activeId: string | null, tabVisible = true) {
  const [seen, setSeen] = useState<Seen>({});
  const [ready, setReady] = useState(false);
  // the newest chats list lives in a ref, so "mark" keeps ONE identity and effects do not re-run on every streamed token
  const chatsRef = useRef(chats);
  chatsRef.current = chats;

  useEffect(() => { setSeen(read()); setReady(true); }, []);

  // another tab of the dashboard marked something as read
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setSeen(read()); };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);

  const mark = useCallback((ids: string[]) => {
    setSeen((cur) => {
      const next = { ...cur };
      let changed = false;
      for (const id of ids) {
        const c = chatsRef.current.find((x) => x.id === id);
        const at = c ? Math.max(newest(c).at, lastActivity(c)) : Date.now();
        if ((next[id] ?? 0) < at) { next[id] = at; changed = true; }
      }
      if (changed) write(next);
      return changed ? next : cur;
    });
  }, []);

  // first run: everything that already exists counts as read, so an old account does not open with a pile of "unread"
  useEffect(() => {
    if (!ready || chats.length === 0) return;
    const missing = chatsRef.current.filter((c) => seen[c.id] === undefined).map((c) => c.id);
    if (missing.length) mark(missing);
  }, [ready, chats.length, seen, mark]);

  // the chat you are looking at is read, including a reply that arrives while it is open
  const active = activeId ? chats.find((c) => c.id === activeId) : undefined;
  const activeAt = active ? newest(active).at : 0;
  useEffect(() => {
    if (ready && activeId && tabVisible) mark([activeId]);
  }, [ready, activeId, activeAt, tabVisible, mark]);

  const items = useMemo<InboxItem[]>(() => {
    if (!ready) return [];
    return chats
      .map((c) => ({ c, n: newest(c) }))
      .filter(({ c, n }) => n.fromAgent && n.at > (seen[c.id] ?? n.at) && c.id !== activeId)
      .sort((a, b) => b.n.at - a.n.at)
      .map(({ c, n }) => ({ chat: c, at: n.at }));
  }, [chats, seen, ready, activeId]);

  const markAll = useCallback(() => mark(chatsRef.current.map((c) => c.id)), [mark]);

  return { items, count: items.length, unread: (id: string) => items.some((i) => i.chat.id === id), mark, markAll };
}
