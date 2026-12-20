"use client";

// Connectors for ALL chats: connect an app once, every coworker (and every new chat) can use its tools.
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import ComposioHub from "@/components/connectors/ComposioHub";
import ViewErrorBoundary from "@/components/ViewErrorBoundary";
import { track } from "@/lib/analytics";
import { signInPath } from "@/lib/app-home";

function Inner() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const justConnected = params.get("connected") || undefined;
  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);
  // A tool was just connected: the teammate starts by itself. It scans the tool, prepares the first
  // useful jobs and puts Yes / No cards in the dashboard and Main chat. Nothing runs without a yes.
  const kicked = useRef("");
  const [kickNote, setKickNote] = useState("");
  useEffect(() => {
    if (!user || !justConnected || kicked.current === justConnected) return;
    kicked.current = justConnected;
    track("tool_connected", { tool: justConnected });
    void (async () => {
      try {
        const res = await fetch("/api/watchers", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
          body: JSON.stringify({ uid: user.uid, action: "connected", tool: justConnected }),
        });
        const d = await res.json().catch(() => ({}));
        if (d?.message) setKickNote(String(d.message));
      } catch { /* the dashboard cards still load on their own */ }
    })();
  }, [user, justConnected]);
  const getToken = useCallback(() => (user as NonNullable<typeof user>).getIdToken(), [user]);
  if (!user) return (
    <div className="cx-page" aria-label="Loading connectors">
      <div className="cx-top"><h1 className="cx-title">Connectors</h1></div>
      <div className="cx" aria-hidden="true">
        <div className="cx-search animate-pulse" />
        <div className="cx-card mt-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="cx-row"><span className="h-10 w-10 animate-pulse rounded-xl bg-ink/10" /><span className="h-4 w-32 animate-pulse rounded bg-ink/10" /></div>
          ))}
        </div>
      </div>
    </div>
  );
  return (
    <div className="cx-page">
      <div className="cx-top">
        <button type="button" onClick={() => router.push("/dashboard")} aria-label="Back to the dashboard" className="cx-back press"><ChevronLeft size={30} /></button>
        <h1 className="cx-title">Connectors</h1>
      </div>
      {kickNote && <div className="mx-auto mb-3 w-[min(880px,calc(100vw-32px))] rounded-2xl border border-line bg-panel px-4 py-3 text-[14px] leading-relaxed">{kickNote} <button type="button" className="font-semibold underline" onClick={() => router.push("/dashboard")}>Open dashboard</button></div>}
      <ViewErrorBoundary title="Connectors could not open" onBack={() => router.push("/dashboard")}>
        <ComposioHub mode="page" getToken={getToken} justConnected={justConnected} />
      </ViewErrorBoundary>
    </div>
  );
}

export default function ConnectorsPage() {
  return <Suspense fallback={<div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>}><Inner /></Suspense>;
}
