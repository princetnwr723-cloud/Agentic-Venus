"use client";

// Keeps EVERY background task of the account moving, on every page and in every chat.
// Before, only the chat that was open woke its own stuck task (the card above the message box did that), so a task in chat A
// seemed to stop the moment you opened chat B. This watcher is mounted once for the whole app: it follows all running tasks,
// wakes the ones that stopped moving (a slice died, a limit was reset), for the browser.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { agentApi, isActiveRun, watchRuns, type RunView } from "@/lib/agent/client";

const NUDGE_AFTER_MS = 60_000; // a queued / running task that has not moved for this long is woken up
const NUDGE_EVERY_MS = 45_000; // and not more often than this
const CHECK_EVERY_MS = 15_000;

export default function RunKeeper() {
  const { user } = useAuth();
  const pathname = usePathname();
  const [runs, setRuns] = useState<RunView[]>([]);
  const runsRef = useRef<RunView[]>([]);
  const lastNudge = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!user) { setRuns([]); return; }
    return watchRuns(user.uid, setRuns);
  }, [user]);
  useEffect(() => { runsRef.current = runs; }, [runs]);

  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    const check = () => {
      const now = Date.now();
      const active = runsRef.current.filter(isActiveRun);
      if (!active.length) return;
      for (const r of active) {
        if (r.status === "paused") continue; // waiting for the owner (approval, question): not stuck
        if (r.status === "budget" && r.error?.code === "cost") continue; // a per-task cost stop waits for the owner's "Continue"
        const idle = now - r.updatedAt;
        const due = r.status === "budget" ? !r.resumeAt || now >= r.resumeAt : idle > NUDGE_AFTER_MS;
        if (!due || now - (lastNudge.current[r.id] ?? 0) < NUDGE_EVERY_MS) continue;
        lastNudge.current[r.id] = now;
        void agentApi(uid, { action: "nudge", runId: r.id }).catch(() => {});
      }
    };
    const id = window.setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [user]);

  // On pages without the chat header, status shows in the same buddy style at the
  // top centre: logo, name pill, small light text under it. One place only, and
  // never on the dashboard (there the header buddy already shows it).
  const active = runs.filter(isActiveRun);
  if (!active.length || pathname?.startsWith("/dashboard")) return null;
  const r = active[0];
  return (
    <Link
      href={`/dashboard?chat=${encodeURIComponent(r.chatId)}`}
      aria-label="Open the working chat"
      className="fixed left-1/2 top-3 z-[80] flex max-w-[92vw] -translate-x-1/2 flex-col items-center"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" className="h-11 w-11 rounded-full object-cover shadow-panel" />
      <span className="-mt-2 flex max-w-full flex-col items-center rounded-2xl border border-line bg-panel/95 px-4 py-1 shadow-panel backdrop-blur">
        <span className="text-[14px] font-medium leading-tight text-ink">AgenticVenus</span>
        <span className="max-w-[70vw] truncate text-[12px] leading-tight text-muted">
          {r.status === "paused" ? "Waiting for your OK" : "Working"}
          {active.length > 1 ? ` (+${active.length - 1} more)` : ""}
        </span>
      </span>
    </Link>
  );
}
