"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import Logo from "@/components/Logo";
import PricingSection from "@/components/plans/PricingSection";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { useAuth } from "@/lib/auth-context";
import { auth } from "@/lib/firebase";
import { fetchAccess, forgetAccess, useAccess } from "@/lib/billing-client";
import { paidPlansOpen } from "@/lib/plans";
import { isNativeApp } from "@/lib/native";

/**
 * The trial/plan screen for a signed-in person (Settings → Plans shows the same cards).
 * Trial-only since 23 Dec 2026: start the $1/$5 trial to run the agent.
 * History, files and settings stay readable without a plan — "View my chats" goes back.
 */
export default function ChoosePlan() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const access = useAccess();
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => { if (!loading && !user) router.replace(isNativeApp() ? "/app-login" : "/pricing"); }, [loading, user, router]);

  if (!user) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;

  const home = () => router.replace(isNativeApp() ? "/m" : "/dashboard");

  /** "I already paid": ask the server to look at Paddle itself, then open the app when a plan is active. */
  async function checkPurchase() {
    setChecking(true); setNote("");
    forgetAccess();
    try {
      const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sync: true }) });
      const d = await r.json().catch(() => ({}));
      if (d?.syncNote) setNote(String(d.syncNote));
    } catch { /* try again */ }
    const a = await fetchAccess(user!.uid, { fresh: true });
    setChecking(false);
    if (a && a.access === "paid") home();
    else setNote((n) => n || "No active plan found yet. If you just paid, wait a minute and check again.");
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-bg pb-[calc(var(--sab)+24px)] pt-[calc(var(--sat)+20px)] text-ink">
      <div aria-hidden="true" className="blob blob-a" />
      <div aria-hidden="true" className="blob blob-c" />
      <div className="relative z-10">
        <header className="mx-auto flex max-w-[1760px] items-center justify-between px-6">
          <Logo size={18} />
          <div className="flex items-center gap-4">
            <LanguageSwitcher />
            <button onClick={home} className="text-xs text-muted hover:text-ink">Back to the app</button>
            <button onClick={() => auth.signOut().then(() => router.replace(isNativeApp() ? "/app-login" : "/"))} className="text-xs text-muted hover:text-ink">Sign out</button>
          </div>
        </header>

        <PricingSection
          title="Start your trial"
          current={access?.access === "paid" ? access.plan : null}
          cancelled={Boolean(access?.cancelled)}
          loading={!access}
          onFree={home}
          onPaid={(id) => router.push(`/checkout?plan=${id}`)}
          freeLabel="View my chats"
          trialOffer={access?.trialEligible ? "eligible" : access ? "none" : undefined}
        />

        <div className="mx-auto max-w-7xl px-6">
          <div className="mx-auto max-w-xl rounded-xl border border-line bg-panel p-4 text-center">
            <p className="text-[12px] leading-relaxed text-muted">
              Your chats, files and settings stay safe without a plan — you can view and export them anytime. Start your trial to run your agent.
            </p>
            {paidPlansOpen() && (
              <>
                <p className="mt-3 text-[12px] leading-relaxed text-muted">Already paid? Payments switch on automatically once Whop confirms them, usually within a minute.</p>
                {note && <p className="mt-2 text-[12px] leading-relaxed text-gold">{note}</p>}
                <button onClick={checkPurchase} disabled={checking} className="mx-auto mt-2 flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2 disabled:opacity-60">
                  {checking && <Loader2 size={12} className="animate-spin" />} I already paid, check again
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
