"use client";
// Checkout, built around Whop's embedded payment form.
// Phone: one clean column — compact plan header, payment form, one trust line.
// PC: summary left, payment right. The Whop embed carries the live price in the
// buyer's currency and the promo-code entry; our summary shows the plan price
// once, clearly, and never repeats it in a second card below the form.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft, Check, Loader2, Lock, ShieldCheck } from "lucide-react";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import { fullName, isPaid, paidPlansOpen, planById, sellablePlans, type PlanId } from "@/lib/plans";
import { track } from "@/lib/analytics";
import { signInPath } from "@/lib/app-home";
import { isTrialPlan, trialOfferCopy, TRIAL_HOURS, TRIAL_PRICE } from "@/lib/trial-core";
import { friendlyErrorText } from "@/lib/friendly-error";
import { openExternalPage } from "@/lib/auth-providers";

type Phase = "loading" | "paying" | "confirming" | "done" | "error";

// Whop's embedded checkout (client-only). If it cannot load, the hosted Whop
// checkout link is offered instead, so payment is never blocked by the embed.
const WhopCheckoutEmbed = dynamic(() => import("@/components/billing/WhopCheckoutEmbed"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted">
      <Loader2 size={16} className="animate-spin" /> Loading secure checkout…
    </div>
  ),
});

type Embed = { checkoutConfiguration: string; metadata: Record<string, string>; environment: "sandbox" | "production"; url: string };

export default function CheckoutPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [planId, setPlanId] = useState<PlanId | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [err, setErr] = useState("");
  const [already, setAlready] = useState("");
  const [embed, setEmbed] = useState<Embed | null>(null);
  const [embedFailed, setEmbedFailed] = useState(false);
  const [hostedUrl, setHostedUrl] = useState("");
  const [slowConfirm, setSlowConfirm] = useState(false);
  // Trial truth: from billing state first, then confirmed by the checkout
  // response (the server decides). The payment form only mounts after the
  // response, so the summary always matches what will really be charged.
  const [trialEligible, setTrialEligible] = useState<boolean | null>(null);
  const [trialActive, setTrialActive] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);

  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /** Asks the server once whether the plan is active (the Whop webhook switches it on). */
  const check = useCallback(async (forPlan: PlanId, sync = false): Promise<boolean> => {
    try {
      const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sync ? { sync: true } : {}) });
      const d = await r.json();
      if (d.plan === forPlan && d.access === "paid") {
        if (timer.current) clearTimeout(timer.current);
        setPhase("done");
        return true;
      }
    } catch { /* try again later */ }
    return false;
  }, []);

  /** Quiet auto-checking after a payment attempt; the calm status line only
      appears if confirmation is slow, never before paying. */
  const watch = useCallback((forPlan: PlanId) => {
    if (timer.current) clearTimeout(timer.current);
    const started = Date.now();
    let tick = 0;
    const step = async () => {
      tick += 1;
      if (document.visibilityState === "visible" && await check(forPlan, tick % 4 === 0)) return;
      if (Date.now() - started > 25_000) setSlowConfirm(true);
      if (Date.now() - started > 10 * 60_000) return;
      timer.current = setTimeout(step, Math.min(5000 * tick, 30_000));
    };
    timer.current = setTimeout(step, 5000);
  }, [check]);

  const start = useCallback(async (forPlan: PlanId) => {
    if (startedRef.current) return; // one checkout per page load; plan switch reloads
    startedRef.current = true;
    setErr("");
    try {
      // Already on this plan (or a bigger one)? Show that instead of a second checkout.
      try {
        const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const d = await r.json().catch(() => ({}));
        if (typeof d.trialEligible === "boolean") setTrialEligible(d.trialEligible);
        const order = ["free", "pro", "plus", "max"];
        if (d.access === "paid" && !d.cancelled && order.indexOf(String(d.plan)) >= order.indexOf(forPlan)) {
          setAlready(d.plan === forPlan ? "This plan is already active on your account." : `You already have the bigger ${String(d.plan)} plan, so there is nothing to buy here.`);
          setPhase("done");
          return;
        }
      } catch { /* the server still blocks a duplicate checkout */ }

      const res = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: forPlan }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || (!d.url && !d.checkoutConfiguration)) throw new Error(d?.error || "Could not start the checkout.");
      if (d.trial && typeof d.trial.active === "boolean") {
        setTrialActive(d.trial.active);
        setTrialEligible(Boolean(d.trial.eligible));
      }
      track("checkout_started", { plan: forPlan });
      if (d.provider === "whop" && d.checkoutConfiguration) {
        setEmbed({
          checkoutConfiguration: String(d.checkoutConfiguration),
          metadata: (d.metadata ?? {}) as Record<string, string>,
          environment: d.environment === "sandbox" ? "sandbox" : "production",
          url: String(d.url ?? ""),
        });
        setPhase("paying");
        return;
      }
      // Fallback provider: hosted checkout opens in a new tab; this page watches.
      setHostedUrl(String(d.url ?? ""));
      // Embedded Whop checkout above is the normal path (in-page, wallets
      // untouched). This hosted fallback goes full page on iPad/iPhone/
      // installed app so its card boxes get a working keyboard; Whop
      // returns here with ?status= and the webhook still decides.
      const opened = openExternalPage(String(d.url));
      if (!opened) {
        setErr("Your browser blocked the checkout tab. Allow popups for this site, then tap Continue to payment below.");
        setPhase("error");
        return;
      }
      setPhase("confirming");
      watch(forPlan);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not start the checkout.");
      setPhase("error");
    }
  }, [watch]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = q.get("plan") || "";
    if (!isPaid(p) || !paidPlansOpen()) { router.replace("/choose-plan"); return; }
    setPlanId(p as PlanId);
    // Back from an off-site payment step (3D Secure / bank): Whop appends status.
    // Never treat the visit itself as proof of payment; the webhook decides.
    const status = q.get("status");
    if (status === "failed" || status === "canceled") {
      setErr("That payment did not complete. You have not been charged for this attempt; you can try again below.");
    }
    if (!user) return;
    if (status === "succeeded") {
      // Payment finished off-site: confirm quietly, plan switches on by webhook.
      startedRef.current = true;
      setPhase("confirming");
      void check(p as PlanId, true);
      watch(p as PlanId);
      return;
    }
    void start(p as PlanId);
  }, [router, user, start, check, watch]);

  if (!user || !planId) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;
  const plan = planById(planId);

  async function checkNow() {
    if (checking || !planId) return;
    setChecking(true);
    await check(planId, true);
    setChecking(false);
  }

  const showTrial = isTrialPlan(plan.id) && (trialActive ?? trialEligible) === true;
  const offer = isTrialPlan(plan.id) ? trialOfferCopy(plan.id) : null;

  const trial = showTrial && offer && isTrialPlan(plan.id)
    ? { today: TRIAL_PRICE[plan.id], hours: TRIAL_HOURS[plan.id], date: offer.chargeDate }
    : null;
  const dueToday = trial ? trial.today : plan.price;
  const card = "rounded-2xl border border-line bg-panel";

  const planPicker = phase !== "confirming" && (
    <div role="group" aria-label="Choose plan" className="grid grid-cols-3 gap-1 rounded-2xl border border-line bg-panel2 p-1">
      {sellablePlans().map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => { if (p.id !== planId) window.location.assign(`/checkout?plan=${p.id}`); }}
          aria-pressed={p.id === planId}
          className={`rounded-xl px-2 py-2.5 text-center transition-colors ${p.id === planId ? "bg-bg text-ink ring-2 ring-gold" : "text-muted hover:text-ink"}`}
        >
          <span className="block text-sm font-semibold">{p.name}</span>
          <span className="block text-xs tabular-nums text-muted">${p.price}/mo</span>
        </button>
      ))}
    </div>
  );

  const summary = (
    <section aria-label="Order summary" className={`${card} w-full min-w-0 p-5 sm:p-6`}>
      <h2 className="text-sm font-medium text-muted">{fullName(plan)}</h2>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-4xl font-semibold tracking-tight tabular-nums text-ink">${dueToday}</span>
        <span className="text-sm text-muted">{trial ? "today, for 3 days" : "per month"}</span>
      </p>

      {trial ? (
        <ol className="mt-5">
          <li className="relative border-l-2 border-gold pb-5 pl-4">
            <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-gold" />
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm font-medium text-ink"><span className="min-w-0">Today</span><span className="shrink-0 tabular-nums">${trial.today}</span></p>
            <p className="break-words text-xs leading-relaxed text-muted">Trial starts with {trial.hours} cloud hours</p>
          </li>
          <li className="relative border-l-2 border-transparent pl-4">
            <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full border-2 border-gold bg-panel" />
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm font-medium text-ink"><span className="min-w-0 break-words">{trial.date}</span><span className="shrink-0 tabular-nums">${plan.price}/mo</span></p>
            <p className="break-words text-xs leading-relaxed text-muted">{plan.cloudHours} cloud hours every month. Cancel before this date to avoid the charge.</p>
          </li>
        </ol>
      ) : (
        <p className="mt-2 text-sm text-muted">{plan.cloudHours} cloud hours every month. Renews monthly until you cancel.</p>
      )}

      <dl className="mt-5 space-y-2 border-t border-line pt-4 text-sm">
        <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums text-ink">${dueToday}.00</dd></div>
        <div className="flex justify-between"><dt className="text-muted">Taxes</dt><dd className="text-muted">Calculated at payment</dd></div>
        <div className="flex justify-between border-t border-line pt-3 text-base font-semibold text-ink"><dt>Due today</dt><dd className="tabular-nums">${dueToday}.00</dd></div>
      </dl>
    </section>
  );

  const perks = (
    <ul className="grid gap-2.5">
      {plan.perks.map((perk) => (
        <li key={perk} className="flex gap-2.5 text-sm text-ink">
          <Check size={16} className="mt-0.5 shrink-0 text-gold" />{perk}
        </li>
      ))}
    </ul>
  );

  const primary = "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3.5 text-sm font-semibold text-white hover:opacity-90";

  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-line pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Logo size={20} />
          <button type="button" onClick={() => router.push("/dashboard")} className="flex items-center gap-1.5 py-2 text-sm text-muted hover:text-ink">
            <ArrowLeft size={16} /> <span className="sm:hidden">Back</span><span className="hidden sm:inline">Back to dashboard</span>
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:pt-10">
        {phase === "done" ? (
          <div className={`${card} mx-auto max-w-md p-8 text-center`}>
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-avatar-teal/20 text-avatar-teal"><Check size={28} /></div>
            <h1 className="text-xl font-semibold text-ink">{already || (showTrial ? `Your ${fullName(plan)} trial is active` : `${fullName(plan)} is active`)}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {trial
                ? `Then $${plan.price}/mo from ${trial.date}. Cancel anytime in Settings → Plans.`
                : `${plan.cloudHours} cloud hours every month, cloud computer included, no E2B key needed. Thank you!`}
            </p>
            <button type="button" onClick={() => router.push("/dashboard")} className={`${primary} mt-6`}>Open AgenticVenus</button>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight text-ink lg:text-3xl">{trial ? "Start your trial" : "Complete your subscription"}</h1>
            <p className="mt-1 text-sm text-muted">Cancel anytime in Settings → Plans.</p>

            <div className="mt-6 grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-8">
              <div className="min-w-0 space-y-4">
                {planPicker}
                {summary}
                <div className={`${card} hidden p-6 lg:block`}>
                  <h2 className="mb-4 text-sm font-semibold text-ink">What you get</h2>
                  {perks}
                </div>
              </div>

              <div className="min-w-0 space-y-4 lg:sticky lg:top-6">
                <section aria-label="Payment" className={`${card} overflow-hidden`}>
                  <div className="flex items-center justify-between border-b border-line px-4 py-4 sm:px-6">
                    <h2 className="text-base font-semibold text-ink">Payment</h2>
                    <span className="flex items-center gap-1.5 text-xs text-muted"><Lock size={13} /> Secured by Whop</span>
                  </div>
                  <div className="p-4 sm:p-6">
                    {err && <p role="alert" className="mb-4 rounded-xl border border-red-900/50 bg-red-950/40 px-4 py-3 text-sm text-red-300">{friendlyErrorText(err)}</p>}

                    {phase === "loading" && (
                      <div role="status" aria-label="Loading secure checkout" className="animate-pulse space-y-3">
                        <div className="h-12 rounded-xl bg-panel2" />
                        <div className="h-12 rounded-xl bg-panel2" />
                        <div className="grid grid-cols-2 gap-3"><div className="h-12 rounded-xl bg-panel2" /><div className="h-12 rounded-xl bg-panel2" /></div>
                        <div className="h-12 rounded-xl bg-goldSoft" />
                        <p className="text-center text-xs text-muted">Loading secure checkout…</p>
                      </div>
                    )}

                    {phase === "confirming" && (
                      <div role="status" className="py-12 text-center">
                        <Loader2 size={28} className="mx-auto animate-spin text-gold" />
                        <p className="mt-4 text-base font-semibold text-ink">Confirming your payment…</p>
                        <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">This usually takes under a minute. Your plan switches on by itself.</p>
                        {slowConfirm && (
                          <div className="mx-auto mt-5 max-w-sm">
                            <p className="text-xs leading-relaxed text-muted">Still confirming. If you already paid, your plan is never lost. It appears here and in Settings → Plans as soon as Whop confirms.</p>
                            <button type="button" onClick={checkNow} disabled={checking} className="mt-3 inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm text-ink hover:bg-panel2 disabled:opacity-60">
                              {checking && <Loader2 size={14} className="animate-spin" />} Check again
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {phase === "paying" && embed && !embedFailed && (
                      <div className="min-w-0">
                        <WhopCheckoutEmbed
                          checkoutConfiguration={embed.checkoutConfiguration}
                          metadata={embed.metadata}
                          returnUrl={`${window.location.origin}/checkout?plan=${planId}&provider=whop`}
                          environment={embed.environment}
                          buyerEmail={user.email ?? undefined}
                          onComplete={() => { setPhase("confirming"); void check(planId, true); watch(planId); }}
                          onLoadError={() => setEmbedFailed(true)}
                        />
                      </div>
                    )}

                    {(embedFailed || phase === "error") && (embed?.url || hostedUrl) && (
                      <div className="py-6 text-center">
                        <p className="mx-auto mb-4 max-w-sm text-sm leading-relaxed text-muted">The in-page checkout could not load. Pay on Whop&apos;s secure checkout page instead. Your plan still switches on by itself.</p>
                        <a href={embed?.url || hostedUrl} target="_blank" rel="noopener noreferrer" onClick={() => { setPhase("confirming"); watch(planId); }} className={primary}>
                          <Lock size={15} /> Continue to secure payment
                        </a>
                      </div>
                    )}

                    {phase === "error" && !embed?.url && !hostedUrl && (
                      <div className="py-6"><button type="button" onClick={() => window.location.reload()} className={primary}>Try again</button></div>
                    )}
                  </div>
                </section>

                <p className="flex items-start justify-center gap-2 px-2 text-xs leading-relaxed text-muted">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0" />
                  <span>Your card details never touch our servers. By paying you agree to the <a href="https://www.agenticvnus.xyz/terms" className="underline">Terms</a> and <a href="https://www.agenticvnus.xyz/privacy" className="underline">Privacy Policy</a>.</span>
                </p>

                <details className={`${card} p-4 lg:hidden`}>
                  <summary className="cursor-pointer text-sm font-semibold text-ink">What you get with {plan.name}</summary>
                  <div className="mt-4">{perks}</div>
                </details>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
