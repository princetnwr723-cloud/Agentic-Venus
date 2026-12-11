"use client";
// The conversations of ONE coworker: "[Main] [Lead research] [Mon email] [+]  [History]".
// They all share the coworker's memory, skills, apps and computer. Only the talk is separate.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, History, MessageSquarePlus, Pencil, Search, Trash2, X } from "lucide-react";
import { MAX_THREADS, type ThreadInfo } from "@/lib/threads";

const SHOWN_TABS = 4;
const ago = (at: number) => {
  if (!at) return "";
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
};

export default function ThreadBar({
  threads, active, working, onSelect, onNew, onRename, onDelete,
}: {
  threads: ThreadInfo[];
  active: string;
  /** a thread (id) the coworker is answering in right now */
  working?: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // main first, then the newest ones; the open thread always has its tab
  const tabs = useMemo(() => {
    const head = threads.filter((t) => t.isMain);
    const rest = threads.filter((t) => !t.isMain);
    const picked = rest.slice(0, SHOWN_TABS - 1);
    const act = rest.find((t) => t.id === active);
    if (act && !picked.some((t) => t.id === act.id)) picked[picked.length - 1] = act;
    return [...head, ...picked];
  }, [threads, active]);

  const current = threads.find((t) => t.id === active);
  const emptyNow = !current || current.count === 0;
  const full = threads.length >= MAX_THREADS;

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const c = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", k);
    window.addEventListener("mousedown", c);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("mousedown", c); };
  }, [open]);
  useEffect(() => { if (!open) { setQ(""); setRenaming(null); setConfirmDel(null); } }, [open]);

  const needle = q.trim().toLowerCase();
  const list = needle ? threads.filter((t) => t.title.toLowerCase().includes(needle) || t.preview.toLowerCase().includes(needle)) : threads;

  return (
    <div className="relative z-20 flex items-center gap-1 border-b border-line bg-panel/60 px-3 py-1.5 sm:px-4">
      <div role="tablist" aria-label="Conversations" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onSelect(t.id)}
              className={`press flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-1.5 text-[14px] transition-colors ${on ? "bg-panel2 text-ink" : "text-muted hover:bg-panel2/60 hover:text-ink"}`}
            >
              <span className="max-w-[170px] truncate">{t.title}</span>
              {working === t.id && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-gold" aria-label="Working" />}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onNew}
          disabled={emptyNow || full}
          aria-label="New conversation"
          title={full ? `You can keep up to ${MAX_THREADS} conversations` : emptyNow ? "This conversation is still empty" : "New conversation (same memory, same coworker)"}
          className="press flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <MessageSquarePlus size={17} />
        </button>
      </div>

      <div ref={box} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`press flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[13px] transition-colors hover:bg-panel2 ${open ? "bg-panel2 text-ink" : "text-muted"}`}
        >
          <History size={15} />
          <span className="hidden sm:inline">History</span>
          {threads.length > 1 && <span className="rounded-full bg-goldSoft px-1.5 text-[11px] font-semibold text-gold">{threads.length}</span>}
        </button>

        {open && (
          <div role="dialog" aria-label="Conversation history" className="cc-in absolute right-0 top-[calc(100%+8px)] z-30 flex max-h-[70vh] w-[min(360px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-line bg-panel shadow-2xl">
            <label className="m-2 flex items-center gap-2 rounded-2xl border border-line bg-bg px-3 py-2 text-sm text-muted focus-within:border-gold">
              <Search size={15} className="shrink-0" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="w-full bg-transparent text-ink placeholder:text-faint focus:outline-none" />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {list.length === 0 && <p className="px-3 py-6 text-center text-sm text-faint">Nothing matches.</p>}
              {list.map((t) => {
                const on = t.id === active;
                if (renaming === t.id) {
                  return (
                    <form
                      key={t.id}
                      className="flex items-center gap-2 rounded-2xl bg-panel2 px-3 py-2"
                      onSubmit={(e) => { e.preventDefault(); onRename(t.id, String(new FormData(e.currentTarget).get("n") ?? "")); setRenaming(null); }}
                    >
                      <input name="n" autoFocus defaultValue={t.title} maxLength={60} aria-label="Conversation name" className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm text-ink focus:border-gold focus:outline-none" />
                      <button type="submit" aria-label="Save name" className="rounded-lg bg-accent p-1.5 text-white"><Check size={14} /></button>
                      <button type="button" onClick={() => setRenaming(null)} aria-label="Cancel" className="rounded-lg p-1.5 text-muted hover:text-ink"><X size={14} /></button>
                    </form>
                  );
                }
                return (
                  <div key={t.id} className={`group flex items-start gap-1 rounded-2xl ${on ? "bg-panel2" : "hover:bg-panel2/60"}`}>
                    <button type="button" onClick={() => { onSelect(t.id); setOpen(false); }} className="press min-w-0 flex-1 px-3 py-2.5 text-left">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{t.title}</span>
                        {on && <Check size={13} className="shrink-0 text-gold" />}
                        <span className="ml-auto shrink-0 text-[11px] text-muted">{ago(t.last)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">{t.preview || "Empty"}</span>
                      <span className="mt-0.5 block text-[11px] text-faint">{t.count} message{t.count === 1 ? "" : "s"}</span>
                    </button>
                    {!t.isMain && (
                      <span className="flex shrink-0 items-center gap-0.5 pr-2 pt-2.5 opacity-60 group-hover:opacity-100">
                        {confirmDel === t.id ? (
                          <button type="button" onClick={() => { setConfirmDel(null); onDelete(t.id); }} className="rounded-lg bg-red-500/15 px-2 py-1 text-[11px] font-medium text-red-400 hover:bg-red-500/25">Delete?</button>
                        ) : (
                          <>
                            <button type="button" onClick={() => setRenaming(t.id)} aria-label={`Rename ${t.title}`} title="Rename" className="rounded-full p-1.5 text-muted hover:text-ink"><Pencil size={13} /></button>
                            <button type="button" onClick={() => setConfirmDel(t.id)} aria-label={`Delete ${t.title}`} title="Delete this conversation" className="rounded-full p-1.5 text-muted hover:text-red-400"><Trash2 size={13} /></button>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-faint">All conversations share this coworker’s memory, skills, apps and computer.</p>
          </div>
        )}
      </div>
    </div>
  );
}
