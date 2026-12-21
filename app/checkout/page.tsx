"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft, Check, Loader2, Lock } from "lucide-react";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import { fullName, isPaid, paidPlansOpen, planById, type PlanId } from "@/lib/plans";
import { track } from "@/lib/analytics";
import { signInPath } from "@/lib/app-home";

type Phase = "idle" | "opening" | "waiting" | "done" | "error";

// Whop's embedded checkout (client-only). If it cannot load, the hosted Whop
// checkout link is offered instead, so payment is never blocked by the embed.
const WhopCheckoutEmbed = dynamic(() => import("@/components/billing/WhopCheckoutEmbed"), {
  ssr: false,
  loading: () => <p className="py-8 text-center text-sm text-muted">Loading secure checkout…</p>,
});

type Embed = { checkoutConfiguration: string; metadata: Record<string, string>; environment: "sandbox" | "production"; url: string };

export default function CheckoutPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [planId, setPlanId] = useState<PlanId | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [err, setErr] = useState("");
  const [timedOut, setTimedOut] = useState(false);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");
  const [license, setLicense] = useState("");
  const [activating, setActivating] = useState(false);
  const [embed, setEmbed] = useState<Embed | null>(null);
  const [embedFailed, setEmbedFailed] = useState(false);
  async function activate() {
    if (activating) return;
    setActivating(true); setErr("");
    try {
      const r = await fetch("/api/billing/activate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ licenseKey: license }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || "Could not activate that key.");
      // Only celebrate when the server says this plan is actually active on the account.
      if (d.access === "paid" && d.plan === planId) { if (timer.current) clearInterval(timer.current); setPhase("done"); }
      else if (!(await check())) setErr(d.activated && d.activated !== planId
        ? `That key activated the ${String(d.activated)} plan, not this one. Check Settings → Plans.`
        : "That key was accepted, but this plan is not active yet. Wait a minute and check again.");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not activate that key."); }
    finally { setActivating(false); }
  }
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const payingRef = useRef(false);

  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // Back from an off-site payment step (3D Secure / bank): Whop appends status.
    // Never treat the visit itself as proof of payment; the webhook decides.
    if (q.get("status") === "failed" || q.get("status") === "canceled")
      setErr("That payment did not complete. You have not been charged for this attempt; you can try again.");
    const p = q.get("plan") || "";
    if (isPaid(p) && paidPlansOpen()) setPlanId(p as PlanId);
    else router.replace("/choose-plan");
  }, [router]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  // Already on this plan (or a bigger one)? Show that instead of a second checkout.
  const [already, setAlready] = useState("");
  useEffect(() => {
    if (!user || !planId) return;
    let dead = false;
    void (async () => {
      try {
        const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const d = await r.json().catch(() => ({}));
        if (dead || d.access !== "paid" || d.cancelled) return;
        const order = ["free", "pro", "plus", "max"];
        if (order.indexOf(String(d.plan)) >= order.indexOf(planId)) {
          setAlready(d.plan === planId ? "This plan is already active on your account." : `You already have the bigger ${String(d.plan)} plan, so there is nothing to buy here.`);
          setPhase("done");
        }
      } catch { /* the server still blocks a duplicate checkout */ }
    })();
    return () => { dead = true; };
  }, [user, planId]);

  if (!user || !planId) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;
  const plan = planById(planId);
  const paying = phase === "opening" || phase === "waiting";

  /** Asks the server once whether the plan is active (the Whop webhook switches it on). Returns true when active. */
  async function check(sync = false): Promise<boolean> {
    try {
      const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sync ? { sync: true } : {}) });
      const d = await r.json();
      if (d.syncNote) setNote(String(d.syncNote));
      if (d.plan === planId && d.access === "paid") {
        if (timer.current) clearInterval(timer.current);
        setPhase("done");
        return true;
      }
    } catch { /* try again later */ }
    return false;
  }

  function watch() {
    if (timer.current) clearInterval(timer.current);
    setTimedOut(false);
    const until = Date.now() + 10 * 60_000;
    let tick = 0;
    timer.current = setInterval(async () => {
      tick += 1;
      if (await check(tick % 4 === 0)) return;
      if (Date.now() > until) {
        if (timer.current) clearInterval(timer.current);
        setTimedOut(true);
      }
    }, 5000);
  }

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    const done = await check(true);
    setChecking(false);
    if (!done) setTimedOut(true);
  }

  async function pay() {
    if (payingRef.current) return; // double click / Enter repeat must not open two checkouts
    payingRef.current = true;
    setErr(""); setPhase("opening");
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: planId }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || (!d.url && !d.checkoutConfiguration)) throw new Error(d?.error || "Could not start the checkout.");
      track("checkout_started", { plan: planId });
      if (d.provider === "whop" && d.checkoutConfiguration) {
        // Embedded Whop checkout inside this page; hosted link kept as fallback.
        setEmbed({
          checkoutConfiguration: String(d.checkoutConfiguration),
          metadata: (d.metadata ?? {}) as Record<string, string>,
          environment: d.environment === "sandbox" ? "sandbox" : "production",
          url: String(d.url ?? ""),
        });
        setEmbedFailed(false);
        setPhase("waiting");
        watch();
        return;
      }
      // Fallback provider (Gumroad): checkout opens in a new tab; this page keeps watching.
      const tab = window.open(String(d.url), "_blank", "noopener");
      if (!tab) {
        setErr("Your browser blocked the checkout tab. Allow popups for this site, then tap Continue to payment again.");
        setPhase("error");
        payingRef.current = false;
        return;
      }
      setPhase("waiting");
      watch();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not start the checkout.");
      setPhase("error");
      payingRef.current = false;
    }
  }

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto max-w-4xl px-6 py-8">
        <div className="mb-8 flex items-center justify-between">
          <button onClick={() => router.push("/dashboard")} className="flex items-center gap-1.5 text-xs text-muted hover:text-ink"><ArrowLeft size={14} /> Back to dashboard</button>
          <Logo size={18} />
        </div>

        {phase === "done" ? (
          <div className="mx-auto max-w-md rounded-xl2 border border-avatar-teal/50 bg-panel p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-avatar-teal/20 text-avatar-teal"><Check size={24} /></div>
            <h1 className="text-xl font-semibold text-ink">{already || `${fullName(plan)} is active`}</h1>
            <p className="mt-2 text-sm text-muted">Your cloud computer is ready, no E2B key needed. Thank you!</p>
            <button onClick={() => router.push("/dashboard")} className="mt-6 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90">Go to dashboard</button>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-[1fr_340px]">
            <section className="rounded-xl2 border border-line bg-panel p-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">Checkout</p>
              <h1 className="mt-1 text-2xl font-semibold text-ink">{fullName(plan)}</h1>
              <p className="mt-1 text-sm text-muted">{plan.tagline}</p>
              <ul className={`mt-5 space-y-2.5 ${paying ? "hidden" : ""}`}>
                {plan.perks.map((p) => (
                  <li key={p} className="flex gap-2.5 text-sm text-ink"><Check size={16} className="mt-0.5 shrink-0 text-avatar-teal" />{p}</li>
                ))}
              </ul>
              <div className={`mt-6 grid grid-cols-2 gap-3 text-xs ${paying ? "hidden" : ""}`}>
                <div className="rounded-lg border border-line bg-bg p-3"><p className="text-faint">Cloud computing</p><p className="mt-0.5 text-sm font-medium text-ink">{plan.rel}</p></div>
                <div className="rounded-lg border border-line bg-bg p-3"><p className="text-faint">AI</p><p className="mt-0.5 text-sm font-medium text-ink">Bring your own</p></div>
              </div>
              {embed && !embedFailed && (
                <div className="mt-6 min-w-0">
                  <WhopCheckoutEmbed
                    checkoutConfiguration={embed.checkoutConfiguration}
                    metadata={embed.metadata}
                    returnUrl={`${window.location.origin}/checkout?plan=${planId}&provider=whop`}
                    environment={embed.environment}
                    buyerEmail={user.email ?? undefined}
                    onComplete={() => { void check(true); }}
                    onLoadError={() => setEmbedFailed(true)}
                  />
                </div>
              )}
              {embed && embedFailed && embed.url && (
                <div className="mt-6 rounded-lg border border-line bg-bg p-4">
                  <p className="text-sm text-muted">The in-page checkout could not load. You can pay on Whop secure checkout page instead; your plan still switches on by itself.</p>
                  <a href={embed.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-bg hover:opacity-90">Continue to secure payment</a>
                </div>
              )}
            </section>

            <aside className="h-fit rounded-xl2 border border-line bg-panel p-6">
              <p className="text-sm font-medium text-ink">Order summary</p>
              <div className="mt-4 flex items-center justify-between text-sm"><span className="text-muted">{fullName(plan)} · monthly</span><span className="text-ink">${plan.price}</span></div>
              <div className="mt-2 flex items-center justify-between text-xs text-faint"><span>Taxes</span><span>calculated at checkout</span></div>
              <div className="my-4 h-px bg-line" />
              <div className="flex items-center justify-between"><span className="text-sm font-medium text-ink">Total today</span><span className="text-xl font-semibold text-ink">${plan.price}</span></div>
              <p className="mt-1 text-[11px] text-faint">Renews every month until you cancel.</p>

              {phase !== "waiting" && (
                <button onClick={pay} disabled={phase === "opening"} className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-white py-3 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-60">
                  {phase === "opening" ? <Loader2 size={15} className="animate-spin" /> : <Lock size={14} />}
                  {phase === "opening" ? "Opening…" : `Continue to payment · $${plan.price}`}
                </button>
              )}

              {phase === "waiting" && !timedOut && (
                <p className="mt-5 text-[11px] leading-relaxed text-muted">
                  Complete the payment and this page updates by itself once Whop confirms it, usually within a minute.
                </p>
              )}
              {phase === "waiting" && (
                <div className="mt-3 rounded-lg border border-line bg-bg p-3">
                  <p className="text-[11px] leading-relaxed text-muted">
                    {timedOut
                      ? "Still not confirmed. If you already paid, it can take a few minutes. Your plan is never lost: check again, or open Settings → Plans."
                      : "Already paid? You can check right now."}
                  </p>
                  {note && <p className="mt-2 text-[11px] leading-relaxed text-gold">{note}</p>}
                  <button onClick={checkNow} disabled={checking} className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-line py-2 text-xs text-ink hover:bg-panel2 disabled:opacity-60">
                    {checking && <Loader2 size={12} className="animate-spin" />} I already paid, check again
                  </button>
                </div>
              )}
              <div className="mt-3 rounded-lg border border-line bg-bg p-3">
                <p className="text-[11px] leading-relaxed text-muted">Paid through Gumroad before? Paste the license key from that receipt email and the plan switches on at once.</p>
                <div className="mt-2 flex gap-2">
                  <input value={license} onChange={(e) => setLicense(e.target.value)} placeholder="License key" className="min-w-0 flex-1 rounded-md border border-line bg-panel px-2.5 py-2 text-xs text-ink outline-none" />
                  <button onClick={activate} disabled={activating || !license.trim()} className="shrink-0 rounded-md border border-line px-3 py-2 text-xs text-ink hover:bg-panel2 disabled:opacity-60">{activating ? "Checking…" : "Activate"}</button>
                </div>
              </div>
              {err && <p className="mt-3 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{err}</p>}
              <p className="mt-4 text-[11px] leading-relaxed text-faint">Payment is processed securely by Whop. Your card details never touch our servers. Cancel any time from Settings → Plans → Manage subscription.</p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}