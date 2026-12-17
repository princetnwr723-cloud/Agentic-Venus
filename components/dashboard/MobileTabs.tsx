"use client";

import { CheckSquare, Lightbulb, MessageCircle, Newspaper, Shapes } from "lucide-react";
import { openDrawer } from "@/lib/mobile-ui";

/** Bottom bar with labels, Muse-style. Phone and tablet only: on PC the sidebar tabs do this job. */
export default function MobileTabs({ onSkills, onRoutines, onConnectors }: { onSkills: () => void; onRoutines: () => void; onConnectors: () => void }) {
  const tabs = [
    { label: "Chats", Icon: MessageCircle, onClick: openDrawer, on: true },
    { label: "Artifacts", Icon: Newspaper, onClick: () => window.dispatchEvent(new Event("venus:open-artifacts")) },
    { label: "Ideas", Icon: Lightbulb, onClick: onSkills },
    { label: "Routines", Icon: CheckSquare, onClick: onRoutines },
    { label: "Connectors", Icon: Shapes, onClick: onConnectors },
  ];
  return (
    <nav aria-label="Dashboard" className="mx-auto flex w-full max-w-2xl justify-around px-2 pb-[max(0.5rem,var(--sab))] pt-1 lg:hidden">
      {tabs.map(({ label, Icon, onClick, on }) => (
        <button
          key={label}
          type="button"
          onClick={onClick}
          aria-label={label}
          aria-current={on ? "page" : undefined}
          className={`press flex w-16 flex-col items-center gap-0.5 rounded-2xl py-1.5 ${on ? "text-ink" : "text-faint"}`}
        >
          <span className={`flex h-8 w-12 items-center justify-center rounded-full ${on ? "bg-ink/10" : ""}`}>
            <Icon size={22} />
          </span>
          <span className="text-[11px] font-medium leading-none">{label}</span>
        </button>
      ))}
    </nav>
  );
}
