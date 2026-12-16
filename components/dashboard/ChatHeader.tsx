"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  Brain,
  Clock,
  KeyRound,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Globe,
  MapPin,
  MoreHorizontal,
  Plug,
  User,
  Users,
} from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import PaymentApprovals from "@/components/dashboard/PaymentApprovals";
import ToolsMenu, { type ToolGroup, type ToolItem, type ToolTone } from "@/components/dashboard/ToolsMenu";
import ArtifactsPanel from "@/components/artifacts/ArtifactsPanel";
import GlassSheet from "@/components/ui/GlassSheet";
import { avatarFor, getActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import type { AvatarColor } from "@/lib/bots";
import { openDrawer, useDashFlag, useIsMobile } from "@/lib/mobile-ui";

type Def = {
  key: string;
  label: string;
  hint: string;
  tone: ToolTone;
  icon: (size: number) => React.ReactNode;
  onClick: () => void;
  active?: boolean;
  dot?: boolean;
  words?: string;
  /** only shown on a computer */
  desktopOnly?: boolean;
};

/** The solid round header button from the reference photo (two lines on the left, three dots on the right). */
const roundBtn =
  "press pointer-events-auto relative z-10 flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,rgb(var(--c-ink))_22%,rgb(var(--c-bg)))] text-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold";

/**
 * Chat workspace header, like the reference photo:
 * two lines on the left (opens the chats), the buddy in the centre with its
 * name in a pill underneath, and three dots on the right holding the browser
 * and every other tool button. Same layout on phone and computer.
 */
export default function ChatHeader({
  name,
  color,
  focusMode,
  onToggleFocus,
  onIdentity,
  onSkills,
  onRuns,
  onVpassword,
  onConnectors,
  hasConnectors,
  onRoutines,
  hasRoutines,
  onTeam,
  teamOpen,
  teamRunning,
  onPc,
  pcOpen,
  hasComputer,
  pcPaused,
}: {
  name: string;
  color: AvatarColor;
  focusMode: boolean;
  onToggleFocus: () => void;
  onIdentity: () => void;
  onSkills: () => void;
  onRuns: () => void;
  onVpassword: () => void;
  onConnectors: () => void;
  hasConnectors: boolean;
  onRoutines: () => void;
  hasRoutines: boolean;
  onTeam: () => void;
  teamOpen: boolean;
  teamRunning: boolean;
  onPc: () => void;
  pcOpen: boolean;
  hasComputer: boolean;
  pcPaused: boolean;
}) {
  const busy = useAnyActivity();
  useAvatarStore();
  useDashFlag();
  const mobile = useIsMobile();
  const router = useRouter();
  const shown = avatarFor(getActiveChat(), color);
  const working = busy || teamRunning;

  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  useEffect(() => {
    const on = () => setArtifactsOpen(true);
    window.addEventListener("venus:open-artifacts", on);
    return () => window.removeEventListener("venus:open-artifacts", on);
  }, []);

  // the popover closes on an outside tap and on Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [menuOpen]);
  useEffect(() => { if (!mobile) setSheet(false); else setMenuOpen(false); }, [mobile]);

  const pcHint = !hasComputer ? "Not opened yet" : pcPaused ? "Asleep · saved" : "On";
  const pcLabel = !hasComputer ? "Browser (not opened yet)" : pcPaused ? "Browser (asleep · saved)" : "Browser";

  const defs: Def[] = [
    { key: "pc", label: pcLabel, hint: pcHint, tone: "teal", icon: (s) => <Globe size={s} />, onClick: onPc, active: pcOpen, dot: hasComputer && !pcPaused, words: "browser computer pc browser screen" },
    { key: "team", label: "Team", hint: teamRunning ? "Working" : "Add teammates", tone: "violet", icon: (s) => <Users size={s} />, onClick: onTeam, active: teamOpen, dot: teamRunning, words: "agents members" },
    { key: "routines", label: "Routines", hint: hasRoutines ? "Active" : "Schedule tasks", tone: "gold", icon: (s) => <Clock size={s} />, onClick: onRoutines, dot: hasRoutines, words: "schedule repeat" },
    { key: "autopilot", label: "Autopilot", hint: "Proposals, meetings, team", tone: "gold", icon: (s) => <Bell size={s} />, onClick: () => window.dispatchEvent(new Event("venus:open-autopilot")), words: "proposals suggestions meetings notetaker workspace" },
    { key: "runs", label: "Runs", hint: "Background tasks", tone: "sky", icon: (s) => <Activity size={s} />, onClick: onRuns, words: "missions jobs" },
    { key: "vmaps", label: "Vmaps", hint: "Maps & leads", tone: "teal", icon: (s) => <MapPin size={s} />, onClick: () => router.push("/vmaps"), words: "map leads places" },
    { key: "artifacts", label: "Artifacts", hint: "Pages, apps, slides, videos", tone: "teal", icon: (s) => <LayoutDashboard size={s} />, onClick: () => setArtifactsOpen(true), active: artifactsOpen, words: "artifacts apps website video slides presentation code documents" },
    { key: "skills", label: "Memory & Skills", hint: "What it knows", tone: "gold", icon: (s) => <Brain size={s} />, onClick: onSkills, words: "brain memory skills" },
    { key: "connectors", label: "Connectors", hint: hasConnectors ? "Connected" : "Link your tools", tone: "teal", icon: (s) => <Plug size={s} />, onClick: onConnectors, dot: hasConnectors, words: "gmail github shopify mcp" },
    { key: "vpassword", label: "vPassword", hint: "Logins & cards vault", tone: "sky", icon: (s) => <KeyRound size={s} />, onClick: onVpassword, words: "password card vault login" },
    { key: "profile", label: "Profile & email", hint: "Avatar, role, inbox", tone: "gold", icon: (s) => <User size={s} />, onClick: onIdentity, words: "identity avatar" },
    {
      key: "focus",
      label: focusMode ? "Exit focus mode" : "Focus mode",
      hint: focusMode ? "Show the chat list again" : "Hide the chat list",
      tone: "coral",
      icon: (s) => (focusMode ? <Minimize2 size={s} /> : <Maximize2 size={s} />),
      onClick: onToggleFocus,
      active: focusMode,
      desktopOnly: true,
    },
  ];

  const byKey = new Map(defs.map((d) => [d.key, d]));
  const toItem = (d: Def): ToolItem => ({ key: d.key, label: d.label, hint: d.hint, tone: d.tone, icon: d.icon(18), onClick: d.onClick, dot: d.dot, active: d.active, words: d.words });
  const groupOf = (title: string, keys: string[]): ToolGroup => ({
    title,
    items: keys
      .map((k) => byKey.get(k))
      .filter((d): d is Def => Boolean(d) && (!d!.desktopOnly || !mobile))
      .map(toItem),
  });
  // the three dots hold everything: the browser first, then every other button
  const groups: ToolGroup[] = [
    groupOf("Work", ["pc", "team", "routines", "autopilot", "runs", "vmaps"]),
    groupOf("Create", ["artifacts"]),
    groupOf("Brain & access", ["skills", "connectors", "vpassword"]),
    groupOf("Agent", ["profile", "focus"]),
  ].filter((g) => g.items.length > 0);

  // pick a tool: the sheet / popover slides away first, then the tool opens
  const pick = (fn: () => void) => {
    setSheet(false);
    setMenuOpen(false);
    window.setTimeout(fn, mobile ? 170 : 0);
  };

  const chatsLabel = mobile ? "Chats" : focusMode ? "Show chats" : "Hide chats";

  return (
    <>
      <PaymentApprovals />
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex min-h-[calc(var(--sat)+6.5rem)] items-start justify-between gap-2 px-4 pb-2 pt-[calc(var(--sat)+0.75rem)] sm:px-6">
        {/* the chat scrolls underneath: a dark blurred gradient fades it out at the top, like the reference photo */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[calc(var(--sat)+8.75rem)] bg-gradient-to-b from-bg via-bg/85 to-transparent backdrop-blur-md [mask-image:linear-gradient(to_bottom,black_58%,transparent_100%)]"
        />
        {/* left: two lines — opens the chats (drawer on a phone, chat list on a computer) */}
        <button
          type="button"
          onClick={mobile ? openDrawer : onToggleFocus}
          aria-label={chatsLabel}
          title={chatsLabel}
          aria-expanded={mobile ? undefined : !focusMode}
          className={roundBtn}
        >
          <span aria-hidden="true" className="flex flex-col items-center gap-[6px]">
            <span className="block h-[3px] w-6 rounded-full bg-current" />
            <span className="block h-[3px] w-6 rounded-full bg-current" />
          </span>
        </button>

        {/* centre: the buddy, with its name in a pill underneath */}
        <button
          type="button"
          onClick={onIdentity}
          aria-label={`Open ${name}'s profile`}
          title={`${name} · profile`}
          className="press pointer-events-auto absolute left-1/2 top-[calc(var(--sat)+0.5rem)] z-10 flex max-w-[min(58vw,320px)] -translate-x-1/2 flex-col items-center rounded-[32px] px-2 pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
        >
          <span className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-black sm:h-[68px] sm:w-[68px]">
            <BotAvatar color={shown} size={mobile ? 84 : 88} working={working} />
          </span>
          <span className="-mt-3 flex max-w-full items-center rounded-full bg-[color-mix(in_srgb,rgb(var(--c-ink))_22%,rgb(var(--c-bg)))] px-5 py-1.5 text-[15px] font-medium leading-tight text-ink">
            <span className="truncate">{name}</span>
            <span className="sr-only">{working ? "working" : "online"}</span>
          </span>
        </button>

        {/* right: three dots — the browser and every other button live in here */}
        <div ref={menuRef} className="pointer-events-auto relative z-10 shrink-0">
          <button
            type="button"
            onClick={() => (mobile ? setSheet(true) : setMenuOpen((v) => !v))}
            aria-label="Browser and all tools"
            title="Browser and all tools"
            aria-haspopup="menu"
            aria-expanded={mobile ? sheet : menuOpen}
            className={`${roundBtn} ${menuOpen || sheet ? "ring-2 ring-gold" : ""}`}
          >
            <MoreHorizontal size={26} strokeWidth={2.4} />
          </button>

          {!mobile && menuOpen && (
            <div
              role="menu"
              className="cc-in absolute right-0 top-full z-50 mt-2 max-h-[min(78vh,640px)] w-[360px] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-3xl border border-line bg-panel p-3 shadow-2xl"
            >
              <ToolsMenu groups={groups} onPick={pick} compact />
            </div>
          )}
        </div>
      </header>

      <GlassSheet open={sheet} onClose={() => setSheet(false)} title="Tools">
        <ToolsMenu groups={groups} onPick={pick} />
      </GlassSheet>

      <ArtifactsPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} chatId={getActiveChat()} />
    </>
  );
}
