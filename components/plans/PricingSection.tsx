"use client";

import PlanCards from "@/components/plans/PlanCards";
import { paidPlansOpen, type PlanId } from "@/lib/plans";

/** Heading + the three trial/plan cards + the small print. Used on /choose-plan (pricing page lives on the landing site). */
export default function PricingSection({ current, cancelled, loading, onFree, onPaid, freeLabel, title = "Simple pricing", id, trialOffer }: {
  current?: PlanId | null;
  cancelled?: boolean;
  loading?: boolean;
  onFree?: () => void;
  onPaid: (id: PlanId) => void;
  freeLabel?: string;
  title?: string;
  id?: string;
  trialOffer?: "eligible" | "new" | "none";
}) {
  const open = paidPlansOpen();
  return (
    <section id={id} className="mx-auto w-full max-w-[1760px] scroll-mt-24 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto mb-12 max-w-2xl text-center">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">Pricing</p>
        <h2 className="mt-2 text-4xl font-semibold tracking-tight text-ink md:text-5xl">{title}</h2>
        <p className="mt-4 text-[15px] leading-relaxed text-muted">
          Start your trial to run your agent: $1 for 3 days, then $29/mo. Every plan includes a cloud computer that is already set up for you, with 30, 60 or 100 hours every month.
        </p>
      </div>

      <div className="mx-auto max-w-5xl"><PlanCards current={current} cancelled={cancelled} loading={loading} onFree={onFree} onPaid={onPaid} freeLabel={freeLabel} trialOffer={trialOffer} /></div>

      <p className="mx-auto mt-8 max-w-2xl text-center text-[12px] leading-relaxed text-faint">
        Every plan is bring your own AI: provider fees and limits apply on your own account.
        {open ? " Payments are processed securely by Whop, inside the app. Cancel anytime." : " Plans are paused for a short while. Your chats, files and settings stay safe."}
      </p>
    </section>
  );
}
