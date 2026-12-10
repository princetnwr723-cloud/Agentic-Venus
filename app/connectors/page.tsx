"use client";

// Connectors for ALL chats: connect an app once, every coworker (and every new chat) can use its tools.
import { Suspense, useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import ComposioHub from "@/components/connectors/ComposioHub";

function Inner() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const justConnected = params.get("connected") || undefined;
  useEffect(() => { if (!loading && !user) router.replace("/"); }, [loading, user, router]);
  const getToken = useCallback(() => (user as NonNullable<typeof user>).getIdToken(), [user]);
  if (!user) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;
  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-10">
        <button onClick={() => router.push("/dashboard")} className="mb-5 flex items-center gap-1.5 text-xs text-muted hover:text-ink"><ArrowLeft size={14} /> Dashboard</button>
        <header className="mb-7 max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Connectors</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">Connect an app once and every coworker can use its tools, in every chat. To keep an app to one coworker, open Connectors inside that chat.</p>
        </header>
        <ComposioHub mode="page" getToken={getToken} justConnected={justConnected} />
      </div>
    </div>
  );
}

export default function ConnectorsPage() {
  return <Suspense fallback={<div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>}><Inner /></Suspense>;
}
