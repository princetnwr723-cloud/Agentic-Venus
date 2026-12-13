"use client";
// The Inbox: replies from your coworkers that you have not opened yet. Click one to jump straight to that chat.
import { useEffect } from "react";
import { CheckCheck, Inbox, X } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor } from "@/lib/avatar-activity";
import type { InboxItem } from "@/lib/inbox";
import { splitSuggestions } from "@/lib/suggest";
import BriefCard, { type Brief } from "@/components/BriefCenter";

function ago(at: number): string {
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export default function InboxPanel({
  open, onClose, items, onOpenChat, onMarkAll, brief,
}: {
  open: boolean;
  onClose: () => void;
  items: InboxItem[];
  onOpenChat: (id: string) => void;
  onMarkAll: () => void;
  brief: Brief;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[55] flex items-start justify-start bg-black/50 p-0 sm:p-3" onClick={onClose}>
      <div className="cc-in flex h-full w-full flex-col overflow-hidden border border-line bg-panel shadow-2xl sm:ml-[330px] sm:h-auto sm:max-h-[80vh] sm:max-w-[460px] sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-goldSoft text-gold"><Inbox size={18} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-ink">Inbox</h2>
            <p className="text-xs text-muted">{items.length ? `${items.length} new from your coworkers` : "Nothing new"}</p>
          </div>
          {items.length > 0 && (
            <button type="button" onClick={onMarkAll} className="press flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:text-ink">
              <CheckCheck size={14} /> Mark all read
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <BriefCard brief={brief} />
          {items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <BotAvatar color="bd.cw-mint:#1fb99a" size={72} />
              <p className="text-[15px] font-medium text-ink">You are all caught up</p>
              <p className="max-w-[280px] text-[13px] leading-relaxed text-muted">When a coworker finishes a task or writes back while you are in another chat, it shows up here.</p>
            </div>
          ) : (
            items.map(({ chat, at }) => {
              const last = chat.messages[chat.messages.length - 1];
              const text = last ? splitSuggestions(last.content).body.replace(/\s+/g, " ").trim() : "";
              return (
                <button key={chat.id} type="button" onClick={() => onOpenChat(chat.id)} className="press flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-panel2">
                  <BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={44} animate="hover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium text-ink">{chat.agentName}</span>
                      <span className="ml-auto shrink-0 text-[12px] text-muted">{ago(at)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 break-words text-[13px] leading-snug text-muted">{text || "Sent you a message"}</p>
                  </div>
                  <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-accent shadow-[0_0_8px_rgba(91,76,245,0.8)]" aria-label="Unread" />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
