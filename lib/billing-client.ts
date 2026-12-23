"use client";
// Browser helpers for the plan state. The SERVER decides everything (lib/billing-server.ts); this only reads it to show the right screen.
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import type { PlanId } from "@/lib/plans";

export type Access = "free" | "paid";
export type AccessInfo = {
  access: Access;
  /** Trial-only: true = may run the agent (owner/paid/trial). false = upgrade screen; history/files stay readable. */
  canRun?: boolean;
  upgradeRequired?: boolean;
  plan: PlanId;
  renewsAt: number | null;
  cancelled: boolean;
  /** renewal payment failed; plan is in its grace window */
  pastDue?: boolean;
  provider?: string | null;
  /** real cloud-computer usage from the server summary (Settings plan card) */
  pc?: { usedSeconds: number; limitSeconds: number | null; pct: number; alwaysOn?: boolean };
  windowEndsAt?: number | null;
  cloudHours?: number | null;
  managed?: boolean;
  machine?: { vCpu: number; ramGiB: number };
  /** false = the plan's bigger browser template is not set up yet; browsers run at the standard size for now */
  machineConfigured?: boolean;
  /** $1/$5 trial running now (null/absent otherwise) */
  trial?: {
    active: boolean; plan: PlanId; endsAt: number; daysLeft: number;
    chargeAmount: number; chargeDate: string; hoursCap: number;
    cancelled: boolean; reminder: boolean;
  } | null;
  /** first-time buyer: show the trial offer on pricing/checkout */
  trialEligible?: boolean;
  /** Full limits picture from the server (lib/plan-limits.ts). Coworkers are unlimited. */
  limits?: LimitsInfo;
  tokens?: { used: number; limit: number | null; pct: number; pctLeft?: number; warn80?: boolean; exhausted?: boolean; resetsAt?: number; estimated?: boolean };
};

export type LimitsInfo = {
  coworkers: "unlimited";
  parallelAgents: number;
  groupMax: number;
  parallelCloudBrowsers: number;
  uploadMaxMB: number;
  tokens: { used: number; limit: number | null; pctUsed: number; pctLeft: number; warn80: boolean; exhausted: boolean; resetsAt: number; estimated: boolean };
  cloud: { usedHours: number; limitHours: number | null; ownE2bKey: boolean; pctUsed: number; pctLeft: number; warn80: boolean; exhausted: boolean };
  dive: {
    combined: boolean; sessionCapMinutes: number; resetsAt: number;
    inChat: { usedMinutes: number; limitMinutes: number | null; minutesLeft: number | null; pctLeft: number };
    standalone: { usedMinutes: number; limitMinutes: number | null; minutesLeft: number | null; pctLeft: number };
  };
  pcAgent: { usedHours: number; limitHours: number | null; pcsConnected: number; parallelPcAgents: number; pctUsed: number; pctLeft: number; warn80: boolean; exhausted: boolean };
  storage: { usedGB: number; limitGB: number | null; pctUsed: number; pctLeft: number; warn80: boolean; exhausted: boolean };
};

let cache: { at: number; uid: string; v: AccessInfo } | null = null;

/** Reads the plan state. `fresh` skips the 15-second cache; `sync` also asks Paddle directly (use it right after a payment). */
export async function fetchAccess(uid: string, o: { fresh?: boolean; sync?: boolean } = {}): Promise<AccessInfo | null> {
  if (!o.fresh && !o.sync && cache && cache.uid === uid && Date.now() - cache.at < 15_000) return cache.v;
  try {
    const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o.sync ? { sync: true } : {}) });
    if (!r.ok) return null;
    const d = await r.json();
    const v: AccessInfo = {
      access: d.access === "paid" ? "paid" : "free", canRun: d.canRun !== false && d.access === "paid", upgradeRequired: d.access !== "paid",
      plan: d.plan, renewsAt: d.renewsAt ?? null, cancelled: Boolean(d.cancelled),
      pastDue: Boolean(d.pastDue), provider: d.provider ?? null,
      pc: d.pc, windowEndsAt: d.windowEndsAt ?? null, cloudHours: d.cloudHours ?? null, managed: Boolean(d.managed), machine: d.machine, machineConfigured: d.machineConfigured,
      trial: d.trial ?? null, trialEligible: Boolean(d.trialEligible), limits: d.limits, tokens: d.tokens,
    };
    cache = { at: Date.now(), uid, v };
    return v;
  } catch { return null; }
}

export const forgetAccess = () => { cache = null; };

/** The account's access, refreshed when the tab comes back to the front. null = still loading (or the server could not be reached). */
export function useAccess(): AccessInfo | null {
  const { user } = useAuth();
  const [v, setV] = useState<AccessInfo | null>(null);
  useEffect(() => {
    if (!user) { setV(null); return; }
    let dead = false;
    const load = () => { void fetchAccess(user.uid).then((a) => { if (!dead && a) setV(a); }); };
    load();
    const on = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", on);
    return () => { dead = true; document.removeEventListener("visibilitychange", on); };
  }, [user]);
  return v;
}

/** Tells the page to show the "plan limit / choose a plan" popup (LimitModal listens for this). */
export const announce = (message: string) => window.dispatchEvent(new CustomEvent("venus:limit", { detail: { message } }));
