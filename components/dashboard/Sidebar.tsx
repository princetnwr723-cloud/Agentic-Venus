"use client";

// Chat workspace navigation, AppuBot-style layout with our own buddies and logo:
// a thin icon rail on the left (Chat / Library / Planning / Marketplace / Usage,
// a "..." menu with Dashboard, Library, Planning, Workflows, Marketplace and
// Usage that can be pinned to the rail, profile circle at the bottom), and next
// to it the coworkers list: search + new on top, big buddy tiles (Main + the
// first coworkers, the chosen one on a card), coworker rows with a small status
// line, and at the bottom the profile name + Connect apps button.
// Phone: the rail + list live in the drawer behind the chat (the chat page
// slides right to uncover them, see .vs-stage in workspace.css), chat full width.
// Tablet / PC: rail + list are a normal column beside the chat.

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Archive, CalendarCheck2, ChevronRight, CircleHelp, CreditCard, FolderInput, Gauge,
  Inbox, LayoutDashboard, LayoutGrid, LibraryBig, LogOut, Menu, MessageCircle,
  MoreHorizontal, Pencil, Pin, Plug, Plus, PlusSquare, Search, Settings, Smartphone,
  GripVertical, SquarePen, Store, Users, Workflow, Zap, type LucideIcon,
} from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import VenusDiveLogo from "@/components/VenusDiveLogo";
import "@/components/dashboard/workspace.css";
import { byRecent, lastActivity, type Chat } from "@/lib/chats";
import { PRESET_AGENTS } from "@/lib/bots";
import { avatarFor, setActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import { closeDrawer, openDrawer, useDashFlag, useDrawer, useSidebarHidden } from "@/lib/mobile-ui";
import { isWorkspaceView, setWorkspaceView, useWorkspaceView } from "@/lib/workspace-view";
import InboxPanel from "@/components/dashboard/InboxPanel";
import ArtifactsHub from "@/components/artifacts/ArtifactsHub";
import type { SettingsSection } from "@/components/dashboard/SettingsModal";
import { useInbox } from "@/lib/inbox";
import { useBrief } from "@/components/BriefCenter";
import { useShortcuts } from "@/lib/shortcuts";
import { cleanWsName, useWorkspaces, wsOf } from "@/lib/workspaces";
import { shownName, useProfile } from "@/lib/profile";
import { isMainChat } from "@/lib/main-chat";
import { registerBackHandler } from "@/lib/back-stack";
import GroupCluster from "@/components/dashboard/GroupCluster";
import { GROUP_MAX, GROUP_MIN, groupStatusLine, isGroupChat } from "@/lib/agent-group-core";
import { DRAG_HOLD_MS, dragCancel, dragMove, dragTick, dragUp, startDragSession, type DragSession } from "@/lib/group-drag-core";

/* ---------------- the rail ---------------- */

type RailItem = { key: string; label: string; href: string; Icon: LucideIcon };

/** Rail order. Chat is always on the rail; the rest appear when pinned (see the "..." menu). */
const RAIL_ITEMS: RailItem[] = [
  { key: "chat", label: "Chat", href: "/dashboard", Icon: MessageCircle },
  { key: "home", label: "Dashboard", href: "/home", Icon: LayoutDashboard },
  { key: "library", label: "Library", href: "/library", Icon: LibraryBig },
  { key: "planning", label: "Planning", href: "/planning", Icon: CalendarCheck2 },
  { key: "workflows", label: "Workflows", href: "/workflows", Icon: Workflow },
  { key: "marketplace", label: "Marketplace", href: "/marketplace", Icon: Store },
  { key: "usage", label: "Usage", href: "/usage", Icon: Gauge },
];
/** What the "..." menu lists (Chat is already on the rail). */
const MORE_ITEMS = RAIL_ITEMS.filter((i) => i.key !== "chat");
const DEFAULT_PINS = ["library", "planning", "marketplace", "usage"];
const PINS_KEY = "av:rail-pins";

/* ---------------- small helpers ---------------- */

function ago(at: number): string {
  if (!at) return "";
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The small status line under a coworker's name. */
function statusLine(chat: Chat, live: boolean, unread: boolean): string {
  if (live) return "Working now…";
  if (unread) return "New reply";
  const role = PRESET_AGENTS.find((a) => a.name === chat.agentName)?.role;
  if (role) return role;
  const at = lastActivity(chat);
  return at ? `Active ${ago(at)}` : "Ready when you are";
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
  onMainChat,
  onMergeChats,
  onCreateGroup,
  groupStatus,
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
  /** open (or create) the Main chat: the personal agent (works alone until grouped) */
  onMainChat: () => void;
  /** drag a buddy onto another buddy/group: make or grow a group */
  onMergeChats: (dragId: string, targetId: string) => void;
  /** New Group picker: 2-6 agents */
  onCreateGroup: (memberIds: string[], name: string) => void;
  /** live per-member status inside each group, for the one-line status */
  groupStatus?: Record<string, Record<string, string>>;
  /** chats still loading: show skeletons, never "No coworkers yet" */
  loading?: boolean;
}) {
  const [inboxOpen, setInboxOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [spaceForm, setSpaceForm] = useState(false);
  const [wsNew, setWsNew] = useState("");
  const [wsRename, setWsRename] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [profileMenu, setProfileMenu] = useState<null | "rail" | "list">(null);
  const [pins, setPins] = useState<string[]>(DEFAULT_PINS);
  // archived coworkers are not in the sidebar, the inbox or the workspace counts
  const chats = useMemo(() => allChats.filter((c) => !c.archived && !isMainChat(c)), [allChats]);
  const mainChat = useMemo(() => allChats.find((c) => !c.archived && isMainChat(c)), [allChats]);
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
  // phone back button closes the drawer first, like a real app
  useEffect(() => { if (!drawer) return; return registerBackHandler(closeDrawer); }, [drawer]);
  const sidebarHidden = useSidebarHidden();
  const router = useRouter();
  const pathname = usePathname() ?? "/dashboard";
  const touchX = useRef<number | null>(null);
  const busy = useAnyActivity();
  useAvatarStore();
  useDashFlag();

  /* ---- drag a buddy onto another buddy = group (Prince, 21 Dec) ----
     Rebuilt after it failed on every device. Killers found: touch scrolling
     stole the gesture (pointercancel), the buddy picture started a native
     image drag on PC, and the drop was read inside a state updater.
     Now: rules live in lib/group-drag-core (tested with simulated pointer
     sequences); PC click-drags directly, touch holds ~0.3s to lift (or drags
     the grip handle at once); the clone moves by transform via ref (no
     re-render per move); the drop is read from refs, never from an updater. */
  const [drag, setDrag] = useState<{ chat: Chat; targetId: string | null } | null>(null);
  const [groupPicker, setGroupPicker] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const dragRef = useRef<{ chat: Chat; session: DragSession; targetId: string | null; cleanup: () => void } | null>(null);
  const cloneRef = useRef<HTMLDivElement | null>(null);
  const suppressClickUntil = useRef(0);
  const membersOf = (chat: Chat): Chat[] =>
    isGroupChat(chat) ? (chat.groupMembers ?? []).map((id) => allChats.find((c) => c.id === id)).filter((c): c is Chat => Boolean(c)) : [];
  const agentChats = useMemo(() => allChats.filter((c) => !c.archived && !isGroupChat(c)), [allChats]);

  const placeClone = (x: number, y: number) => {
    const el = cloneRef.current;
    if (el) el.style.transform = `translate(${x}px, ${y}px) translate(-50%,-72%) scale(1.06)`;
  };
  const finishDrag = (drop: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    d.cleanup();
    document.body.classList.remove("grp-dragging");
    const targetId = d.targetId;
    setDrag(null);
    if (drop && targetId && targetId !== d.chat.id) {
      suppressClickUntil.current = Date.now() + 400;
      try { navigator.vibrate?.(18); } catch { /* no haptic here */ }
      onMergeChats(d.chat.id, targetId);
    } else if (d.session.active) suppressClickUntil.current = Date.now() + 250;
  };
  const beginDrag = (e: React.PointerEvent, chat: Chat) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (dragRef.current) return;
    const fromGrip = Boolean((e.target as HTMLElement).closest?.("[data-grip]"));
    const session = startDragSession({ pointerType: e.pointerType, fromGrip, x: e.clientX, y: e.clientY, now: performance.now() });
    const row = e.currentTarget as HTMLElement;
    try { row.setPointerCapture(e.pointerId); } catch { /* capture is a bonus, window listeners still work */ }
    let timer = 0;
    const state: { chat: Chat; session: DragSession; targetId: string | null; cleanup: () => void } = { chat, session, targetId: null, cleanup: () => {} };
    dragRef.current = state;
    const activate = (x: number, y: number) => {
      try { navigator.vibrate?.(12); } catch { /* no haptic here */ }
      document.body.classList.add("grp-dragging");
      setDrag({ chat, targetId: null });
      requestAnimationFrame(() => placeClone(x, y));
    };
    const trackTarget = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest?.("[data-drop-id]") as HTMLElement | null;
      const targetId = el?.dataset.dropId && el.dataset.dropId !== chat.id ? el.dataset.dropId : null;
      if (targetId !== state.targetId) {
        state.targetId = targetId;
        setDrag({ chat, targetId });
      }
      // gentle auto-scroll so a buddy below the fold is reachable
      const scroller = row.closest(".vs-panel-scroll") as HTMLElement | null;
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (y < r.top + 56) scroller.scrollTop -= 10;
        else if (y > r.bottom - 56) scroller.scrollTop += 10;
      }
    };
    const move = (ev: PointerEvent) => {
      if (dragRef.current !== state || ev.pointerId !== e.pointerId) return;
      const a = dragMove(session, ev.clientX, ev.clientY, performance.now());
      if (a.type === "activate") { ev.preventDefault(); activate(a.x, a.y); trackTarget(a.x, a.y); }
      else if (a.type === "move") { ev.preventDefault(); placeClone(a.x, a.y); trackTarget(a.x, a.y); }
      else if (a.type === "cancel") finishDrag(false);
    };
    // Once lifted, the list must not scroll under the finger. Non-passive
    // touchmove is the only reliable brake on iOS/Android webviews.
    const touchMove = (ev: TouchEvent) => { if (session.active) ev.preventDefault(); };
    const up = (ev: PointerEvent) => {
      if (dragRef.current !== state || ev.pointerId !== e.pointerId) return;
      const a = dragUp(session, ev.clientX, ev.clientY);
      if (a.type === "drop") { trackTarget(a.x, a.y); finishDrag(true); }
      else finishDrag(false);
    };
    const cancel = (ev: PointerEvent) => {
      if (dragRef.current !== state || ev.pointerId !== e.pointerId) return;
      dragCancel(session, "os");
      finishDrag(false); // OS gesture takeover must never drop
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && session.active) { dragCancel(session, "escape"); finishDrag(false); }
    };
    const noNativeDrag = (ev: Event) => ev.preventDefault();
    state.cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("touchmove", touchMove);
      window.removeEventListener("dragstart", noNativeDrag);
    };
    if (e.pointerType !== "mouse" && !fromGrip) {
      timer = window.setTimeout(() => {
        if (dragRef.current !== state) return;
        const a = dragTick(session, performance.now());
        if (a.type === "activate") { activate(a.x, a.y); trackTarget(a.x, a.y); }
      }, DRAG_HOLD_MS);
    }
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("touchmove", touchMove, { passive: false });
    window.addEventListener("dragstart", noNativeDrag);
  };
  // never leave listeners or the dragging class behind
  useEffect(() => () => { dragRef.current?.cleanup(); document.body.classList.remove("grp-dragging"); }, []);
  const clickGuard = () => Date.now() < suppressClickUntil.current;

  // pinned rail items, remembered on this device
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? "null") as unknown;
      if (Array.isArray(raw)) setPins(raw.filter((k): k is string => typeof k === "string" && MORE_ITEMS.some((i) => i.key === k)));
    } catch { /* private mode: the default pins it is */ }
  }, []);
  const togglePin = (key: string) => {
    setPins((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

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
  const closeMenus = () => { setMoreOpen(false); setProfileMenu(null); };
  const go = (fn: () => void) => () => { closeMenus(); closeDrawer(); fn(); };

  // Escape closes whichever menu is open
  useEffect(() => {
    if (!moreOpen && !profileMenu) return;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") closeMenus(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [moreOpen, profileMenu]);

  const view = useWorkspaceView();
  const navigate = (href: string) => {
    closeMenus();
    closeDrawer();
    // Side buttons swap the right side of THIS workspace; no new page/tab,
    // and the chat stays mounted underneath exactly as it was left.
    const key = href.replace("/", "") || "chat";
    if (key === "dashboard") setWorkspaceView("chat");
    else if (isWorkspaceView(key)) setWorkspaceView(key);
    else router.push(href); // a real page (plans, docs…): go there, never blank the workspace
  };

  // Venus Dive is PC-only: inside the desktop app the bridge opens the
  // overlay on this PC; on the web (or if the bridge fails) the page shows
  // the landing page shows the demo + download.
  const startVenusDive = () => {
    closeMenus();
    closeDrawer();
    const bridge = (window as unknown as { venusDesktop?: { startDive?: () => unknown } }).venusDesktop;
    if (typeof bridge?.startDive === "function") {
      try {
        const started = bridge.startDive();
        if (started && typeof (started as Promise<unknown>).catch === "function") {
          (started as Promise<unknown>).catch(() => { window.location.href = "https://www.agenticvnus.xyz/venus-dive"; });
        }
        return;
      } catch { /* fall through to the page */ }
    }
    window.location.href = "https://www.agenticvnus.xyz/venus-dive";
  };

  const railItems = RAIL_ITEMS.filter((i) => i.key === "chat" || pins.includes(i.key));
  const isOn = (item: RailItem) => view === item.key;

  // big tiles on top: Main + the first coworkers; the open coworker always
  // gets a tile so the chosen card is visible even when it is further down
  const tileChats = useMemo(() => {
    const first = shown.slice(0, 3);
    const active = shown.find((c) => c.id === activeId);
    if (active && !first.some((c) => c.id === active.id)) first[2] = active;
    return first;
  }, [shown, activeId]);

  const initial = (label.trim()[0] ?? "A").toUpperCase();

  /* The profile menu: every row goes to a real page or modal.
     Upgrade plan → the signed-in plans page · name → Settings → Account ·
     Billing → Settings → Plans (manage / renew / cancel) · Get app →
     Settings → Devices (downloads) · Support → Docs · Settings · Log out. */
  const profileMenuEl = (anchor: "rail" | "list") => (
    <div role="menu" aria-label="Profile" className={`vs-menu vs-menu-profile ${anchor === "rail" ? "from-rail" : "from-list"}`}>
      <button type="button" role="menuitem" className="vs-menu-item vs-menu-upgrade press" onClick={() => navigate("/choose-plan")}>
        <span className="vs-menu-ic"><Zap size={18} /></span>
        <span className="vs-menu-text"><b>Upgrade plan</b><small>More cloud computer time</small></span>
        <ChevronRight size={16} className="vs-menu-chev" />
      </button>
      <button type="button" role="menuitem" className="vs-menu-item press" onClick={go(() => onOpenSettings("account"))}>
        <span className="vs-avatar" aria-hidden="true">{initial}</span>
        <span className="vs-menu-text"><b title={label}>{label}</b><small>Your account</small></span>
        <ChevronRight size={16} className="vs-menu-chev" />
      </button>
      <hr className="vs-menu-rule" />
      <button type="button" role="menuitem" className="vs-menu-item press" onClick={go(() => onOpenSettings("plans"))}>
        <span className="vs-menu-ic"><CreditCard size={18} /></span>
        <span className="vs-menu-text"><b>Billing</b></span>
      </button>
      <button type="button" role="menuitem" className="vs-menu-item press" onClick={go(() => onOpenSettings("downloads"))}>
        <span className="vs-menu-ic"><Smartphone size={18} /></span>
        <span className="vs-menu-text"><b>Get app</b></span>
      </button>
      <button type="button" role="menuitem" className="vs-menu-item press" onClick={() => { closeMenus(); closeDrawer(); window.open("https://www.agenticvnus.xyz/docs", "_blank", "noopener"); }}>
        <span className="vs-menu-ic"><CircleHelp size={18} /></span>
        <span className="vs-menu-text"><b>Support</b></span>
      </button>
      <button type="button" role="menuitem" className="vs-menu-item press" onClick={go(() => onOpenSettings("general"))}>
        <span className="vs-menu-ic"><Settings size={18} /></span>
        <span className="vs-menu-text"><b>Settings</b></span>
      </button>
      <hr className="vs-menu-rule" />
      <button type="button" role="menuitem" className="vs-menu-item vs-menu-danger press" onClick={go(onSignOut)}>
        <span className="vs-menu-ic"><LogOut size={18} /></span>
        <span className="vs-menu-text"><b>Log out</b></span>
      </button>
    </div>
  );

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

      {/* The rail + list sit BEHIND the chat. On a phone the chat page slides to the right to uncover them (see .vs-stage in workspace.css). */}
      <div
        data-open={drawer ? "true" : "false"}
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (!dragRef.current?.session.active && touchX.current !== null && touchX.current - e.changedTouches[0].clientX > 70) closeDrawer();
          touchX.current = null;
        }}
        className={`vs-shell ${sidebarHidden ? "md:hidden" : ""}`}
      >
        {/* click-away layer for the rail / profile menus */}
        {(moreOpen || profileMenu) && (
          <button type="button" aria-hidden="true" tabIndex={-1} className="vs-menu-backdrop" onClick={closeMenus} />
        )}

        {/* ---------- thin icon rail ---------- */}
        <nav className="vs-rail" aria-label="AgenticVenus">
          <button type="button" onClick={() => navigate("/home")} aria-label="Dashboard" data-tip="Dashboard" className="vs-rail-logo press">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" width={34} height={34} />
          </button>

          {railItems.map((item) => {
            const on = isOn(item);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.href)}
                aria-label={item.label}
                aria-current={on ? "page" : undefined}
                data-tip={item.label}
                className={`vs-rail-btn press ${on ? "on" : ""}`}
              >
                <item.Icon size={21} strokeWidth={on ? 2.2 : 1.9} />
                {item.key === "chat" && inboxCount > 0 && <span className="vs-rail-badge">{inboxCount > 9 ? "9+" : inboxCount}</span>}
              </button>
            );
          })}

          <div className="vs-rail-more">
            <button
              type="button"
              onClick={() => { setProfileMenu(null); setMoreOpen((v) => !v); }}
              aria-label="More sections"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              data-tip="More"
              className={`vs-rail-btn press ${moreOpen ? "on" : ""}`}
            >
              <MoreHorizontal size={21} />
            </button>
            {moreOpen && (
              <div role="menu" aria-label="Sections" className="vs-menu vs-menu-more">
                {MORE_ITEMS.map((item) => {
                  const pinned = pins.includes(item.key);
                  const on = isOn(item);
                  return (
                    <div key={item.key} className={`vs-menu-row ${on ? "on" : ""}`}>
                      <button type="button" role="menuitem" className="vs-menu-item press" onClick={() => navigate(item.href)} aria-current={on ? "page" : undefined}>
                        <span className="vs-menu-ic"><item.Icon size={18} /></span>
                        <span className="vs-menu-text"><b>{item.label}</b></span>
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePin(item.key)}
                        aria-pressed={pinned}
                        aria-label={pinned ? `Unpin ${item.label} from the rail` : `Pin ${item.label} to the rail`}
                        title={pinned ? "Unpin from rail" : "Pin to rail"}
                        className={`vs-pin press ${pinned ? "on" : ""}`}
                      >
                        <Pin size={15} fill={pinned ? "currentColor" : "none"} />
                      </button>
                    </div>
                  );
                })}
                <p className="vs-menu-hint">Pin a section to keep it on the rail.</p>
              </div>
            )}
          </div>

          <div className="vs-rail-spacer" />

          <button type="button" onClick={startVenusDive} aria-label="Venus Dive — give a command and watch it work on this PC" data-tip="Venus Dive" className="vs-rail-btn press">
            <VenusDiveLogo size={25} />
            <span className="vs-rail-pc">PC</span>
          </button>
          <button type="button" onClick={go(() => setHubOpen(true))} aria-label="Artifacts" data-tip="Artifacts" className="vs-rail-btn press">
            <LayoutGrid size={21} strokeWidth={1.9} />
          </button>

          <div className="vs-rail-profile">
            <button
              type="button"
              onClick={() => { setMoreOpen(false); setProfileMenu((v) => (v === "rail" ? null : "rail")); }}
              aria-label={`Profile — ${label}`}
              aria-haspopup="menu"
              aria-expanded={profileMenu === "rail"}
              data-tip={label}
              className="vs-avatar vs-avatar-rail press"
            >
              {initial}
            </button>
            {profileMenu === "rail" && profileMenuEl("rail")}
          </div>
        </nav>

        {/* ---------- coworkers list ---------- */}
        <aside className="vs-panel">
          <div className="vs-panel-head">
            <label className="vs-find">
              <Search size={16} className="shrink-0" />
              <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search chats and messages" />
              {q && (
                <button type="button" aria-label="Clear search" className="vs-find-clear press" onClick={() => { setQ(""); searchRef.current?.focus(); }}>×</button>
              )}
            </label>
            <button type="button" aria-label="New chat" title="New chat" onClick={go(onNewChat)} className="vs-newchat press">
              <SquarePen size={19} />
            </button>
          </div>

          <div className="vs-panel-scroll">
            {/* big buddy tiles: Main + the first coworkers */}
            {!needle && (
              <div className="vs-tiles" role="list" aria-label="Main and first coworkers">
                <button type="button" data-drop-id={mainChat?.id} onPointerDown={mainChat ? (e) => beginDrag(e, mainChat) : undefined} onDragStart={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()} draggable={false} onClick={() => { if (clickGuard()) return; go(() => { setWorkspaceView("chat"); onMainChat(); })(); }} aria-current={isMain ? "true" : undefined} className={`vs-tile press ${isMain ? "on" : ""} ${drag?.targetId && drag.targetId === mainChat?.id ? "grp-drop-on" : ""}`} title="Main — your personal agent. Drag a buddy onto Main to make a group">
                  <span className="vs-tile-buddy">
                    <BotAvatar color={avatarFor(mainChat?.id, mainChat?.agentColor ?? "bd.cw-orb:#7c6cff")} size={48} working={busy && isMain} animate={isMain ? true : "hover"} />
                    {inboxCount > 0 && !isMain && <i className="vs-tile-dot" />}
                  </span>
                  <span className="vs-tile-name">Main</span>
                </button>
                {tileChats.map((chat) => {
                  const active = chat.id === activeId;
                  const live = busy && active;
                  const unread = !live && inbox.unread(chat.id);
                  return (
                    <button key={chat.id} type="button" data-drop-id={chat.id} onPointerDown={(e) => beginDrag(e, chat)} onDragStart={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()} draggable={false} onClick={() => { if (clickGuard()) return; setWorkspaceView("chat"); onSelect(chat.id); closeDrawer(); }} aria-current={active ? "true" : undefined} className={`vs-tile press ${active ? "on" : ""} ${drag?.targetId === chat.id ? "grp-drop-on" : ""} ${drag?.chat.id === chat.id ? "grp-drag-src" : ""}`} title={`${chat.agentName} — drag onto another buddy to make a group`}>
                      <span className="vs-tile-buddy">
                        {isGroupChat(chat)
                          ? <GroupCluster members={membersOf(chat).map((m) => ({ id: m.id, color: avatarFor(m.id, m.agentColor) }))} size={48} />
                          : <BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={48} working={live} animate={active ? true : "hover"} />}
                        {(live || unread) && <i className={`vs-tile-dot ${live ? "live" : ""}`} />}
                      </span>
                      <span className="vs-tile-name">{chat.agentName}</span>
                    </button>
                  );
                })}
                {tileChats.length < 3 && (
                  <button type="button" onClick={go(onNewChat)} className="vs-tile vs-tile-new press" title="New coworker">
                    <span className="vs-tile-plus"><Plus size={22} /></span>
                    <span className="vs-tile-name">New</span>
                  </button>
                )}
              </div>
            )}

            <div className="vs-cap-row">
              <p className="vs-cap">{needle ? "Results" : "Coworkers"}</p>
              <button type="button" onClick={() => { setPicked([]); setGroupName(""); setGroupPicker(true); }} aria-label="New group" title="New group (or drag a buddy onto another buddy)" className="vs-inbox-btn press">
                <Users size={17} />
              </button>
              <button type="button" onClick={() => setInboxOpen(true)} aria-label={inboxCount > 0 ? `Inbox, ${inboxCount} unread` : "Inbox"} title="Inbox" className="vs-inbox-btn press">
                <Inbox size={17} />
                {inboxCount > 0 && <span className="vs-inbox-badge">{inboxCount > 9 ? "9+" : inboxCount}</span>}
              </button>
            </div>

            {!needle && agentChats.length >= 2 && <p className="grp-hint">Hold a buddy — or drag its grip — onto another buddy to create a group</p>}
            <nav key={drawer ? "open" : "closed"} className="vs-chats" aria-label="Coworkers">
              {loading && chats.length === 0 && (
                <div aria-label="Loading coworkers" role="status" className="space-y-2 px-1 pt-1">
                  {[0, 1, 2].map((n) => (<div key={n} className="vs-skel" style={{ width: `${88 - n * 14}%` }} />))}
                </div>
              )}
              {!loading && chats.length === 0 && <p className="vs-empty">No coworkers yet. Tap the pen to add one.</p>}
              {chats.length > 0 && shown.length === 0 && (
                <p className="vs-empty">{needle ? <>Nothing matches “{q}”.</> : "No coworkers in this space yet."}</p>
              )}
              {shown.map((chat) => {
                const active = chat.id === activeId;
                const live = busy && active;
                const unread = !live && inbox.unread(chat.id);
                const group = isGroupChat(chat);
                const members = group ? membersOf(chat) : [];
                const gStatus = group ? groupStatus?.[chat.id] : undefined;
                const anyWorking = group && members.some((m) => gStatus?.[m.id] === "working" || gStatus?.[m.id] === "thinking");
                return (
                  <div key={chat.id} className="group relative">
                    <button type="button" data-drop-id={chat.id} onPointerDown={(e) => beginDrag(e, chat)} onDragStart={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()} draggable={false} onClick={() => { if (clickGuard()) return; setWorkspaceView("chat"); onSelect(chat.id); closeDrawer(); }} aria-current={active ? "true" : undefined} className={`vs-chat press ${active ? "on" : ""} ${drag?.targetId === chat.id ? "grp-drop-on" : ""} ${drag?.chat.id === chat.id ? "grp-drag-src" : ""}`} title={group ? `${chat.agentName} (group)` : `${chat.agentName} — hold and drag onto another buddy to make a group`}>
                      <span className="vs-buddy">{group
                        ? <GroupCluster members={members.map((m) => ({ id: m.id, color: avatarFor(m.id, m.agentColor) }))} size={40} workingIds={new Set(members.filter((m) => gStatus?.[m.id] === "working").map((m) => m.id))} />
                        : <BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={40} working={live} animate={active ? true : "hover"} />}</span>
                      <span className="vs-chat-text">
                        <span className="vs-chat-name" title={chat.agentName}>{chat.agentName}</span>
                        <span className={`vs-chat-status ${live || anyWorking ? "live" : unread ? "unread" : ""}`}>{group ? groupStatusLine(members.map((m) => ({ id: m.id, name: m.agentName })), gStatus) : statusLine(chat, live, unread)}</span>
                      </span>
                      {live && <i className="vs-dot live" />}
                      {unread && <i className="vs-dot" />}
                      <span className="grp-grip" data-grip title="Drag onto another buddy to create a group" aria-hidden><GripVertical size={16} /></span>
                    </button>
                    {!group && <button
                      type="button"
                      onClick={() => onArchive(chat.id)}
                      aria-label={`Archive ${chat.agentName}`}
                      title="Archive (Settings → Archived brings it back)"
                      className="vs-arch"
                    >
                      <Archive size={14} />
                    </button>}
                  </div>
                );
              })}
            </nav>

            {/* spaces = workspaces */}
            {!needle && (
              <>
                <p className="vs-cap vs-cap-spaces">Spaces</p>
                <div className="vs-list">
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
                      <span className="vs-glyph"><PlusSquare size={19} /></span>
                      <span className="vs-text">Create a space</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* bottom: profile name + Connect apps */}
          <div className="vs-panel-foot">
            <button
              type="button"
              onClick={() => { setMoreOpen(false); setProfileMenu((v) => (v === "list" ? null : "list")); }}
              aria-haspopup="menu"
              aria-expanded={profileMenu === "list"}
              className="vs-profile press"
            >
              <span className="vs-avatar" aria-hidden="true">{initial}</span>
              <span className="vs-profile-text">
                <b title={label}>{label}</b>
                <small>Profile &amp; plan</small>
              </span>
              <ChevronRight size={16} className="vs-menu-chev" />
            </button>
            <button type="button" onClick={() => navigate("/connectors")} className="vs-connect press">
              <Plug size={17} /> Connect apps
            </button>
            {profileMenu === "list" && profileMenuEl("list")}
          </div>
        </aside>
      </div>

      {drag && (
        <div ref={cloneRef} className="grp-drag-clone" aria-hidden>
          {isGroupChat(drag.chat)
            ? <GroupCluster members={membersOf(drag.chat).map((m) => ({ id: m.id, color: avatarFor(m.id, m.agentColor) }))} size={56} />
            : <BotAvatar color={avatarFor(drag.chat.id, drag.chat.agentColor)} size={56} working />}
          <span>{drag.targetId ? (isGroupChat(allChats.find((c) => c.id === drag.targetId) ?? drag.chat) && !isGroupChat(drag.chat) ? "Drop to add to the group" : "Drop to create a group") : drag.chat.agentName}</span>
        </div>
      )}

      {groupPicker && (
        <div className="grp-sheet-backdrop" onClick={() => setGroupPicker(false)} role="presentation">
          <div className="grp-sheet" role="dialog" aria-label="New group" onClick={(e) => e.stopPropagation()}>
            <div className="grp-sheet-head">
              <span className="grp-picker-ic"><Users size={22} /></span>
              <div className="min-w-0 flex-1">
                <div className="grp-sheet-title">New group</div>
                <div className="grp-sheet-sub">Choose {GROUP_MIN}-{GROUP_MAX} agents — each agent works with its own browser</div>
              </div>
              <button type="button" className="vw-orb press" onClick={() => setGroupPicker(false)} aria-label="Close">×</button>
            </div>
            <label className="grp-field">
              <span>Group name (optional)</span>
              <input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={60} placeholder="Marketing Team" aria-label="Group name" />
            </label>
            <div className="grp-members">
              {agentChats.map((a) => {
                const on = picked.includes(a.id);
                return (
                  <button key={a.id} type="button" aria-pressed={on} className={`grp-member-row press ${on ? "grp-picked" : ""}`}
                    onClick={() => setPicked((prev) => on ? prev.filter((x) => x !== a.id) : prev.length >= GROUP_MAX ? prev : [...prev, a.id])}>
                    <BotAvatar color={avatarFor(a.id, a.agentColor)} size={38} />
                    <span className="min-w-0 flex-1 text-left"><b>{a.agentName}</b><small>{on ? "In the group" : "Add to group"}</small></span>
                    <span className={`grp-check ${on ? "on" : ""}`}>{on ? "✓" : ""}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="grp-btn grp-btn-main" disabled={picked.length < GROUP_MIN}
              onClick={() => { onCreateGroup(picked, groupName.trim()); setGroupPicker(false); closeDrawer(); }}>
              Create group ({picked.length})
            </button>
          </div>
        </div>
      )}

      <InboxPanel
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        items={inbox.items}
        brief={brief}
        onOpenChat={(id) => { inbox.mark([id]); setInboxOpen(false); setWorkspaceView("chat"); onSelect(id); }}
        onMarkAll={inbox.markAll}
      />
      <ArtifactsHub open={hubOpen} onClose={() => setHubOpen(false)} chats={chats} onOpenChat={(id) => { setWorkspaceView("chat"); onSelect(id); }} />
    </>
  );
}
