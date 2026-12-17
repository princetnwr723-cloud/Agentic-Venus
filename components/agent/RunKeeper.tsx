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
  const [now, setNow] = useState(Date.now());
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

  // The run bar never disappears: on every page except the dashboard itself (which has
  // its own in-chat run bar), active work shows as a small floating bar that opens the chat.
  const active = runs.filter(isActiveRun);
  useEffect(() => {
    if (!active.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active.length]);
  if (!active.length || pathname?.startsWith("/dashboard")) return null;
  const r = active[0];
  const secs = Math.max(0, Math.floor((now - r.createdAt) / 1000));
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  return (
    <Link
      href={`/dashboard?chat=${encodeURIComponent(r.chatId)}`}
      className="fixed bottom-4 left-1/2 z-[80] flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 rounded-full border border-line bg-panel/95 py-2 pl-3 pr-4 text-[13px] text-ink shadow-panel backdrop-blur"
    >
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold opacity-60" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gold" />
      </span>
      <span className="min-w-0 truncate">
        {r.status === "paused" ? "Waiting for your OK" : "Working"} · {r.task.slice(0, 60)}
        {active.length > 1 ? ` (+${active.length - 1} more)` : ""}
      </span>
      <span className="shrink-0 tabular-nums text-muted">{mm}:{ss}</span>
    </Link>
  );
}