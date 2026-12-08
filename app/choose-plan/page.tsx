"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import { auth } from "@/lib/firebase";
import { fetchAccess, forgetAccess } from "@/lib/billing-client";
import { fullName, sellablePlans } from "@/lib/plans";
import { isNativeApp } from "@/lib/native";

/** The first screen after sign-in: there is no free plan and no trial, so every account starts by choosing a plan. */
export default function ChoosePlan() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => { if (!loading && !user) router.replace(isNativeApp() ? "/app-login" : "/"); }, [loading, user, router]);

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
    if (a && a.access !== "none") home();
    else setNote((n) => n || "No active plan found yet. If you just paid, wait a minute and check again.");
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-bg px-5 pb-[calc(var(--sab)+24px)] pt-[calc(var(--sat)+20px)] text-ink">
      <div aria-hidden="true" className="blob blob-a" />
      <div aria-hidden="true" className="blob blob-c" />

      <div className="relative z-10 mx-auto max-w-5xl">
        <header className="mb-10 flex items-center justify-between">
          <Logo size={18} />
          <button onClick={() => auth.signOut().then(() => router.replace(isNativeApp() ? "/app-login" : "/"))} className="text-xs text-muted hover:text-ink">Sign out</button>
        </header>

        <section className="mb-8 max-w-xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">Plans</p>
          <h1 className="mt-2 text-[34px] font-semibold leading-[1.1] tracking-tight md:text-[44px]">Choose your plan.</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-muted">Pick a plan, pay securely with Paddle, and your teammates start working right away. Cancel any time from Settings → Plans.</p>
        </section>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sellablePlans().map((p) => (
            <div key={p.id} className={`relative flex flex-col rounded-xl border p-4 ${p.badge ? "border-gold/70 bg-goldSoft/20" : "border-line bg-panel"}`}>
              {p.badge && <span className="absolute -top-2 right-3 rounded-full bg-gold px-2 py-0.5 text-[10px] font-semibold text-bg">{p.badge}</span>}
              <p className="text-sm font-medium text-ink">{fullName(p)}</p>
              <p className="mt-1 text-2xl font-semibold text-ink">${p.price}<span className="text-xs font-normal text-faint"> /month</span></p>
              <p className="mt-1 text-xs font-medium text-gold">{p.rel === "1x" ? "1x usage" : `${p.rel} usage`}</p>
              <p className="mt-1 text-[11px] text-muted">{p.tagline}</p>
              <ul className="mt-3 flex-1 space-y-1.5">
                {p.perks.map((perk) => (
                  <li key={perk} className="flex gap-2 text-[11.5px] leading-snug text-ink"><Check size={13} className="mt-0.5 shrink-0 text-avatar-teal" />{perk}</li>
                ))}
              </ul>
              <button onClick={() => router.push(`/checkout?plan=${p.id}`)} className="press mt-4 rounded-lg bg-white py-2 text-xs font-medium text-bg hover:opacity-90">
                Choose {p.name}
              </button>
            </div>
          ))}
        </div>

        <div className="mt-6 max-w-md rounded-lg border border-line bg-panel p-3">
          <p className="text-[11px] leading-relaxed text-muted">Already paid? We look up your purchase by your sign-in email.</p>
          {note && <p className="mt-2 text-[11px] leading-relaxed text-gold">{note}</p>}
          <button onClick={checkPurchase} disabled={checking} className="mt-2 flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2 disabled:opacity-60">
            {checking && <Loader2 size={12} className="animate-spin" />} I already paid, check again
          </button>
        </div>
        <p className="mt-4 text-[11px] leading-relaxed text-faint">Payments are processed securely by Paddle, our merchant of record. Your card details never touch our servers.</p>
      </div>
    </main>
  );
}
