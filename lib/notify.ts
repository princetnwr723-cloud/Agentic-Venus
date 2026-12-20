"use client";
// Browser notifications + a short sound when a coworker writes back. Controlled by Settings → Notifications.
import { useEffect, useRef } from "react";
import { getPref } from "@/lib/prefs";
import type { Chat } from "@/lib/chats";
import { splitSuggestions } from "@/lib/suggest";

export const notifySupported = () => typeof window !== "undefined" && "Notification" in window;
export const notifyPermission = (): NotificationPermission | "unsupported" => (notifySupported() ? Notification.permission : "unsupported");
export async function askNotifyPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!notifySupported()) return "unsupported";
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

let ctx: AudioContext | null = null;
/** two soft beeps; silently does nothing if the browser has not allowed sound yet */
export function playPing() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = ctx ?? new AC();
    void ctx.resume();
    const t0 = ctx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.14 + 0.22);
      o.connect(g); g.connect(ctx!.destination);
      o.start(t0 + i * 0.14); o.stop(t0 + i * 0.14 + 0.24);
    });
  } catch { /* sound is optional */ }
}

/** the newest real reply of a chat: its time and text (placeholders such as "…" or "Using a tool…" are not replies) */
function newestReply(c: Chat): { at: number; text: string } | null {
  for (let i = c.messages.length - 1; i >= Math.max(0, c.messages.length - 4); i--) {
    const m = c.messages[i];
    if (m.role !== "assistant") continue;
    const text = splitSuggestions(m.content).body.replace(/\s+/g, " ").trim();
    if (!text || text === "…" || /^🔧 Using /.test(text) || /^🧠 Learned/.test(text)) continue;
    return { at: m.at, text };
  }
  return null;
}

/**
 * Watches the chats; when a coworker writes back and you are not looking at it, shows a notification (and plays a sound).
 * The first look at the chats only remembers what is already there, so opening the app never fires a pile of old ones.
 */
export function useReplyNotifications(chats: Chat[], activeId: string | null, onOpen: (chatId: string) => void) {
  const known = useRef<Map<string, number> | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  useEffect(() => {
    if (chats.length === 0) return;
    if (known.current === null) {
      known.current = new Map(chats.map((c) => [c.id, newestReply(c)?.at ?? 0]));
      return;
    }
    for (const c of chats) {
      if (c.archived) continue;
      const r = newestReply(c);
      const before = known.current.get(c.id);
      if (!r) { if (before === undefined) known.current.set(c.id, 0); continue; }
      known.current.set(c.id, r.at);
      if (before === undefined || r.at <= before) continue;         // already known (or a brand-new chat)
      if (Date.now() - r.at > 60_000) continue;                      // old history that just arrived on this screen
      if (!getPref("notify.on")) continue;
      const looking = typeof document !== "undefined" && !document.hidden && c.id === activeId;
      if (getPref("notify.away") && looking) continue;
      // One alert per reply across tabs: the first tab to claim it shows it (and plays the sound).
      try {
        const claimKey = `av:notify:${c.id}:${r.at}`;
        if (localStorage.getItem(claimKey)) continue;
        localStorage.setItem(claimKey, String(Date.now()));
      } catch { /* private mode: this tab still notifies */ }
      if (getPref("notify.sound")) playPing();
      if (notifyPermission() === "granted") {
        try {
          // Same tag as the service worker (public/sw.js), so a web push for the same chat
          // replaces this instead of stacking a second notification.
          const n = new Notification(c.agentName, { body: r.text.length > 140 ? `${r.text.slice(0, 139)}…` : r.text, tag: `venus-${c.id}` });
          n.onclick = () => { window.focus(); openRef.current(c.id); n.close(); };
        } catch { /* some mobile browsers only allow notifications through a service worker */ }
      }
    }
    // chats that disappeared are forgotten
    for (const id of [...known.current.keys()]) if (!chats.some((c) => c.id === id)) known.current.delete(id);
  }, [chats, activeId]);
}
