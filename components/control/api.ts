"use client";
// Small helpers for the Control Center. Calls go through the normal secure fetch (the Firebase ID token is added automatically).
import { collection, getDocs, limit, query } from "firebase/firestore";
import { useEffect, useState } from "react";
import { db } from "@/lib/firebase";

export async function post<T = any>(url: string, uid: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, ...body }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.ok === false) throw new Error(d.error || "Request failed.");
  return d as T;
}

export type ChatLite = { id: string; title: string };
/** The owner's chats, for the "which chat" pickers. */
export function useChats(uid: string): ChatLite[] {
  const [chats, setChats] = useState<ChatLite[]>([]);
  useEffect(() => {
    let alive = true;
    getDocs(query(collection(db, "users", uid, "chats"), limit(60)))
      .then((s) => { if (alive) setChats(s.docs.map((d) => ({ id: d.id, title: String((d.data() as { title?: string }).title || "Untitled chat").slice(0, 60) }))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [uid]);
  return chats;
}

export const ago = (t: number) => { const s = Math.max(1, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
export const inputCls = "w-full rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm text-ink outline-none focus:border-gold";
export const btnCls = "rounded-md border border-line bg-panel px-3 py-1.5 text-xs text-ink hover:border-gold disabled:opacity-50";
export const primaryCls = "rounded-md bg-gold px-3 py-1.5 text-xs font-medium text-black hover:opacity-90 disabled:opacity-50";
