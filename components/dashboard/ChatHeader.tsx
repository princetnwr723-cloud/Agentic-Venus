"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, Bell, Clock, Globe, KeyRound, Layers, Map, Plug, Sparkles, Users } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import GroupCluster from "@/components/dashboard/GroupCluster";
import PaymentApprovals from "@/components/dashboard/PaymentApprovals";
import ArtifactsPanel from "@/components/artifacts/ArtifactsPanel";
import { avatarFor, getActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import type { AvatarColor } from "@/lib/bots";
import { openDrawer, toggleSidebar, useBuddySize, useDashFlag, useIsMobile, useIsTablet, useSidebarHidden } from "@/lib/mobile-ui";
import { headerKeysForCompact } from "@/lib/header-compact-core";
import "@/components/dashboard/workspace.css";
import { useHeaderButtons } from "@/lib/header-prefs";

/** Every tool that used to live behind the three dots. The Profile page lists them and sends "venus:tool" with the key. */
type Def = { key: string; label: string; icon: React.ReactNode; dot?: string; pressed?: boolean; onClick: () => void };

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
  groupMembers,
  onGroup,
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
  /** group chat only: member buddies for the cluster icon (absent = single agent) */
  groupMembers?: Array<{ id: string; color: AvatarColor; name: string }>;
  onGroup?: () => void;
  onPc: () => void;
  pcOpen: boolean;
  hasComputer: boolean;
  pcPaused: boolean;
}) {
  const busy = useAnyActivity();
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();
  const sidebarHidden = useSidebarHidden();
  // the buddy lives inside the dynamic-island pill now: the Buddy size
  // setting still applies, scaled to the pill (small / medium / large)
  const buddyPx = { small: 34, medium: 40, large: 46 }[useBuddySize()];
  const savedHeaderKeys = useHeaderButtons();
  // Phone AND tablet (iPad): ONE button only — the Browser orb, opening
  // the Browser directly (onPc) exactly like phone. No menu behind it,
  // no chevron; routines/connectors are NOT in the header or inside
  // that button (Prince, 22 Dec). They stay reachable outside the
  // header: sidebar "Connect apps", island profile -> Routines tab /
  // Access -> Connectors, all via the "venus:tool" listener below,
  // which still serves every key. Group members: tapping the island
  // cluster opens the group sheet (onIdentity in the dashboard page),
  // so no extra header orb is needed. Only a wide, fine-pointer PC
  // keeps the saved header buttons.
  const headerKeys = headerKeysForCompact(isMobile || isTablet, savedHeaderKeys);
  useAvatarStore();
  useDashFlag();
  const router = useRouter();
  const shown = avatarFor(getActiveChat(), color);
  const working = busy;

  const [artifactsOpen, setArtifactsOpen] = useState(false);
  useEffect(() => {
    const on = () => setArtifactsOpen(true);
    window.addEventListener("venus:open-artifacts", on);
    return () => window.removeEventListener("venus:open-artifacts", on);
  }, []);

  const pcLabel = !hasComputer ? "Browser (not opened yet)" : pcPaused ? "Browser (asleep · saved)" : "Browser";

  const defs: Def[] = [
    { key: "pc", label: pcLabel, icon: <Globe size={22} />, dot: hasComputer && !pcPaused ? "bg-emerald-400" : undefined, pressed: pcOpen, onClick: onPc },
    { key: "routines", label: "Routines", icon: <Clock size={22} />, dot: hasRoutines ? "bg-gold" : undefined, onClick: onRoutines },
    { key: "connectors", label: "Connectors", icon: <Plug size={22} />, dot: hasConnectors ? "bg-emerald-400" : undefined, onClick: onConnectors },
    ...(groupMembers && onGroup ? [{ key: "group", label: "Group members", icon: <Users size={22} />, onClick: onGroup }] : []),
    { key: "autopilot", label: "Proposals and meetings", icon: <Bell size={22} />, onClick: () => window.dispatchEvent(new Event("venus:open-autopilot")) },
    { key: "artifacts", label: "Artifacts", icon: <Layers size={22} />, onClick: () => setArtifactsOpen(true) },
    { key: "skills", label: "Memory and skills", icon: <Sparkles size={22} />, onClick: onSkills },
    { key: "runs", label: "Runs", icon: <Activity size={22} />, onClick: onRuns },
    { key: "vmaps", label: "Vmaps", icon: <Map size={22} />, onClick: () => router.push("/vmaps") },
    { key: "vpassword", label: "vPassword", icon: <KeyRound size={22} />, onClick: onVpassword },
  ];

  // the Profile page asks for a tool by key
  const defsRef = useRef(defs);
  defsRef.current = defs;
  useEffect(() => {
    const on = (e: Event) => {
      const key = (e as CustomEvent<string>).detail;
      defsRef.current.find((d) => d.key === key)?.onClick();
    };
    window.addEventListener("venus:tool", on);
    return () => window.removeEventListener("venus:tool", on);
  }, []);

  return (
    <>
      <PaymentApprovals />
      <header className="vw-top">
          <button type="button" onClick={() => (isMobile ? openDrawer() : toggleSidebar())} aria-label={sidebarHidden ? "Show sidebar" : "Chats"} aria-expanded={!sidebarHidden} title={sidebarHidden ? "Show sidebar" : "Full-screen chat"} className="vw-orb press">
            <span className="vw-lines" />
          </button>
          {/* dynamic island: small buddy + name in ONE pill, sized to its
              content (never a big empty egg); a long name truncates */}
          <button type="button" onClick={onIdentity} aria-label={`Open ${name}'s profile`} className="vw-island press">
            <span className="vw-island-buddy" style={{ width: buddyPx, height: buddyPx }}>
              {groupMembers
                ? <GroupCluster members={groupMembers} size={buddyPx} />
                : <BotAvatar color={shown} size={buddyPx} working={working} />}
            </span>
            <span className="vw-island-name" title={name}>{name}{groupMembers ? <small className="block text-[10px] font-semibold opacity-60 leading-none">{groupMembers.map((m) => m.name).join(", ")}</small> : null}</span>
            {working && <span className="vw-island-dot" role="status" aria-label="Working" />}
          </button>
          <div className="vw-actions">
            {headerKeys.map((k) => defs.find((d) => d.key === k)).filter((d): d is Def => Boolean(d)).map((d) => (
              <button key={d.key} type="button" onClick={d.onClick} aria-label={d.label} title={d.label} aria-pressed={d.pressed} className={`vw-orb press ${d.pressed ? "vw-orb-on" : ""}`}>
                {d.icon}
                {d.dot && <span className={`absolute right-2 top-2 h-1.5 w-1.5 rounded-full ${d.dot}`} />}
              </button>
            ))}
          </div>
        </header>
      <ArtifactsPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} chatId={getActiveChat()} />
    </>
  );
}