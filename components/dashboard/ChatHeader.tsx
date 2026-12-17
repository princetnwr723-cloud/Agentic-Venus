"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  Brain,
  Clock,
  KeyRound,
  LayoutDashboard,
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
import { openDrawer, toggleSidebar, useDashFlag, useIsMobile, useSidebarHidden } from "@/lib/mobile-ui";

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
};

export default function ChatHeader({
  name,
  color,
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
  const isMobile = useIsMobile();
  const sidebarHidden = useSidebarHidden();
  useAvatarStore();
  useDashFlag();
  const router = useRouter();
  const shown = avatarFor(getActiveChat(), color);
  const working = busy || teamRunning;

  const [sheet, setSheet] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  useEffect(() => {
    const on = () => setArtifactsOpen(true);
    window.addEventListener("venus:open-artifacts", on);
    return () => window.removeEventListener("venus:open-artifacts", on);
  }, []);
  const [aboutOpen, setAboutOpen] = useState(false);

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
  ];

  const byKey = new Map(defs.map((d) => [d.key, d]));
  const toItem = (d: Def): ToolItem => ({ key: d.key, label: d.label, hint: d.hint, tone: d.tone, icon: d.icon(18), onClick: d.onClick, dot: d.dot, active: d.active, words: d.words });
  const groupOf = (title: string, keys: string[]): ToolGroup => ({
    title,
    items: keys
      .map((k) => byKey.get(k))
      .filter((d): d is Def => Boolean(d))
      .map(toItem),
  });
  const groups: ToolGroup[] = [
    groupOf("Work", ["pc", "team", "routines", "autopilot", "runs", "vmaps"]),
    groupOf("Create", ["artifacts"]),
    groupOf("Brain & access", ["skills", "connectors", "vpassword"]),
    groupOf("Agent", ["profile"]),
  ].filter((g) => g.items.length > 0);

  const hiddenDot = defs.some((d) => d.key !== "pc" && d.dot);


  // pick a tool: the sheet / popover slides away first, then the tool opens
  const pick = (fn: () => void) => {
    setSheet(false);
    window.setTimeout(fn, 170);
  };

  return (
    <>
      <PaymentApprovals />
      <header className="vw-top">
          <button type="button" onClick={() => (isMobile ? openDrawer() : toggleSidebar())} aria-label={sidebarHidden ? "Show sidebar" : "Chats"} aria-expanded={!sidebarHidden} title={sidebarHidden ? "Show sidebar" : "Full-screen chat"} className="vw-orb press">
            <span className="vw-lines" />
          </button>
          <button type="button" onClick={onIdentity} aria-label={`Open ${name}'s profile`} className="vw-buddy press">
            <BotAvatar color={shown} size={76} working={working} />
            <span className="vw-name">{name}</span>
          </button>
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={onPc} aria-label={pcLabel} title={pcLabel} aria-pressed={pcOpen} className={`vw-orb press ${pcOpen ? "vw-orb-on" : ""}`}>
              <Globe size={22} />
              {hasComputer && !pcPaused && <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </button>
            <button type="button" onClick={() => setSheet(true)} aria-label="All tools" className="vw-orb press">
              <MoreHorizontal size={22} />
              {hiddenDot && <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-gold" />}
            </button>
          </div>
        </header>
      <GlassSheet open={sheet} onClose={() => setSheet(false)} title="Tools">
        <ToolsMenu groups={groups} onPick={pick} />
      </GlassSheet>

      <ArtifactsPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} chatId={getActiveChat()} />
    </>
  );
}