"use client";

import { useEffect, useRef } from "react";
import { beginActivity } from "@/lib/avatar-activity";
import { useAgentShown } from "@/lib/dock";

export const RUNBAR_CSS = `
@keyframes rb-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@keyframes rb-dot { 0%, 60%, 100% { opacity: .35; transform: translateY(0) scale(.82); } 30% { opacity: 1; transform: translateY(-2px) scale(1); } }
.rb-in { animation: rb-in .22s cubic-bezier(.2,.8,.2,1) both; }
.rb-pill { display: inline-flex; width: 64px; height: 36px; align-items: center; justify-content: center; gap: 6px; border-radius: 9999px; background: #26262b; border: 1px solid rgba(255,255,255,.08); box-shadow: 0 6px 18px rgba(0,0,0,.28); }
html[data-theme="light"] .rb-pill { background: #26262b; }
.rb-dot { display: block; width: 7px; height: 7px; border-radius: 9999px; background: #b9b9c2; animation: rb-dot 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .rb-in, .rb-dot { animation: none !important; }
}
`;

/**
 * The working indicator (Prince's reference video, 23 Dec 2026): ONLY a small dark
 * rounded pill at the bottom-left of the chat flow, with three grey dots pulsing
 * in sequence. No words, no clock, nothing to expand. The square button in the
 * message box is how the work is stopped.
 */
export function DotsPill() {
  return (
    <span className="rb-pill" role="status" aria-label="Working">
      <style>{RUNBAR_CSS}</style>
      <span className="rb-dot" aria-hidden="true" />
      <span className="rb-dot" style={{ animationDelay: "180ms" }} aria-hidden="true" />
      <span className="rb-dot" style={{ animationDelay: "360ms" }} aria-hidden="true" />
    </span>
  );
}

export default function RunBar({
  work, venusRun, codeRun,
}: {
  work?: { label: string; startedAt: number; owner: string; steps?: string[] } | null;
  venusRun: unknown | null;
  codeRun: unknown | null;
}) {
  void work; void venusRun; void codeRun; // the pill is the same whatever kind of work is running
  const rootRef = useRef<HTMLDivElement>(null);
  const agentShown = useAgentShown();

  // while the pill is on screen the agent avatars show the "working" look
  useEffect(() => beginActivity(), []);

  // it lives at the end of the chat: bring it into view when it appears, unless the reader
  // has scrolled up into older messages
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && getComputedStyle(scroller).overflowY !== "auto" && getComputedStyle(scroller).overflowY !== "scroll") scroller = scroller.parentElement;
    if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 320) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  // the background agent shows the same pill itself; never show it twice
  if (agentShown) return null;

  return (
    <div ref={rootRef} className="rb-in scroll-mb-6 pt-4">
      <DotsPill />
    </div>
  );
}
