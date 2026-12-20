"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { beginActivity } from "@/lib/avatar-activity";
import { fmtDur } from "@/lib/steps";
import { useAgentShown } from "@/lib/dock";
import { NOW, describeStep, type RunKind } from "@/lib/run-label";

export const RUNBAR_CSS = `
@keyframes rb-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@keyframes rb-dot { 0%, 100% { opacity: .3; transform: scale(.8); } 50% { opacity: 1; transform: scale(1); } }
@keyframes rb-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@keyframes rb-spin { to { transform: rotate(360deg); } }
.rb-in { animation: rb-in .22s cubic-bezier(.2,.8,.2,1) both; }
.rb-dot { display: block; border-radius: 9999px; background: #D97757; animation: rb-dot 1.3s ease-in-out infinite; }
.rb-spin { animation: rb-spin .9s linear infinite; }
.rb-text {
  background: linear-gradient(90deg, #8B8A90 0%, #8B8A90 38%, #F1F0EC 50%, #8B8A90 62%, #8B8A90 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text; background-clip: text;
  -webkit-text-fill-color: transparent; color: transparent;
  animation: rb-shimmer 2.6s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  .rb-in, .rb-dot, .rb-text, .rb-spin { animation: none !important; }
  .rb-text { -webkit-text-fill-color: #8B8A90; color: #8B8A90; background: none; }
}
`;

type Entry = { kind: RunKind; line: string; at: number };

/**
 * The one run bar. It sits INSIDE the chat, right under the last message (never above the message box), and says in
 * plain words what the agent is doing right now ("Searching the web", "Writing the answer" ...) with a live timer.
 * Opening it lists the steps that already happened, each with how long it took. Video / code / team runs and the
 * normal "agent is working" state all use it. When the background agent has its own run bar on screen (AgentDock),
 * this one stays hidden so the same thing is never shown twice.
 */
export default function RunBar({
  work, venusRun, codeRun, teamRun,
}: {
  work?: { label: string; startedAt: number; owner: string; steps?: string[] } | null;
  venusRun: unknown | null;
  codeRun: unknown | null;
  teamRun: string | null;
}) {
  const mountedAt = useRef(Date.now()).current;
  const start = Math.min(work?.startedAt ?? Infinity, mountedAt);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const agentShown = useAgentShown();

  const cur = work
    ? describeStep(work.owner, work.label)
    : teamRun ? { kind: "team" as RunKind, line: NOW.team }
      : codeRun ? { kind: "command" as RunKind, line: NOW.command }
        : { kind: "work" as RunKind, line: venusRun ? NOW.work : NOW.work };

  // seed with the steps that already happened (switching chats and back must not lose them)
  const [log, setLog] = useState<Entry[]>(() => {
    const prior = (work?.steps ?? []).slice(-39);
    if (!prior.length) return [{ ...cur, at: Date.now() }];
    return prior.map((label, i) => ({ ...describeStep(work!.owner, label), at: i === 0 ? start : mountedAt }));
  });
  const lastKey = useRef(cur.line);
  useEffect(() => {
    if (lastKey.current === cur.line) return;
    lastKey.current = cur.line;
    setLog((l) => [...l.slice(-39), { ...cur, at: Date.now() }]);
  }, [cur.line, cur.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // while the bar is on screen the agent avatars show the "working" look
  useEffect(() => beginActivity(), []);

  // it lives at the end of the chat: bring it into view when it appears, unless the reader
  // has scrolled up into older messages
  const scrollIfNearBottom = () => {
    const el = rootRef.current;
    if (!el) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && getComputedStyle(scroller).overflowY !== "auto" && getComputedStyle(scroller).overflowY !== "scroll") scroller = scroller.parentElement;
    if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 320) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  useEffect(() => { scrollIfNearBottom(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) scrollIfNearBottom();
  }, [open, log.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (agentShown && !teamRun) return null;

  const time = fmtDur(now - start) || "0s";
  const stepMs = now - (log[log.length - 1]?.at ?? start);

  return (
    <div ref={rootRef} role="status" aria-live="polite" className="rb-in scroll-mb-6 pt-4">
      <style>{RUNBAR_CSS}</style>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group inline-flex max-w-full items-center gap-3 py-1 text-left"
      >
        <span className="flex w-[26px] shrink-0 items-center gap-[5px]" aria-hidden="true">
          <span className="rb-dot h-[6px] w-[6px]" />
          <span className="rb-dot h-[5px] w-[5px]" style={{ animationDelay: "180ms" }} />
          <span className="rb-dot h-[5px] w-[5px]" style={{ animationDelay: "360ms" }} />
        </span>
        <span className="rb-text min-w-0 truncate text-[15px]">{cur.line}</span>
        <span className="shrink-0 text-[15px] tabular-nums text-muted">{time}</span>
        {log.length > 1 && <span className="hidden shrink-0 rounded-full bg-panel2 px-2 py-0.5 text-[11px] text-muted sm:inline">{log.length} steps</span>}
        <ChevronDown size={14} className={`shrink-0 text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {stepMs > 40_000 && <p className="ml-[38px] text-[11.5px] text-faint">This step is taking a little longer, still working…</p>}

      {open && (
        <div className="rb-in ml-[38px] mt-2 max-h-64 overflow-y-auto rounded-2xl border border-line bg-panel">
          {log.map((e, i) => {
            const last = i === log.length - 1;
            const took = fmtDur((log[i + 1]?.at ?? now) - e.at);
            return (
              <div key={`${e.at}-${i}`} className={`flex items-start gap-2.5 px-3.5 py-2.5 text-sm ${last ? "text-ink" : "text-muted"} ${i > 0 ? "border-t border-line" : ""}`}>
                <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center">
                  {last ? <span className="rb-spin block h-3 w-3 rounded-full border-[1.5px] border-gold border-t-transparent" /> : <Check size={13} strokeWidth={3} className="text-avatar-sage" />}
                </span>
                <span className="min-w-0 flex-1 break-words">{e.line}</span>
                {took && <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-faint">{took}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
