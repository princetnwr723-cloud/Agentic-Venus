"use client";

// Trial-only gate (Prince, 23 Dec 2026). An account with no plan/trial sees
// this clear English trial screen after signup/login, once per session.
// It is never a trap: "View my chats" closes it and history, files and
// settings stay readable and exportable. A slim pill stays at the top so
// starting the trial is always one tap away. Paid, trial and owner accounts
// never see it. The server enforces the same rule (lib/paid-access-server.ts).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAccess } from "@/lib/billing-client";
import Logo from "@/components/Logo";

const PLANS = [
  { id: "pro", name: "Pro", trial: "$1 for 3 days, then $29/mo", start: "Start for $1", monthly: "$29/mo" },
  { id: "plus", name: "Plus", trial: "$1 for 3 days, then $59/mo", start: "Start for $1", monthly: "$59/mo" },
  { id: "max", name: "Max", trial: "$5 for 3 days, then $100/mo", start: "Start for $5", monthly: "$100/mo" },
] as const;

export default function TrialGate() {
  const { user } = useAuth();
  const access = useAccess();
  const router = useRouter();
  const [dismissed, setDismissed] = useState(true); // until the session flag is read: no flash

  const needsPlan = Boolean(user && access && access.access !== "paid");
  const flag = user ? `av:trial-gate-seen:${user.uid}` : "";

  useEffect(() => {
    if (!flag) return;
    try { setDismissed(sessionStorage.getItem(flag) === "1"); }
    catch { setDismissed(false); }
  }, [flag]);

  if (!needsPlan) return null;

  const dismiss = () => {
    try { sessionStorage.setItem(flag, "1"); } catch { /* private mode */ }
    setDismissed(true);
  };
  const eligible = access?.trialEligible !== false;

  if (dismissed) {
    return (
      <div className="fixed inset-x-3 top-3 z-[55] mx-auto flex w-fit max-w-[calc(100vw-24px)] items-center gap-2 rounded-full border border-line bg-panel py-1.5 pl-4 pr-1.5 shadow-panel">
        <span className="truncate text-[12.5px] text-ink">
          {eligible ? "$1 for 3 days, then $29/mo" : "Start a plan to run your agent"}
        </span>
        <button
          onClick={() => router.push("/choose-plan")}
          className="shrink-0 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4630e6] px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:brightness-110"
        >
          {eligible ? "Start for $1" : "See plans"}
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Start your trial">
      <div className="relative mx-auto my-4 w-full max-w-2xl rounded-[28px] border border-line bg-panel p-5 text-ink shadow-panel sm:my-10 sm:p-8">
        <button onClick={dismiss} aria-label="Close" className="absolute right-4 top-4 text-muted hover:text-ink">
          <X size={18} />
        </button>
        <div className="flex items-center gap-3">
          <Logo size={20} />
          {/* the buddy stands alone: no dots, no bubbles */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/buddies/daisy-teal.webp" alt="" width={44} height={44} className="ml-auto mr-8 h-11 w-11 object-contain" />
        </div>
        <h2 className="mt-4 text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">
          Start your trial to run your agent
        </h2>
        <p className="mt-2 text-[14.5px] leading-relaxed text-muted">
          {eligible
            ? "$1 for 3 days, then $29/mo. Billed monthly, cancel anytime."
            : "Pick a plan to run your agent. Billed monthly, cancel anytime."}{" "}
          Your chats, files and settings stay safe — you can view and export them anytime.
        </p>
        <p className="mt-2 text-[14.5px] leading-relaxed text-muted">
          Next step after you start: connect your own Claude or ChatGPT plan, or your own API key.
          The model is always yours — AgenticVenus covers your cloud computer, not model usage.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {PLANS.map((p) => (
            <div key={p.id} className="flex flex-col rounded-2xl border border-line bg-bg p-4">
              <p className="text-[15px] font-semibold">{p.name}</p>
              <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-muted">
                {eligible ? p.trial : p.monthly}
                <br />Billed monthly
              </p>
              <button
                onClick={() => router.push(`/checkout?plan=${p.id}`)}
                className="mt-3 w-full rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4630e6] py-2.5 text-[13.5px] font-semibold text-white hover:brightness-110"
              >
                {eligible ? p.start : `Get ${p.name}`}
              </button>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button onClick={dismiss} className="rounded-full border border-line px-4 py-2.5 text-[13.5px] font-medium text-ink hover:bg-panel2">
            View my chats
          </button>
          <button onClick={() => router.push("/choose-plan")} className="rounded-full px-3 py-2.5 text-[13.5px] font-medium text-muted hover:text-ink">
            See all plan details
          </button>
        </div>
        <p className="mt-4 text-[12px] leading-relaxed text-faint">
          Watch the demo videos on the home page to see your agent at work before you start.
        </p>
      </div>
    </div>
  );
}
