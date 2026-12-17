"use client";

import { CheckSquare, Lightbulb, MessageCircle, Newspaper, Shapes } from "lucide-react";
import { openDrawer, useIsMobile } from "@/lib/mobile-ui";

/** Phone-only bottom bar. */
export default function MobileTabs({ onSkills, onRoutines, onConnectors }: { onSkills: () => void; onRoutines: () => void; onConnectors: () => void }) {
  if (!useIsMobile()) return null;
  const tabs = [
    { label: "Chats", Icon: MessageCircle, onClick: openDrawer, on: true },
    { label: "Artifacts", Icon: Newspaper, onClick: () => window.dispatchEvent(new Event("venus:open-artifacts")) },
    { label: "Memory & Skills", Icon: Lightbulb, onClick: onSkills },
    { label: "Routines", Icon: CheckSquare, onClick: onRoutines },
    { label: "Connectors", Icon: Shapes, onClick: onConnectors },
  ];
  return (
    <nav className="flex justify-around px-2 pb-[max(0.5rem,var(--sab))]">
      {tabs.map(({ label, Icon, onClick, on }) => (
        <button key={label} type="button" onClick={onClick} aria-label={label} className={`press flex h-11 w-12 items-center justify-center ${on ? "text-ink" : "text-faint"}`}>
          <Icon size={25} />
        </button>
      ))}
    </nav>
  );
}
