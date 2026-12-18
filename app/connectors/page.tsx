"use client";

// Connectors for ALL chats: connect an app once, every coworker (and every new chat) can use its tools.
import { Suspense, useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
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
    <div className="cx-page">
      <div className="cx-top">
        <button type="button" onClick={() => router.push("/dashboard")} aria-label="Back to the dashboard" className="cx-back press"><ChevronLeft size={30} /></button>
        <h1 className="cx-title">Connectors</h1>
      </div>
      <ComposioHub mode="page" getToken={getToken} justConnected={justConnected} />
    </div>
  );
}

export default function ConnectorsPage() {
  return <Suspense fallback={<div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>}><Inner /></Suspense>;
}
