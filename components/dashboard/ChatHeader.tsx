"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Clock, Globe, Plug } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import PaymentApprovals from "@/components/dashboard/PaymentApprovals";
import ArtifactsPanel from "@/components/artifacts/ArtifactsPanel";
import { avatarFor, getActiveChat, useAnyActivity, useAvatarStore } from "@/lib/avatar-activity";
import { useRunStatus } from "@/lib/run-status";
import type { AvatarColor } from "@/lib/bots";
import { BUDDY_SIZES, openDrawer, toggleSidebar, useBuddySize, useDashFlag, useIsMobile, useSidebarHidden } from "@/lib/mobile-ui";

/** Every tool that used to live behind the three dots. The Profile page lists them and sends "venus:tool" with the key. */
type Def = { key: string; onClick: () => void };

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
  const buddyPx = BUDDY_SIZES[useBuddySize()];
  useAvatarStore();
  useDashFlag();
  const router = useRouter();
  const shown = avatarFor(getActiveChat(), color);
  const working = busy || teamRunning;
  const runLine = useRunStatus();
  const statusLine = working ? (runLine || "is working") : "";
  // keep the last status text while the pill smoothly closes, so it never snaps shut
  const [shownStatus, setShownStatus] = useState("");
  useEffect(() => { if (statusLine) setShownStatus(statusLine); }, [statusLine]);
  useEffect(() => {
    document.documentElement.classList.toggle("run-status-on", Boolean(statusLine));
    return () => document.documentElement.classList.remove("run-status-on");
  }, [statusLine]);

  const [artifactsOpen, setArtifactsOpen] = useState(false);
  useEffect(() => {
    const on = () => setArtifactsOpen(true);
    window.addEventListener("venus:open-artifacts", on);
    return () => window.removeEventListener("venus:open-artifacts", on);
  }, []);

  const pcLabel = !hasComputer ? "Browser (not opened yet)" : pcPaused ? "Browser (asleep · saved)" : "Browser";

  const defs: Def[] = [
    { key: "pc", onClick: onPc },
    { key: "team", onClick: onTeam },
    { key: "routines", onClick: onRoutines },
    { key: "autopilot", onClick: () => window.dispatchEvent(new Event("venus:open-autopilot")) },
    { key: "runs", onClick: onRuns },
    { key: "vmaps", onClick: () => router.push("/vmaps") },
    { key: "artifacts", onClick: () => setArtifactsOpen(true) },
    { key: "skills", onClick: onSkills },
    { key: "connectors", onClick: onConnectors },
    { key: "vpassword", onClick: onVpassword },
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
          <button type="button" onClick={onIdentity} aria-label={`Open ${name}'s profile`} className="vw-buddy press" style={{ "--buddy": `${buddyPx}px` } as CSSProperties}>
            <BotAvatar color={shown} size={buddyPx} working={working} />
            <span className="vw-name" data-working={statusLine ? "true" : "false"}>
              <span className="vw-name-text">{name}</span>
              <span className="vw-status-wrap" aria-hidden={!statusLine}>
                <span className="vw-status" role={statusLine ? "status" : undefined} aria-live="polite">{shownStatus || "is working"}</span>
              </span>
            </span>
          </button>
          <div className="vw-actions">
            <button type="button" onClick={onPc} aria-label={pcLabel} title={pcLabel} aria-pressed={pcOpen} className={`vw-orb press ${pcOpen ? "vw-orb-on" : ""}`}>
              <Globe size={22} />
              {hasComputer && !pcPaused && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </button>
            <button type="button" onClick={onRoutines} aria-label="Routines" title="Routines" className="vw-orb press">
              <Clock size={22} />
              {hasRoutines && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-gold" />}
            </button>
            <button type="button" onClick={onConnectors} aria-label="Connectors" title="Connectors" className="vw-orb press">
              <Plug size={22} />
              {hasConnectors && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </button>
          </div>
        </header>
      <ArtifactsPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} chatId={getActiveChat()} />
    </>
  );
}