"use client";
// Checkout, built around Whop's embedded payment form.
// Phone: one clean column — compact plan header, payment form, one trust line.
// PC: summary left, payment right. The Whop embed carries the live price in the
// buyer's currency and the promo-code entry; our summary shows the plan price
// once, clearly, and never repeats it in a second card below the form.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft, Check, Loader2, Lock } from "lucide-react";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import { fullName, isPaid, paidPlansOpen, planById, sellablePlans, type PlanId } from "@/lib/plans";
import { track } from "@/lib/analytics";
import { signInPath } from "@/lib/app-home";
import { isTrialPlan, trialOfferCopy, TRIAL_PRICE } from "@/lib/trial-core";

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
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedRef = useRef(false);

  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  /** Asks the server once whether the plan is active (the Whop webhook switches it on). */
  const check = useCallback(async (forPlan: PlanId, sync = false): Promise<boolean> => {
    try {
      const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sync ? { sync: true } : {}) });
      const d = await r.json();
      if (d.plan === forPlan && d.access === "paid") {
        if (timer.current) clearInterval(timer.current);
        setPhase("done");
        return true;
      }
    } catch { /* try again later */ }
    return false;
  }, []);

  /** Quiet auto-checking after a payment attempt; the calm status line only
      appears if confirmation is slow, never before paying. */
  const watch = useCallback((forPlan: PlanId) => {
    if (timer.current) clearInterval(timer.current);
    const started = Date.now();
    let tick = 0;
    timer.current = setInterval(async () => {
      tick += 1;
      if (await check(forPlan, tick % 4 === 0)) return;
      if (Date.now() - started > 25_000) setSlowConfirm(true);
      if (Date.now() - started > 10 * 60_000 && timer.current) clearInterval(timer.current);
    }, 5000);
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
      const tab = window.open(String(d.url), "_blank", "noopener");
      if (!tab) {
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

  const summary = (
    <section aria-label="Order summary" className="rounded-2xl border border-line bg-panel p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <Logo size={26} />
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold leading-tight text-ink">{fullName(plan)}</h1>
          <p className="text-xs text-muted">{showTrial && offer ? `${offer.hoursLine}` : `${plan.cloudHours} cloud hours every month · cancel anytime`}</p>
        </div>
        <p className="ml-auto shrink-0 text-right">
          {showTrial && offer ? (
            <>
              <span className="text-xl font-semibold text-ink">{offer.headline.split(" for ")[0]}</span>
              <span className="text-xs text-muted"> for 3 days, then ${plan.price}/month</span>
            </>
          ) : (
            <>
              <span className="text-xl font-semibold text-ink">${plan.price}</span>
              <span className="text-xs text-muted"> / month</span>
            </>
          )}
        </p>
      </div>

      <ul className="mt-5 hidden space-y-2 lg:block">
        {plan.perks.map((perk) => (
          <li key={perk} className="flex gap-2.5 text-sm text-ink">
            <Check size={16} className="mt-0.5 shrink-0 text-avatar-teal" />{perk}
          </li>
        ))}
      </ul>

      <div className="mt-5 space-y-1.5 border-t border-line pt-4 text-sm">
        {showTrial && offer ? (
          <>
            <div className="flex items-center justify-between"><span className="text-muted">{fullName(plan)} · 3-day trial</span><span className="text-ink">{offer.headline.split(" for ")[0]}</span></div>
            <div className="flex items-center justify-between"><span className="text-muted">Then {fullName(plan)} · monthly from {offer.chargeDate}</span><span className="text-ink">${plan.price}/month</span></div>
            <div className="flex items-center justify-between text-xs text-faint"><span>Taxes</span><span>calculated at checkout</span></div>
            <div className="flex items-center justify-between pt-1.5"><span className="font-medium text-ink">Total today</span><span className="text-base font-semibold text-ink">{offer.headline.split(" for ")[0]}</span></div>
            <p className="text-[11px] leading-relaxed text-faint">
              Your card is charged ${plan.price} automatically on {offer.chargeDate}, then every month until you cancel.{" "}
              {offer.cancelLine} The payment form shows the exact amount in your currency.
            </p>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between"><span className="text-muted">{fullName(plan)} · monthly</span><span className="text-ink">${plan.price}</span></div>
            <div className="flex items-center justify-between text-xs text-faint"><span>Taxes</span><span>calculated at checkout</span></div>
            <div className="flex items-center justify-between pt-1.5"><span className="font-medium text-ink">Total today</span><span className="text-base font-semibold text-ink">${plan.price}</span></div>
            <p className="text-[11px] text-faint">Renews every month until you cancel. The payment form shows the exact amount in your currency.</p>
          </>
        )}
      </div>

      {phase !== "confirming" && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-faint">Change plan</p>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Change plan">
            {sellablePlans().map((p) => (
              <button
                key={p.id}
                onClick={() => { if (p.id !== planId) window.location.assign(`/checkout?plan=${p.id}`); }}
                aria-pressed={p.id === planId}
                className={`rounded-lg border px-2 py-2 text-center text-xs ${p.id === planId ? "border-gold bg-bg font-semibold text-ink" : "border-line text-muted hover:text-ink"}`}
              >
                {p.name}<span className="block text-[11px] font-normal text-faint">{trialEligible && isTrialPlan(p.id) ? `$${TRIAL_PRICE[p.id]} trial, then $${p.price}/mo` : `$${p.price}/mo`}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        <button onClick={() => router.push("/dashboard")} className="mb-5 flex items-center gap-1.5 text-xs text-muted hover:text-ink">
          <ArrowLeft size={14} /> Back to dashboard
        </button>

        {phase === "done" ? (
          <div className="mx-auto max-w-md rounded-2xl border border-avatar-teal/50 bg-panel p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-avatar-teal/20 text-avatar-teal"><Check size={24} /></div>
            <h1 className="text-xl font-semibold text-ink">{already || (showTrial ? `Your ${fullName(plan)} trial is active` : `${fullName(plan)} is active`)}</h1>
            <p className="mt-2 text-sm text-muted">
              {showTrial && offer
                ? `${offer.hoursLine} Your card is charged $${plan.price} on ${offer.chargeDate} unless you cancel before then in Settings → Plans.`
                : `${plan.cloudHours} cloud hours every month, cloud computer included, no E2B key needed. Thank you!`}
            </p>
            <button onClick={() => router.push("/dashboard")} className="mt-6 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90">Open AgenticVenus</button>
          </div>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-8">
            {summary}

            <section aria-label="Payment" className="min-w-0 rounded-2xl border border-line bg-panel p-4 sm:p-6">
              {err && (
                <p className="mb-4 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2.5 text-sm text-red-300">{err}</p>
              )}

              {phase === "loading" && (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted">
                  <Loader2 size={16} className="animate-spin" /> Loading secure checkout…
                </div>
              )}

              {phase === "confirming" && (
                <div className="py-10 text-center">
                  <Loader2 size={22} className="mx-auto animate-spin text-muted" />
                  <p className="mt-4 text-sm font-medium text-ink">Confirming your payment…</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                    This usually takes under a minute. Your plan switches on by itself — you can keep this page open.
                  </p>
                  {slowConfirm && (
                    <div className="mx-auto mt-5 max-w-sm">
                      <p className="text-xs leading-relaxed text-muted">
                        Still confirming. If you already paid, your plan is never lost — it appears here and in Settings → Plans as soon as Whop confirms.
                      </p>
                      <button onClick={checkNow} disabled={checking} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-line px-4 py-2 text-xs text-ink hover:bg-panel2 disabled:opacity-60">
                        {checking && <Loader2 size={12} className="animate-spin" />} Check again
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
                  <p className="mx-auto max-w-sm text-sm leading-relaxed text-muted">
                    The in-page checkout could not load. Pay on Whop&apos;s secure checkout page instead — your plan still switches on by itself.
                  </p>
                  <a
                    href={embed?.url || hostedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => { setPhase("confirming"); watch(planId); }}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90"
                  >
                    <Lock size={14} /> Continue to secure payment
                  </a>
                </div>
              )}

              {phase === "error" && !embed?.url && !hostedUrl && (
                <div className="py-6 text-center">
                  <button
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90"
                  >
                    Try again
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {phase !== "done" && (
          <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-faint">
            <Lock size={12} className="shrink-0" />
            Secure payment by Whop. Your card details never touch our servers. Cancel anytime in Settings → Plans.
          </p>
        )}
      </div>
    </div>
  );
}
