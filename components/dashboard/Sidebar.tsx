"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, Archive, ShieldCheck, Check, CreditCard, ChevronDown, ChevronsUpDown, Inbox, LayoutGrid, Lightbulb, Maximize, MessageCircle, Minimize, MoreHorizontal, Pencil, Key, LogOut, Menu, Moon, Plug, Plus, Search, Settings, Store, Sun, User, X } from "lucide-react";
import "@/components/dashboard/workspace.css";
import BotAvatar from "@/components/BotAvatar";
import { byRecent, lastActivity, type Chat } from "@/lib/chats";
import { PRESET_AGENTS } from "@/lib/bots";
import { splitSuggestions } from "@/lib/suggest";
import { avatarFor, setActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import { closeDrawer, openDrawer, useDashFlag, useDrawer } from "@/lib/mobile-ui";
import AboutModal from "@/components/dashboard/AboutModal";
import InboxPanel from "@/components/dashboard/InboxPanel";
import ArtifactsHub from "@/components/artifacts/ArtifactsHub";
import type { SettingsSection } from "@/components/dashboard/SettingsModal";
import { useInbox } from "@/lib/inbox";
import { useBrief } from "@/components/BriefCenter";
import { useShortcuts } from "@/lib/shortcuts";
import { cleanWsName, useWorkspaces, wsOf } from "@/lib/workspaces";
import { shownName, useProfile } from "@/lib/profile";
import { useTheme } from "@/lib/theme";

/** "now", "42m", "3h", "2d": how long ago a chat was last active (like the coworker list of a modern AI workspace) */
function ago(at: number): string {
  if (!at) return "";
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}h`;
  if (m < 60 * 24 * 14) return `${Math.floor(m / (60 * 24))}d`;
  return `${Math.floor(m / (60 * 24 * 7))}w`;
}

/** The list is grouped by how recently each coworker was used, like "Marketing 3 / Sales 2" in the reference. */
function bucket(at: number): "Today" | "This week" | "Earlier" {
  const age = Date.now() - at;
  if (age < 24 * 3600_000) return "Today";
  if (age < 7 * 24 * 3600_000) return "This week";
  return "Earlier";
}

export default function Sidebar({
  chats: allChats,
  activeId,
  onSelect,
  onNewChat,
  userLabel,
  onOpenSettings,
  onSignOut,
  onMoveChat,
  onRenameWorkspace,
  onArchive,
}: {
  chats: Chat[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  userLabel: string;
  /** opens the Settings page on one entry (API keys and Plans are separate entries) */
  onOpenSettings: (section: SettingsSection) => void;
  onSignOut: () => void;
  /** put one coworker into another workspace ("" = the default one) */
  onMoveChat: (chatId: string, workspace: string) => void;
  /** rename a workspace: every coworker in it follows */
  onRenameWorkspace: (from: string, to: string) => void;
  /** hide a coworker from the list (Settings → Archived brings it back) */
  onArchive: (chatId: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  const [aboutOpen, setAboutOpen] = useState(false);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [inboxOpen, setInboxOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [wsNew, setWsNew] = useState("");
  const [wsRename, setWsRename] = useState<string | null>(null);
  // archived coworkers are not in the sidebar, the inbox or the workspace counts
  const chats = useMemo(() => allChats.filter((c) => !c.archived), [allChats]);
  const searchRef = useRef<HTMLInputElement>(null);
  const inbox = useInbox(chats, activeId);
  const brief = useBrief();
  const inboxCount = inbox.count + (brief.unread ? 1 : 0);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("inbox") === "1") setInboxOpen(true); }, []);
  useEffect(() => { if (inboxOpen) brief.markRead(); }, [inboxOpen, brief.markRead, brief.data?.brief?.at]);
  const { profile } = useProfile();
  const [theme, setTheme] = useTheme();
  // the sidebar shows the owner's NAME (never the email)
  const label = shownName(profile, userLabel);
  const [q, setQ] = useState("");
  const ws = useWorkspaces(chats, profile.company?.trim() || "My workspace");
  const curWs = ws.list.find((w) => w.key === ws.current) ?? ws.list[0];
  const activeChatObj = chats.find((c) => c.id === activeId);
  const drawer = useDrawer();
  const router = useRouter();
  const touchX = useRef<number | null>(null);
  const busy = useAnyActivity();
  useAvatarStore();
  useDashFlag();
  const initial = label.trim().charAt(0).toUpperCase() || "?";

  // tells the header which chat is open (so a changed avatar shows there too); on a phone the list closes by itself
  useEffect(() => {
    setActiveChat(activeId);
    closeDrawer();
  }, [activeId]);

  useEffect(() => {
    const c = chats.find((x) => x.id === activeId);
    if (c && wsOf(c) !== ws.current) ws.setActive(wsOf(c));
    // only when the OPEN chat changes (not on every message)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // the chat with the newest message is always on top, and it moves up by itself when a new message arrives
  const ordered = useMemo(() => byRecent(chats), [chats]);
  const needle = q.trim().toLowerCase();
  // the list shows the open workspace; a search looks through ALL workspaces
  const shown = useMemo(
    () => needle
      ? ordered.filter((c) => c.agentName.toLowerCase().includes(needle) || c.messages.some((m) => m.content.toLowerCase().includes(needle)))
      : ordered.filter((c) => wsOf(c) === ws.current),
    [ordered, needle, ws.current],
  );
  const groups = useMemo(() => {
    const out: Array<{ title: string; items: Chat[] }> = [];
    for (const c of shown) {
      const t = bucket(lastActivity(c));
      const g = out.find((x) => x.title === t) ?? (out.push({ title: t, items: [] }), out[out.length - 1]);
      g.items.push(c);
    }
    return out;
  }, [shown]);

  // keyboard: Ctrl/Cmd+K = search, Alt+I = Inbox, Alt+1..9 = the coworkers in the order shown (see Settings → Keyboard shortcuts)
  useShortcuts({
    search: () => { searchRef.current?.focus(); searchRef.current?.select(); },
    inbox: () => setInboxOpen(true),
    switch: (i) => { const c = groups.filter((g) => !folded[g.title]).flatMap((g) => g.items)[i]; if (c) onSelect(c.id); },
  });

  return (
    <>
      {/* phone: no chat open yet, so the header (with its menu button) is not there: this button opens the list */}
      {!drawer && !activeId && (
        <button
          type="button"
          onClick={openDrawer}
          className="glass press fixed left-3 top-[calc(var(--sat)+0.75rem)] z-30 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm text-ink"
        >
          <Menu size={16} /> Chats
        </button>
      )}

      {/* phone: dark glass behind the open list */}
      <div
        onClick={closeDrawer}
        className={`fixed inset-0 z-40 bg-black/55 backdrop-blur-sm transition-opacity duration-300 md:hidden ${
          drawer ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touchX.current !== null && touchX.current - e.changedTouches[0].clientX > 70) closeDrawer();
          touchX.current = null;
        }}
        className={`vs-aside glass-m fixed inset-y-0 left-0 z-50 flex w-[86%] max-w-[340px] flex-col transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:static md:z-auto md:w-[320px] md:max-w-none md:shrink-0 md:translate-x-0 md:border-r md:border-line ${
          drawer ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="vs-brand"><b>AgenticVenus</b></div>
        {/* workspace pill + new chat */}
        <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-[calc(var(--sat)+0.875rem)] md:pt-3.5">
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => setWsOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={wsOpen}
              className="vs-ws press"
            >
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white" style={{ background: `hsl(${curWs.hue} 62% 52%)` }}>{curWs.initial}</span>
              <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{curWs.label}</span>
              <ChevronsUpDown size={13} className="shrink-0 text-faint" />
            </button>
            {wsOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => { setWsOpen(false); setWsRename(null); }} />
                <div role="menu" className="cc-in absolute left-0 top-[calc(100%+8px)] z-20 max-h-[80vh] w-[300px] overflow-y-auto rounded-3xl border border-line bg-panel p-2 shadow-2xl">
                  <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">Workspaces</p>
                  {ws.list.map((w) => {
                    const on = w.key === ws.current;
                    return (
                      <div key={w.key || "default"} className={`group flex items-center gap-1 rounded-2xl ${on ? "bg-panel2" : "hover:bg-panel2/60"}`}>
                        {wsRename === w.key ? (
                          <form
                            className="flex flex-1 items-center gap-2 px-3 py-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const to = cleanWsName(String(new FormData(e.currentTarget).get("n") ?? ""));
                              setWsRename(null);
                              if (to && to !== w.key) { onRenameWorkspace(w.key, to); ws.renamed(w.key, to); }
                            }}
                          >
                            <input name="n" autoFocus defaultValue={w.label} maxLength={32} aria-label="Workspace name" className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm text-ink focus:border-gold focus:outline-none" />
                            <button type="submit" className="rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white">Save</button>
                          </form>
                        ) : (
                          <>
                            <button type="button" role="menuitem" onClick={() => { ws.setActive(w.key); setWsOpen(false); }} className="press flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-semibold text-white" style={{ background: `hsl(${w.hue} 62% 52%)` }}>{w.initial}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-ink">{w.label}</span>
                                <span className="block text-xs text-muted">{w.count} coworker{w.count === 1 ? "" : "s"}</span>
                              </span>
                              {on && <Check size={15} className="shrink-0 text-gold" />}
                            </button>
                            {!w.isDefault && (
                              <button type="button" onClick={() => setWsRename(w.key)} aria-label={`Rename ${w.label}`} title="Rename" className="mr-2 rounded-full p-1.5 text-faint opacity-0 hover:text-ink focus:opacity-100 group-hover:opacity-100">
                                <Pencil size={13} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                  <form
                    className="mt-1 flex items-center gap-2 px-2 py-1.5"
                    onSubmit={(e) => { e.preventDefault(); if (ws.create(wsNew)) { setWsNew(""); setWsOpen(false); } }}
                  >
                    <input value={wsNew} onChange={(e) => setWsNew(e.target.value)} maxLength={32} placeholder="New workspace…" aria-label="New workspace name" className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-gold focus:outline-none" />
                    <button type="submit" disabled={!cleanWsName(wsNew)} aria-label="Create workspace" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white disabled:opacity-40"><Plus size={16} /></button>
                  </form>

                  {activeChatObj && ws.list.length > 1 && (
                    <>
                      <div className="my-1.5 h-px bg-line" />
                      <p className="px-3 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wider text-faint">Move {activeChatObj.agentName} to</p>
                      {ws.list.filter((w) => w.key !== wsOf(activeChatObj)).map((w) => (
                        <button key={w.key || "default"} type="button" role="menuitem" onClick={() => { onMoveChat(activeChatObj.id, w.key); ws.setActive(w.key); setWsOpen(false); }} className="press flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-sm text-ink hover:bg-panel2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white" style={{ background: `hsl(${w.hue} 62% 52%)` }}>{w.initial}</span>
                          <span className="truncate">{w.label}</span>
                        </button>
                      ))}
                    </>
                  )}

                  <div className="my-1.5 h-px bg-line" />
                  <div className="flex items-center gap-3 rounded-2xl px-3 py-2">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">{initial}</div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{label}</p>
                      <p className="truncate text-xs text-muted">{userLabel}</p>
                    </div>
                  </div>
                  {([
                    { k: "new", label: "New coworker", icon: <Plus size={16} />, go: onNewChat },
                    { k: "set", label: "Settings", icon: <Settings size={16} />, go: () => onOpenSettings("general") },
                    { k: "keys", label: "API keys", icon: <Key size={16} />, go: () => onOpenSettings("keys") },
                    { k: "plans", label: "Plans", icon: <CreditCard size={16} />, go: () => onOpenSettings("plans") },
                    { k: "about", label: "About & profile", icon: <User size={16} />, go: () => setAboutOpen(true) },
                  ] as const).map((m) => (
                    <button key={m.k} type="button" role="menuitem" onClick={() => { setWsOpen(false); closeDrawer(); m.go(); }} className="press flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm text-ink hover:bg-panel2">
                      <span className="text-muted">{m.icon}</span>{m.label}
                    </button>
                  ))}
                  <div className="grid grid-cols-2 gap-1.5 px-1 py-2">
                    <button type="button" onClick={() => setTheme("dark")} aria-pressed={theme === "dark"} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs ${theme === "dark" ? "bg-goldSoft text-ink" : "text-muted hover:text-ink"}`}><Moon size={13} /> Night</button>
                    <button type="button" onClick={() => setTheme("light")} aria-pressed={theme === "light"} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs ${theme === "light" ? "bg-goldSoft text-ink" : "text-muted hover:text-ink"}`}><Sun size={13} /> Light</button>
                  </div>
                  <button type="button" role="menuitem" onClick={() => { setWsOpen(false); onSignOut(); }} className="press flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm text-ink hover:bg-panel2">
                    <span className="text-muted"><LogOut size={16} /></span>Sign out
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              aria-label="New chat"
              title="New chat"
              onClick={onNewChat}
              className="vs-new press"
            >
              <Plus size={20} />
            </button>
            <button
              aria-label="Close"
              onClick={closeDrawer}
              className="press rounded-full p-1.5 text-muted md:hidden"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* search + tabs, Muse-style: a short tab list, everything else lives in More,
            so the coworkers below keep more than half the sidebar */}
        <div className="px-3 pb-1">
          <label className="vs-search">
            <Search size={17} className="shrink-0" />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search chats"
              aria-label="Search chats and messages"
            />
            <kbd className="hidden md:inline">Ctrl K</kbd>
          </label>
          <p className="vs-tabs-label">Tabs</p>
          <div className="space-y-0.5">
            <button type="button" onClick={closeDrawer} className="vs-nav on press">
              <span className="vs-ic"><MessageCircle size={17} /></span>
              Main chat
            </button>
            <button type="button" onClick={() => { setInboxOpen(true); closeDrawer(); }} className="vs-nav press">
              <span className="vs-ic"><Inbox size={17} /></span>
              Inbox
              {inboxCount > 0 && <span className="vs-badge">{inboxCount}</span>}
            </button>
            <button type="button" onClick={() => { setHubOpen(true); closeDrawer(); }} className="vs-nav press">
              <span className="vs-ic"><LayoutGrid size={17} /></span>
              Artifacts
            </button>
            <button type="button" onClick={() => { closeDrawer(); router.push(activeId ? `/skills?chat=${activeId}` : "/skills"); }} className="vs-nav press">
              <span className="vs-ic"><Lightbulb size={17} /></span>
              Ideas
            </button>
            <div className="relative">
              <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-haspopup="menu" aria-expanded={moreOpen} className="vs-nav press">
                <span className="vs-ic"><MoreHorizontal size={17} /></span>
                More
                <ChevronDown size={14} className={`ml-auto transition-transform ${moreOpen ? "rotate-180" : ""}`} />
              </button>
              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setMoreOpen(false)} />
                  <div role="menu" className="vs-more">
                    {([
                      { key: "connectors", label: "Connectors", hint: "Link your tools", icon: <Plug size={16} />, first: true, go: () => router.push("/connectors") },
                      { key: "marketplace", label: "Marketplace", hint: "Coworkers and skills", icon: <Store size={16} />, first: false, go: () => router.push("/marketplace") },
                      { key: "runs", label: "Runs", hint: "Background tasks", icon: <Activity size={16} />, first: false, go: () => router.push("/runs") },
                      { key: "control", label: "Control Center", hint: "Live view and rules", icon: <ShieldCheck size={16} />, first: false, go: () => router.push("/control") },
                    ] as const).map((m) => (
                      <button key={m.key} type="button" role="menuitem" className={m.first ? "first" : ""} onClick={() => { setMoreOpen(false); closeDrawer(); m.go(); }}>
                        <span className="vs-ic">{m.icon}</span>
                        <span className="min-w-0"><b>{m.label}</b><small>{m.hint}</small></span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* coworkers: more than half the sidebar height */}
        <div className="vs-coworkers">
        <div className="flex items-center justify-between px-5 pb-1 pt-3">
          <span className="text-[13px] font-medium text-muted">Coworkers</span>
          <button type="button" aria-label="Add a coworker" title="Add a coworker" onClick={onNewChat} className="press rounded-full p-1 text-muted hover:bg-panel2 hover:text-ink">
            <Plus size={17} />
          </button>
        </div>

        <nav key={drawer ? "open" : "closed"} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {chats.length === 0 && (
            <p className="px-4 py-6 text-center text-xs text-faint">
              No chats yet — hit + to bring on your first teammate.
            </p>
          )}
          {chats.length > 0 && shown.length === 0 && (
            <p className="px-4 py-6 text-center text-xs text-faint">Nothing matches “{q}”.</p>
          )}
          {groups.map((g) => {
            const isFolded = Boolean(folded[g.title]) && !needle;
            return (
              <section key={g.title} className="mb-1">
                <button
                  type="button"
                  onClick={() => setFolded((f) => ({ ...f, [g.title]: !f[g.title] }))}
                  aria-expanded={!isFolded}
                  className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[13px] text-muted hover:text-ink"
                >
                  <ChevronDown size={14} className={`transition-transform ${isFolded ? "-rotate-90" : ""}`} />
                  <span className="font-medium">{g.title}</span>
                  <span className="text-faint">{g.items.length}</span>
                </button>
                {!isFolded && g.items.map((chat, i) => {
                  const active = chat.id === activeId;
                  const last = chat.messages[chat.messages.length - 1];
                  const preview = last ? splitSuggestions(last.content).body : "";
                  const role = PRESET_AGENTS.find((a) => a.name === chat.agentName)?.role;
                  const live = busy && active;
                  return (
                    <div key={chat.id} className="group relative">
                    <button
                      onClick={() => { onSelect(chat.id); closeDrawer(); }}
                      style={{ animationDelay: `${Math.min(i, 10) * 35}ms` }}
                      className={`list-in press flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors md:[animation:none] ${
                        active ? "bg-white/10 md:bg-panel2" : "md:hover:bg-panel2/60"
                      }`}
                    >
                      <BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={44} working={live} animate={active ? true : "hover"} />
                      <div className="min-w-0 flex-1">
                        <span className={`block truncate text-[15px] leading-tight text-ink ${inbox.unread(chat.id) ? "font-semibold" : "font-medium"}`}>{chat.agentName}</span>
                        <p className="mt-0.5 truncate text-[13px] leading-tight text-muted">{role ?? (last ? preview : "New chat")}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5 self-start pt-0.5">
                        <span className="text-[12px] text-muted">{ago(lastActivity(chat))}</span>
                        {live && <span className="h-2 w-2 rounded-full bg-avatar-teal shadow-[0_0_8px_rgba(63,201,174,0.8)]" />}
                        {!live && inbox.unread(chat.id) && <span className="h-2 w-2 rounded-full bg-accent shadow-[0_0_8px_rgba(91,76,245,0.8)]" />}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onArchive(chat.id)}
                      aria-label={`Archive ${chat.agentName}`}
                      title="Archive (Settings → Archived brings it back)"
                      className={`absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-panel2 text-muted shadow-panel transition-opacity hover:text-ink focus:opacity-100 group-hover:opacity-100 ${active ? "opacity-100 md:opacity-0" : "opacity-0"}`}
                    >
                      <Archive size={13} />
                    </button>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </nav>
        </div>

        <div className="relative border-t border-line px-4 py-3.5 pb-[calc(0.875rem+var(--sab))] md:pb-3.5">
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="cc-in absolute bottom-[calc(100%+6px)] left-3 right-3 z-20 overflow-hidden rounded-2xl border border-line bg-panel2 shadow-2xl">
                <button
                  onClick={() => { setMenuOpen(false); setAboutOpen(true); }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-sm text-ink hover:bg-line"
                >
                  <User size={15} /> About
                </button>
                <div className="grid grid-cols-2 gap-1 border-y border-line px-2 py-2">
                  <button
                    onClick={() => setTheme("dark")}
                    aria-pressed={theme === "dark"}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs ${theme === "dark" ? "bg-line text-ink" : "text-muted hover:text-ink"}`}
                  >
                    <Moon size={13} /> Night mode
                  </button>
                  <button
                    onClick={() => setTheme("light")}
                    aria-pressed={theme === "light"}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs ${theme === "light" ? "bg-line text-ink" : "text-muted hover:text-ink"}`}
                  >
                    <Sun size={13} /> Light mode
                  </button>
                </div>
                <button
                  onClick={() => { setMenuOpen(false); onOpenSettings("keys"); }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-sm text-ink hover:bg-line"
                >
                  <Key size={15} /> API keys
                </button>
                <button
                  onClick={() => { setMenuOpen(false); onOpenSettings("plans"); }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-sm text-ink hover:bg-line"
                >
                  <CreditCard size={15} /> Plans
                </button>
                <button
                  onClick={() => { setMenuOpen(false); onSignOut(); }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-sm text-ink hover:bg-line"
                >
                  <LogOut size={15} /> Sign out
                </button>
              </div>
            </>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="press relative z-20 flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-1.5 py-1 text-left hover:bg-panel2"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">{initial}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{label}</span>
            </button>
            <button
              aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
              title={isFullscreen ? "Exit full screen" : "Full screen"}
              onClick={toggleFullscreen}
              className="press relative z-20 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink"
            >
              {isFullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
            </button>
            <button
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to night mode"}
              title={theme === "dark" ? "Light mode" : "Night mode"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="press relative z-20 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink"
            >
              {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <button
              aria-label="Settings"
              title="Settings"
              onClick={() => { closeDrawer(); onOpenSettings("general"); }}
              className="press relative z-20 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink"
            >
              <Settings size={19} />
            </button>
          </div>
        </div>
      </aside>
      <InboxPanel
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        items={inbox.items}
        brief={brief}
        onOpenChat={(id) => { inbox.mark([id]); setInboxOpen(false); onSelect(id); }}
        onMarkAll={inbox.markAll}
      />
      <ArtifactsHub open={hubOpen} onClose={() => setHubOpen(false)} chats={chats} onOpenChat={onSelect} />
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  );
}
