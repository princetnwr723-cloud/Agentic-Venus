"use client";

// The four plan cards (Free, Pro, Plus, Max). One component for the landing page, the public /pricing page, the plan page after sign-in
// and Settings → Plans, so every place (website and PC / desktop app) looks the same: Free is the light card, the paid plans are dark.
// Paid plans are bought through Gumroad (see lib/gumroad-server.ts).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Check, ChevronLeft, ChevronRight, Cloud, Cpu, KeyRound, LifeBuoy, Plug, Smartphone, Users, X } from "lucide-react";
import { PLANS, paidPlansOpen, type PlanDef, type PlanFeature, type PlanId } from "@/lib/plans";
import { isTrialPlan, trialOfferCopy } from "@/lib/trial-core";

const ICON: Record<string, ReactNode> = {
  "Unlimited teammates": <Bot size={16} />,
  "Invite your whole team for free": <Users size={16} />,
  "Bring your own AI": <Cpu size={16} />,
  "Cloud computer": <Cloud size={16} />,
  "Cloud computing": <Cloud size={16} />,
  "Your own E2B key needed": <KeyRound size={16} />,
  "E2B key not needed": <KeyRound size={16} />,
  "Desktop and mobile app": <Smartphone size={16} />,
  "MCP, apps and API": <Plug size={16} />,
  SSO: <KeyRound size={16} />,
  SLA: <LifeBuoy size={16} />,
};

const AI_CHIPS = ["Claude", "GPT", "Gemini"];

type Props = {
  /** the plan the person is on now (null = not known / signed out) */
  current?: PlanId | null;
  /** current plan was cancelled: it can be renewed instead of showing a dead "Current plan" */
  cancelled?: boolean;
  /** plan state still loading: buy buttons wait, so a paid user cannot buy twice */
  loading?: boolean;
  /** smaller cards, for the Settings window */
  compact?: boolean;
  onFree: () => void;
  onPaid: (id: PlanId) => void;
  freeLabel?: string;
  /**
   * $1/$5 trial offer: "eligible" = this signed-in first-time buyer,
   * "new" = signed-out visitor (offer is for new accounts, said plainly),
   * "none"/undefined = normal pricing only, no trial copy.
   */
  trialOffer?: "eligible" | "new" | "none";
};

function Row({ f, dark, compact }: { f: PlanFeature; dark: boolean; compact: boolean }) {
  const on = f.included;
  const tile = dark ? "border-white/10 bg-white/[0.04] text-white/80" : "border-black/10 bg-black/[0.03] text-black/70";
  const ring = on ? (dark ? "border-white/25 text-white/80" : "border-black/25 text-black/70") : dark ? "border-white/10 text-white/30" : "border-black/10 text-black/30";
  return (
    <li className={`flex items-center gap-3 ${on ? "" : "opacity-45"}`}>
      <span className={`flex shrink-0 items-center justify-center rounded-xl border ${tile} ${compact ? "h-8 w-8" : "h-9 w-9"}`}>{ICON[f.label] ?? <Check size={16} />}</span>
      <span className={`min-w-0 flex-1 leading-snug ${compact ? "text-[13px]" : "text-[14px] xl:text-[15px]"} ${dark ? "text-white" : "text-[#0b0b10]"}`}>
        {f.label}
        {f.note && <span className={`ml-1.5 ${compact ? "text-[11px]" : "text-[12.5px]"} ${dark ? "text-[#a9a3ff]" : "text-[#5b45f0]"}`}>{f.note}</span>}
        {f.label === "Bring your own AI" && on && (
          <span className="ml-2 inline-flex gap-1 align-middle">
            {AI_CHIPS.map((c) => (
              <span key={c} className={`rounded-full border px-1.5 py-px text-[9.5px] ${dark ? "border-white/15 text-white/60" : "border-black/15 text-black/50"}`}>{c}</span>
            ))}
          </span>
        )}
      </span>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${ring}`}>{on ? <Check size={13} /> : <X size={13} />}</span>
    </li>
  );
}

function Card({ p, props, open }: { p: PlanDef; props: Props; open: boolean }) {
  const { current, compact = false } = props;
  const dark = p.price > 0;
  const isCurrent = current === p.id;
  const currentPrice = current ? PLANS.find((x) => x.id === current)?.price ?? 0 : 0;
  const lower = !isCurrent && p.price < currentPrice;

  const shell = dark
    ? "border-white/10 bg-[#09090c] text-white shadow-[0_30px_80px_-40px_rgba(91,69,240,0.55)]"
    : "border-black/10 bg-white text-[#0b0b10] shadow-[0_24px_60px_-40px_rgba(0,0,0,0.5)]";
  const muted = dark ? "text-white/55" : "text-black/50";
  const trial = dark && open && !isCurrent && !lower && isTrialPlan(p.id) &&
    (props.trialOffer === "eligible" || props.trialOffer === "new") &&
    !(current && current !== "free")
    ? trialOfferCopy(p.id)
    : null;

  let cta: ReactNode;
  if (props.loading && dark) {
    cta = <div aria-disabled="true" className="w-full rounded-2xl border border-white/10 bg-white/[0.05] py-3.5 text-center text-[15px] font-medium text-white/55">Loading your plan…</div>;
  } else if (isCurrent && props.cancelled && dark && open) {
    cta = <button onClick={() => props.onPaid(p.id)} className="w-full rounded-2xl bg-gradient-to-b from-[#7a68ff] to-[#4630e6] py-3.5 text-[15px] font-semibold text-white shadow-[0_10px_30px_-8px_rgba(91,69,240,0.9)] transition hover:brightness-110">Renew {p.name}</button>;
  } else if (isCurrent) {
    cta = <div className={`w-full rounded-2xl border py-3.5 text-center text-[15px] font-medium ${dark ? "border-white/15 text-white/70" : "border-black/15 text-black/60"}`}>Current plan</div>;
  } else if (!dark) {
    cta = lower
      ? <div className="w-full rounded-2xl border border-black/10 py-3.5 text-center text-[15px] text-black/40">Included in your plan</div>
      : <button onClick={props.onFree} className="w-full rounded-2xl border border-black/15 bg-[#f4f4f6] py-3.5 text-[15px] font-medium text-[#0b0b10] shadow-sm transition hover:bg-[#ececf0]">{props.freeLabel ?? "Start for free"}</button>;
  } else if (!open) {
    cta = <div aria-disabled="true" className="w-full cursor-not-allowed rounded-2xl border border-white/10 bg-white/[0.05] py-3.5 text-center text-[15px] font-medium text-white/55">Coming soon</div>;
  } else if (lower) {
    cta = <div className="w-full rounded-2xl border border-white/10 py-3.5 text-center text-[15px] text-white/40">Lower than your plan</div>;
  } else {
    cta = <button onClick={() => props.onPaid(p.id)} className="w-full rounded-2xl bg-gradient-to-b from-[#7a68ff] to-[#4630e6] py-3.5 text-[15px] font-semibold text-white shadow-[0_10px_30px_-8px_rgba(91,69,240,0.9)] transition hover:brightness-110">{trial ? `Start ${p.name} trial` : current && current !== "free" ? `Upgrade to ${p.name}` : "Get started"}</button>;
  }

  return (
    <div className={`relative flex h-full flex-col rounded-[28px] border ${shell} ${compact ? "p-5" : "p-5 xl:p-7"}`}>
      <div className="flex items-center gap-2">
        <h3 className={`font-semibold tracking-tight ${compact ? "text-xl" : "text-2xl"}`}>{p.name}</h3>
        {p.badge && (
          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${dark ? "border-white/15 bg-white/[0.06] text-white/70" : "border-black/10 bg-black/[0.04] text-black/60"}`}>{p.badge}</span>
        )}
      </div>
      <p className={`mt-2 leading-snug ${muted} ${compact ? "min-h-[2.6rem] text-[13px]" : "min-h-[3rem] text-[14px] xl:text-[15px]"}`}>{p.tagline}</p>

      {trial ? (
        <>
          <p className={`mt-5 font-semibold tracking-tight ${compact ? "text-5xl" : "text-5xl xl:text-6xl"}`}>
            {trial.headline.split(" for ")[0]}
            <span className={`ml-2 align-middle font-normal ${muted} ${compact ? "text-[13px]" : "text-[15px]"}`}>for 3 days</span>
          </p>
          <p className={`mt-1.5 ${muted} ${compact ? "text-[13px]" : "text-[15px]"}`}>then ${p.price}/month{props.trialOffer === "new" ? " · new accounts" : ""}</p>
          <p className={`mt-2 leading-snug ${compact ? "text-[12px]" : "text-[13px]"} text-[#a9a3ff]`}>
            First full charge of ${p.price} on {trial.chargeDate}. {trial.cancelLine} {trial.hoursLine}
          </p>
        </>
      ) : (
        <>
          <p className={`mt-5 font-semibold tracking-tight ${compact ? "text-5xl" : "text-5xl xl:text-6xl"}`}>${p.price}</p>
          <p className={`mt-1.5 ${muted} ${compact ? "text-[13px]" : "text-[15px]"}`}>{p.price === 0 ? "forever, on your own keys" : "per month, billed monthly"}</p>
        </>
      )}

      <div className="mt-6">{cta}</div>
      <div className={`my-6 border-t border-dashed ${dark ? "border-white/15" : "border-black/15"}`} />

      <p className={`mb-4 ${muted} ${compact ? "text-[13px]" : "text-[15px]"}`}>Included</p>
      <ul className={`flex-1 ${compact ? "space-y-3" : "space-y-3.5"}`}>
        {p.features.map((f) => <Row key={f.label} f={f} dark={dark} compact={compact} />)}
      </ul>
    </div>
  );
}

const GAP = 16; // px between cards (matches gap-4 below)

/** Two plans at a time (one on a phone). Swipe, scroll, use the arrows or the dots to see the next two. */
export default function PlanCards(props: Props) {
  const open = paidPlansOpen();
  const rail = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);

  const measure = useCallback(() => {
    const el = rail.current;
    if (!el) return;
    const step = el.clientWidth + GAP;
    setPages(Math.max(1, Math.round((el.scrollWidth + GAP) / step)));
    setPage(Math.min(Math.round(el.scrollLeft / step), Math.max(0, Math.round((el.scrollWidth + GAP) / step) - 1)));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  function go(n: number) {
    const el = rail.current;
    if (!el) return;
    const to = Math.max(0, Math.min(pages - 1, n));
    el.scrollTo({ left: to * (el.clientWidth + GAP), behavior: "smooth" });
  }

  const arrow = "absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-panel text-ink shadow-panel transition hover:bg-panel2 disabled:pointer-events-none disabled:opacity-0 sm:flex";

  return (
    <div className="relative">
      <div
        ref={rail}
        onScroll={measure}
        dir="ltr"
        className="flex snap-x snap-mandatory items-stretch gap-4 overflow-x-auto scroll-smooth px-1 py-3 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {PLANS.map((p) => (
          <div key={p.id} className={`w-full shrink-0 snap-start ${props.compact ? "" : "sm:w-[calc(50%-8px)]"}`}>
            <Card p={p} props={props} open={open} />
          </div>
        ))}
      </div>

      {pages > 1 && (
        <>
          <button aria-label="Previous plans" onClick={() => go(page - 1)} disabled={page === 0} className={`${arrow} -left-3 lg:-left-5`}><ChevronLeft size={20} /></button>
          <button aria-label="Next plans" onClick={() => go(page + 1)} disabled={page >= pages - 1} className={`${arrow} -right-3 lg:-right-5`}><ChevronRight size={20} /></button>
          <div className="mt-2 flex items-center justify-center gap-2">
            {Array.from({ length: pages }).map((_, i) => (
              <button key={i} aria-label={`Plans page ${i + 1}`} onClick={() => go(i)} className={`h-2 rounded-full transition-all ${i === page ? "w-6 bg-gold" : "w-2 bg-line"}`} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
