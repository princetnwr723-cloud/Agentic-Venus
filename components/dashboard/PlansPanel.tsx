"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PlanCards from "@/components/plans/PlanCards";
import { fullName, paidPlansOpen, planById, type PlanId } from "@/lib/plans";
import { friendlyErrorText } from "@/lib/friendly-error";
import { openExternalPage } from "@/lib/auth-providers";

type Feat = { used: number; limit: number | null; resetsAt: number | null };
type Summary = {
  syncNote?: string;
  access?: "free" | "paid";
  managed?: boolean;
  plan: PlanId; status: string; cancelled: boolean; pastDue?: boolean; provider?: string | null;
  accessUntil?: number | null; renewsAt: number | null; rel: string; mult: number;
  windowHours: number; windowEndsAt: number;
  tokens: { pct: number };
  pc: { pct: number; alwaysOn: boolean; usedSeconds?: number; limitSeconds?: number | null };
  video: Feat;
  site: Feat;
  trial?: {
    active: boolean; plan: PlanId; endsAt: number; daysLeft: number;
    chargeAmount: number; chargeDate: string; hoursCap: number;
    cancelled: boolean; reminder: boolean;
  } | null;
  trialEligible?: boolean;
};

function Meter({ label, pct, text }: { label: string; pct: number; text: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs"><span className="text-muted">{label}</span><span className="text-ink">{text}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-panel2">
        <div className={`h-full rounded-full ${pct >= 90 ? "bg-red-400" : "bg-gold"}`} style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
    </div>
  );
}

const left = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.round(m / 1440)} days`;
};
const hrs = (sec: number) => `${Math.round((sec / 3600) * 10) / 10}h`;

export default function PlansPanel({ onNavigate, compact = true }: { onNavigate?: () => void; compact?: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState("");
  const [portal, setPortal] = useState(false);

  function load(sync = false) {
    return fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sync ? { sync: true } : {}) })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setErr(String(d.error));
        else { setErr(""); setS(d); setNote(d.syncNote ? String(d.syncNote) : ""); }
      })
      .catch(() => setErr("Could not load your plan."));
  }

  useEffect(() => { load(); }, []);

  async function syncNow() {
    if (syncing) return;
    setSyncing(true);
    await load(true);
    setSyncing(false);
  }

  async function openPortal() {
    if (portal) return;
    setPortal(true);
    try {
      const r = await fetch("/api/billing/portal", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) throw new Error(d?.error || "Could not open the billing portal.");
      openExternalPage(d.url);
    } catch (e) {
      setErr(friendlyErrorText(e, "Could not open the billing portal."));
    }
    setPortal(false);
  }

  const current = planById(s?.plan ?? "free");
  const isPaidNow = s?.access === "paid";
  const limitSec = s?.pc.limitSeconds ?? null;

  return (
    <div>
      {err && <p className="mb-3 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{err}</p>}

      {s && (
        <div className="mb-5 rounded-xl border border-line bg-bg p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 break-words text-sm font-medium text-ink">{fullName(current)} <span className="ml-1 text-xs text-gold">{current.rel}</span></p>
            <span className="min-w-0 break-words text-right text-[11px] leading-relaxed text-faint">
              {!isPaidNow ? "No plan yet — start your trial to run your agent" : s.trial?.active ? (s.trial.cancelled ? `Trial cancelled · ends ${s.trial.chargeDate}, no charge` : `Trial · ${s.trial.daysLeft} day${s.trial.daysLeft === 1 ? "" : "s"} left`) : s.pastDue ? `Payment failed · active until ${s.accessUntil ? new Date(s.accessUntil).toLocaleDateString() : "the grace period ends"}` : s.cancelled ? `Cancelled · active until ${s.renewsAt ? new Date(s.renewsAt).toLocaleDateString() : "period end"}` : `Renews ${s.renewsAt ? new Date(s.renewsAt).toLocaleDateString() : "monthly"}`}
            </span>
          </div>
          {isPaidNow && s.trial?.active && (
            <p className={`mb-3 rounded-lg border px-3 py-2 text-xs leading-relaxed ${s.trial.reminder ? "border-gold/60 bg-gold/10 text-ink" : "border-line bg-panel text-muted"}`}>
              {s.trial.cancelled
                ? <>{current.name} trial cancelled · until {s.trial.chargeDate}, then your agent pauses. Your chats and files stay safe.</>
                : <>{s.trial.reminder ? "Reminder: " : ""}{current.name} trial · {s.trial.hoursCap} cloud hours · then ${s.trial.chargeAmount}/mo from {s.trial.chargeDate} · cancel anytime below.</>}
            </p>
          )}
          {isPaidNow && s.pastDue && (
            <p className="mb-3 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs leading-relaxed text-red-300">
              Your last renewal payment failed, so your plan is in its grace period. Update your card in Manage subscription below to keep it running; access continues until {s.accessUntil ? new Date(s.accessUntil).toLocaleDateString() : "the grace period ends"}.
            </p>
          )}
          {isPaidNow && limitSec ? (
            <>
              <Meter label={s.trial?.active ? "Cloud computing in your trial" : "Cloud computing this month"} pct={s.pc.pct} text={`${hrs(s.pc.usedSeconds ?? 0)} of ${hrs(limitSec)}`} />
              <p className="mt-3 text-[11px] text-faint">{s.trial?.active ? "Full monthly hours start after the trial." : `The cloud computer is included, no E2B key needed. Your hours refresh in ${left(s.windowEndsAt - Date.now())}.`}</p>
            </>
          ) : isPaidNow ? (
            <p className="text-[11px] text-faint">Cloud computer included, no E2B key needed.</p>
          ) : (
            <p className="text-[11px] leading-relaxed text-faint">Start your trial to run your agent: $1 for 3 days, then $29/mo. Every plan includes the cloud computer and is paid securely through Whop, inside the app. Your chats, files and settings stay readable without a plan.</p>
          )}
        </div>
      )}

      <PlanCards
        compact={compact}
        loading={!s}
        cancelled={Boolean(s?.cancelled)}
        current={isPaidNow ? current.id : null}
        onFree={() => onNavigate?.()}
        onPaid={(id) => { onNavigate?.(); router.push(`/checkout?plan=${id}`); }}
        freeLabel="View my chats"
        trialOffer={s?.trialEligible ? "eligible" : s ? "none" : undefined}
      />

      {paidPlansOpen() && (
        <div className="mt-4 rounded-lg border border-line bg-bg p-3">
          <p className="text-[11px] leading-relaxed text-muted">Paid but your plan does not show? Payments switch on automatically once Whop confirms them, usually within a minute.</p>
          {note && <p className="mt-2 text-[11px] leading-relaxed text-gold">{note}</p>}
          <button onClick={syncNow} disabled={syncing} className="mt-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2 disabled:opacity-60">{syncing ? "Checking…" : "Sync my purchase"}</button>
        </div>
      )}
      {isPaidNow && s?.status !== "none" && (
        <div className="mt-4">
          <button onClick={openPortal} disabled={portal} className="rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2 disabled:opacity-60">{portal ? "Opening…" : "Manage subscription"}</button>
          <p className="mt-2 text-[11px] leading-relaxed text-faint">Cancel, change your card or download receipts from the manage page. Cancelling keeps your plan until the paid period ends. If you move to a bigger plan, the older subscription is set to stop renewing so you are not billed twice.</p>
        </div>
      )}
    </div>
  );
}
