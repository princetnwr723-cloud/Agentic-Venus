"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { PLANS, nextPlan, paidPlansOpen } from "@/lib/plans";

type Info = { what: string; plan: string; resetAt: number | null; trialOnly?: boolean };

/** The server message looks like: "AI token limit reached on the Pro plan. It refreshes in 3.5 hours. Upgrade to Plus in Settings → Plans." Trial-only refusals say "Start your trial to run your agent: $1 for 3 days, then $29/mo." */
function parse(message: string): Info {
  if (/start your trial to run your agent/i.test(message)) return { what: "trial", plan: "Pro", resetAt: null, trialOnly: true };
  const what = /^(.+?) limit reached/i.exec(message)?.[1] ?? "usage";
  const plan = /on the (.+?) plan/i.exec(message)?.[1] ?? "Free";
  const m = /refreshes in ([\d.]+) (min|hour|day)/i.exec(message);
  const unit = m ? m[2].toLowerCase() : "";
  const ms = m ? Number(m[1]) * (unit === "min" ? 60_000 : unit === "day" ? 86_400_000 : 3_600_000) : 0;
  return { what, plan, resetAt: ms ? Date.now() + ms : null };
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Shows "Upgrade to keep going" whenever any request is stopped by a plan limit. Mounted once in the root layout. */
export default function LimitModal() {
  const router = useRouter();
  const [info, setInfo] = useState<Info | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const message = String((e as CustomEvent).detail?.message ?? "");
      if (message) setInfo(parse(message));
    };
    window.addEventListener("venus:limit", on);
    return () => window.removeEventListener("venus:limit", on);
  }, []);

  if (!info) return null;

  const current = PLANS.find((p) => p.name.toLowerCase() === info.plan.toLowerCase()) ?? PLANS[1];
  const next = info.trialOnly ? PLANS.find((p) => p.id === "pro") ?? null : nextPlan(current.id);
  const close = () => setInfo(null);
  const what = /^ai token$/i.test(info.what) ? "AI usage" : /computer agent time/i.test(info.what) ? "cloud computing hours" : info.what.toLowerCase();
  const canBuy = paidPlansOpen();

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onClick={close}>
      <div className="relative w-full max-w-lg rounded-xl2 border border-line bg-panel p-6" onClick={(e) => e.stopPropagation()}>
        <button onClick={close} aria-label="Close" className="absolute right-4 top-4 text-muted hover:text-ink"><X size={18} /></button>

        <h2 className="pr-8 text-xl font-semibold text-ink">{info.trialOnly ? "Start your trial to run your agent" : next ? "Upgrade to keep going" : "Limit reached"}</h2>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          {info.trialOnly ? <>$1 for 3 days, then $29/mo. Billed monthly, cancel anytime. Your chats, files and settings stay safe — you can view and export them anytime.</> : <>You hit your {what} limit on the {current.name} plan.{" "}</>}
          {!info.trialOnly && <>{info.resetAt ? `It resets ${new Date(info.resetAt).toDateString() === new Date().toDateString() ? "at " + clock(info.resetAt) : "on " + new Date(info.resetAt).toLocaleDateString()}` : "It resets soon"}{next ? (canBuy ? ", or you can upgrade for more hours." : ". Bigger plans are paused for a short while.") : "."}</>}
        </p>

        {next && (
          <div className="mt-4 rounded-lg border border-line bg-bg p-3">
            <p className="text-sm font-medium text-ink">{info.trialOnly ? `${next.name} · $1 for 3 days, then $${next.price}/mo` : `${next.name} · $${next.price}/month`}</p>
            <p className="mt-1 text-xs text-gold">Cloud computing: {next.rel}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">Bring your own AI. No E2B key needed.</p>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={close} className="rounded-lg border border-line px-4 py-2 text-sm text-ink hover:bg-panel2">{info.trialOnly ? "View my chats" : "Not now"}</button>
          {next && !canBuy && <span className="rounded-lg border border-line px-4 py-2 text-sm text-faint">Paused</span>}
          {next && canBuy && (
            <button
              onClick={() => { close(); router.push(`/checkout?plan=${next.id}`); }}
              className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90"
            >
              {info.trialOnly ? "Start for $1" : `Upgrade to ${next.name}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}