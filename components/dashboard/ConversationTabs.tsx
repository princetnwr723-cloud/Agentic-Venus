"use client";
// Tabs for one coworker: "[Coworker v] [Conversation] [New conversation x] [+]".
// A conversation is a chat of the same coworker (same name + avatar). The tab's x only hides the tab; the chat stays in the sidebar.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor, useAvatarStore } from "@/lib/avatar-activity";
import { byRecent, lastActivity, type Chat } from "@/lib/chats";
import { PRESET_AGENTS } from "@/lib/bots";

const KEY = "av:tabs:hidden";
const readHidden = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
};

const startedAt = (c: Chat): number => c.createdAt?.toMillis?.() ?? lastActivity(c);

const titleOf = (c: Chat): string => {
  const first = c.messages.find((m) => m.role === "user");
  const t = (first?.content ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "New conversation";
  return t.length > 24 ? `${t.slice(0, 24)}…` : t;
};

export default function ConversationTabs({
  chats, activeId, onSelect, onNewConversation,
}: {
  chats: Chat[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewConversation: () => void;
}) {
  useAvatarStore();
  const [hidden, setHidden] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  useEffect(() => setHidden(readHidden()), []);
  const save = (next: string[]) => { setHidden(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ } };

  const active = chats.find((c) => c.id === activeId);
  const mine = useMemo(
    () => (active ? chats.filter((c) => c.agentName === active.agentName).sort((a, b) => startedAt(a) - startedAt(b)) : []),
    [chats, active],
  );
  // an opened chat always has its tab, even if it was hidden before
  const tabs = mine.filter((c) => !hidden.includes(c.id) || c.id === activeId);

  // one entry per coworker, newest first
  const agents = useMemo(() => {
    const seen = new Map<string, { latest: Chat; count: number }>();
    for (const c of byRecent(chats)) {
      const cur = seen.get(c.agentName);
      if (cur) cur.count += 1; else seen.set(c.agentName, { latest: c, count: 1 });
    }
    return [...seen.values()];
  }, [chats]);

  if (!active) return null;
  const emptyNow = active.messages.length === 0;

  function close(id: string) {
    const idx = tabs.findIndex((t) => t.id === id);
    save([...hidden.filter((h) => h !== id), id]);
    if (id === activeId) {
      const next = tabs[idx + 1] ?? tabs[idx - 1];
      if (next) onSelect(next.id);
    }
  }

  return (
    <div className="relative z-20 flex items-center gap-1 overflow-x-auto border-b border-line bg-panel/60 px-3 py-1.5 [scrollbar-width:none] sm:px-4">
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenu((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menu}
          className="press flex items-center gap-2 rounded-xl py-1 pl-1.5 pr-2.5 text-sm font-medium text-ink transition-colors hover:bg-panel2"
        >
          <BotAvatar color={avatarFor(active.id, active.agentColor)} size={26} animate={false} />
          <span className="max-w-[150px] truncate">{active.agentName}</span>
          <ChevronDown size={14} className="text-faint" />
        </button>
        {menu && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
            <div role="menu" className="cc-in absolute left-0 top-[calc(100%+8px)] z-20 max-h-[60vh] w-[280px] overflow-y-auto rounded-3xl border border-line bg-panel p-2 shadow-2xl">
              <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">Switch coworker</p>
              {agents.map(({ latest, count }) => (
                <button
                  key={latest.agentName}
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenu(false); onSelect(latest.id); }}
                  className="press flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-panel2"
                >
                  <BotAvatar color={avatarFor(latest.id, latest.agentColor)} size={34} animate={false} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{latest.agentName}</span>
                    <span className="block truncate text-xs text-muted">{PRESET_AGENTS.find((a) => a.name === latest.agentName)?.role ?? `${count} conversation${count > 1 ? "s" : ""}`}</span>
                  </span>
                  {latest.agentName === active.agentName && <Check size={15} className="shrink-0 text-gold" />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />

      <div role="tablist" aria-label="Conversations" className="flex min-w-0 items-center gap-1">
        {tabs.map((t) => {
          const on = t.id === activeId;
          return (
            <div key={t.id} role="presentation" className={`group flex shrink-0 items-center rounded-xl transition-colors ${on ? "bg-panel2" : "hover:bg-panel2/60"}`}>
              <button
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onSelect(t.id)}
                className={`max-w-[200px] truncate py-1.5 pl-3.5 text-[14px] ${tabs.length > 1 ? "pr-1" : "pr-3.5"} ${on ? "text-ink" : "text-muted group-hover:text-ink"}`}
              >
                {titleOf(t)}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => close(t.id)}
                  aria-label={`Close tab ${titleOf(t)}`}
                  title="Close tab (the chat stays in the sidebar)"
                  className="mr-1.5 rounded-full p-1 text-faint hover:bg-line hover:text-ink"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onNewConversation}
        disabled={emptyNow}
        aria-label="New conversation"
        title={emptyNow ? "This conversation is still empty" : `New conversation with ${active.agentName}`}
        className="press ml-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <Plus size={18} />
      </button>
    </div>
  );
}
