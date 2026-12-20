"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, FolderInput, LayoutGrid, Menu, MessageCircle, Pencil, Plug, PlusSquare, Search, Settings, SquarePen } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import VenusDiveLogo from "@/components/VenusDiveLogo";
import "@/components/dashboard/workspace.css";
import { byRecent, type Chat } from "@/lib/chats";
import { avatarFor, setActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import { closeDrawer, openDrawer, useDashFlag, useDrawer, useSidebarHidden } from "@/lib/mobile-ui";
import InboxPanel from "@/components/dashboard/InboxPanel";
import ArtifactsHub from "@/components/artifacts/ArtifactsHub";
import type { SettingsSection } from "@/components/dashboard/SettingsModal";
import { useInbox } from "@/lib/inbox";
import { useBrief } from "@/components/BriefCenter";
import { useShortcuts } from "@/lib/shortcuts";
import { cleanWsName, useWorkspaces, wsOf } from "@/lib/workspaces";
import { shownName, useProfile } from "@/lib/profile";
import { isMainChat } from "@/lib/main-chat";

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
  onMainChat,
  loading = false,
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
  /** open (or create) the Main chat: the personal agent with every bot's context */
  onMainChat: () => void;
  /** chats still loading: show skeletons, never "No coworkers yet" */
  loading?: boolean;
}) {
  const [inboxOpen, setInboxOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [spaceForm, setSpaceForm] = useState(false);
  const [wsNew, setWsNew] = useState("");
  const [wsRename, setWsRename] = useState<string | null>(null);
  // archived coworkers are not in the sidebar, the inbox or the workspace counts
  const chats = useMemo(() => allChats.filter((c) => !c.archived && !isMainChat(c)), [allChats]);
  const searchRef = useRef<HTMLInputElement>(null);
  const inbox = useInbox(chats, activeId);
  const brief = useBrief();
  const inboxCount = inbox.count + (brief.unread ? 1 : 0);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("inbox") === "1") setInboxOpen(true); }, []);
  useEffect(() => { if (inboxOpen) brief.markRead(); }, [inboxOpen, brief.markRead, brief.data?.brief?.at]);
  const { profile } = useProfile();
  // the sidebar shows the owner's NAME (never the email)
  const label = shownName(profile, userLabel);
  const [q, setQ] = useState("");
  const ws = useWorkspaces(chats, profile.company?.trim() || "My workspace");
  const activeChatObj = chats.find((c) => c.id === activeId);
  const drawer = useDrawer();
  const sidebarHidden = useSidebarHidden();
  const router = useRouter();
  const touchX = useRef<number | null>(null);
  const busy = useAnyActivity();
  useAvatarStore();
  useDashFlag();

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
  // keyboard: Ctrl/Cmd+K = search, Alt+I = Inbox, Alt+1..9 = the coworkers in the order shown (see Settings → Keyboard shortcuts)
  useShortcuts({
    search: () => { searchRef.current?.focus(); searchRef.current?.select(); },
    inbox: () => setInboxOpen(true),
    switch: (i) => { const c = shown[i]; if (c) onSelect(c.id); },
  });

  const isMain = isMainChat(allChats.find((c) => c.id === activeId));
  const go = (fn: () => void) => () => { closeDrawer(); fn(); };

  // Venus Dive is PC-only: inside the desktop app the bridge opens the
  // overlay on this PC; on the web (or if the bridge fails) the page shows
  // the demo + download.
  const startVenusDive = () => {
    closeDrawer();
    const bridge = (window as unknown as { venusDesktop?: { startDive?: () => unknown } }).venusDesktop;
    if (typeof bridge?.startDive === "function") {
      try {
        const started = bridge.startDive();
        if (started && typeof (started as Promise<unknown>).catch === "function") {
          (started as Promise<unknown>).catch(() => router.push("/venus-dive"));
        }
        return;
      } catch { /* fall through to the page */ }
    }
    router.push("/venus-dive");
  };

  const tabs = [
    { key: "main", label: "Main chat", icon: <MessageCircle size={20} />, on: isMain, badge: inboxCount, run: go(onMainChat) },
    { key: "artifacts", label: "Artifacts", icon: <LayoutGrid size={20} />, on: false, badge: 0, run: go(() => setHubOpen(true)) },
  ];

  return (
    <>
      {/* phone: no chat open yet, so the header (with its menu button) is not there: this button opens the list */}
      {!drawer && !activeId && (
        <button
          type="button"
          onClick={openDrawer}
          className="glass press fixed left-3 top-[calc(var(--sat)+0.75rem)] z-30 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm text-ink md:hidden"
        >
          <Menu size={16} /> Chats
        </button>
      )}

      {/* The sidebar sits BEHIND the chat. On a phone the chat page slides to the right to uncover it (see .vs-stage in workspace.css). */}
      <aside
        data-open={drawer ? "true" : "false"}
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touchX.current !== null && touchX.current - e.changedTouches[0].clientX > 70) closeDrawer();
          touchX.current = null;
        }}
        className={`vs-aside flex flex-col md:static md:z-auto md:w-[264px] lg:w-[300px] md:shrink-0 md:border-r md:border-line ${sidebarHidden ? "md:hidden" : ""}`}
      >
        <div className="vs-scroll">
          <h2 className="vs-user" title={label}>{label}</h2>

          <div className="vs-list">
            {tabs.map((t) => (
              <button key={t.key} type="button" onClick={t.run} aria-current={t.on ? "page" : undefined} className={`vs-row press ${t.on ? "on" : ""}`}>
                <span className="vs-glyph">{t.icon}</span>
                <span className="vs-text">{t.label}</span>
                {!!t.badge && t.badge > 0 && <span className="vs-badge">{t.badge}</span>}
              </button>
            ))}
          </div>

          <hr className="vs-rule" />
          <div className="vs-list">
            <button type="button" onClick={startVenusDive} className="vs-row press" aria-label="Venus Dive — give a command and watch it work on this PC" title="Venus Dive">
              <span className="vs-glyph"><VenusDiveLogo size={26} /></span>
              <span className="vs-text">Venus Dive</span>
              <span className="vs-badge" style={{ height: 20, minWidth: 30, padding: "0 7px", whiteSpace: "nowrap", fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", background: "linear-gradient(135deg,#0b84ff,#19b5ff)" }}>PC</span>
            </button>
            <button type="button" onClick={go(() => router.push("/connectors"))} className="vs-row press">
              <span className="vs-glyph"><Plug size={20} /></span>
              <span className="vs-text">Connectors</span>
            </button>

            {/* spaces = workspaces */}
            {ws.list.map((w) => {
              const on = w.key === ws.current;
              const canMove = Boolean(activeChatObj) && wsOf(activeChatObj!) !== w.key;
              return wsRename === w.key ? (
                <form
                  key={w.key || "default"}
                  className="vs-inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const to = cleanWsName(String(new FormData(e.currentTarget).get("n") ?? ""));
                    setWsRename(null);
                    if (to && to !== w.key) { onRenameWorkspace(w.key, to); ws.renamed(w.key, to); }
                  }}
                >
                  <input name="n" autoFocus defaultValue={w.label} maxLength={32} aria-label="Space name" onBlur={() => setWsRename(null)} />
                </form>
              ) : (
                <div key={w.key || "default"} className="vs-spacewrap group">
                  <button type="button" onClick={() => ws.setActive(w.key)} aria-current={on ? "true" : undefined} className={`vs-row press ${on ? "on" : ""}`}>
                    <span className="vs-glyph"><span className="vs-space" style={{ background: `hsl(${w.hue} 55% 48%)` }}>{w.initial}</span></span>
                    <span className="vs-text">{w.label}</span>
                  </button>
                  <span className="vs-acts">
                    {canMove && ws.list.length > 1 && (
                      <button type="button" aria-label={`Move ${activeChatObj!.agentName} to ${w.label}`} title={`Move ${activeChatObj!.agentName} here`} onClick={() => { onMoveChat(activeChatObj!.id, w.key); ws.setActive(w.key); }}><FolderInput size={15} /></button>
                    )}
                    {!w.isDefault && <button type="button" aria-label={`Rename ${w.label}`} title="Rename" onClick={() => setWsRename(w.key)}><Pencil size={14} /></button>}
                  </span>
                </div>
              );
            })}

            {spaceForm ? (
              <form
                className="vs-inline"
                onSubmit={(e) => { e.preventDefault(); if (ws.create(wsNew)) { setWsNew(""); setSpaceForm(false); } }}
              >
                <input value={wsNew} onChange={(e) => setWsNew(e.target.value)} autoFocus maxLength={32} placeholder="Name your space" aria-label="New space name" onBlur={() => { if (!wsNew.trim()) setSpaceForm(false); }} />
              </form>
            ) : (
              <button type="button" onClick={() => setSpaceForm(true)} className="vs-row vs-row-quiet press">
                <span className="vs-glyph"><PlusSquare size={20} /></span>
                <span className="vs-text">Create a space</span>
              </button>
            )}
          </div>

          <hr className="vs-rule" />
          <p className="vs-cap">Coworkers</p>
          <nav key={drawer ? "open" : "closed"} className="vs-chats">
            {loading && chats.length === 0 && (<div aria-label="Loading coworkers" role="status" className="space-y-2 px-2 pt-1">{[0,1,2].map((n)=>(<div key={n} className="vs-skel" style={{width:`${88-n*14}%`}} />))}</div>)}
            {!loading && chats.length === 0 && <p className="vs-empty">No coworkers yet. Tap the pen to add one.</p>}
            {chats.length > 0 && shown.length === 0 && <p className="vs-empty">Nothing matches “{q}”.</p>}
            {shown.map((chat) => {
              const active = chat.id === activeId;
              const live = busy && active;
              const unread = !live && inbox.unread(chat.id);
              return (
                <div key={chat.id} className="group relative">
                  <button type="button" onClick={() => { onSelect(chat.id); closeDrawer(); }} aria-current={active ? "true" : undefined} className={`vs-chat press ${active ? "on" : ""}`}>
                    <span className="vs-buddy"><BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={34} working={live} animate={active ? true : "hover"} /></span>
                    <span className="truncate">{chat.agentName}</span>
                    {live && <i className="vs-dot live" />}
                    {unread && <i className="vs-dot" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onArchive(chat.id)}
                    aria-label={`Archive ${chat.agentName}`}
                    title="Archive (Settings → Archived brings it back)"
                    className="vs-arch"
                  >
                    <Archive size={14} />
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        {/* bottom dock: settings · search · new chat */}
        <div className="vs-dock">
          <button type="button" aria-label="Settings" title="Settings" onClick={() => { closeDrawer(); onOpenSettings("general"); }} className="vs-circle press"><Settings size={24} /></button>
          <label className="vs-find">
            <Search size={17} className="shrink-0" />
            <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search chats and messages" />
          </label>
          <button type="button" aria-label="New chat" title="New chat" onClick={() => { closeDrawer(); onNewChat(); }} className="vs-circle press"><SquarePen size={24} /></button>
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
    </>
  );
}
