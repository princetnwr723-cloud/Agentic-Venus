"use client";
// Browser helpers for the plan state. The SERVER decides everything (lib/billing-server.ts); this only reads it to show the right screen.
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import type { PlanId } from "@/lib/plans";

export type Access = "none" | "trial" | "paid";
export type AccessInfo = {
  access: Access;
  plan: PlanId;
  trialUsed: boolean;
  trial: { endsAt: number | null; chatsMax: number; chatsUsed: number; days: number; plan: PlanId } | null;
  renewsAt: number | null;
  cancelled: boolean;
};

let cache: { at: number; uid: string; v: AccessInfo } | null = null;

/** Reads the plan state. `fresh` skips the 15-second cache; `sync` also asks Gumroad directly (use it right after a payment). */
export async function fetchAccess(uid: string, o: { fresh?: boolean; sync?: boolean } = {}): Promise<AccessInfo | null> {
  if (!o.fresh && !o.sync && cache && cache.uid === uid && Date.now() - cache.at < 15_000) return cache.v;
  try {
    const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o.sync ? { sync: true } : {}) });
    if (!r.ok) return null;
    const d = await r.json();
    const v: AccessInfo = {
      access: d.access === "trial" || d.access === "paid" ? d.access : "none",
      plan: d.plan, trialUsed: Boolean(d.trialUsed), trial: d.trial ?? null, renewsAt: d.renewsAt ?? null, cancelled: Boolean(d.cancelled),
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

/** Tells the page to show the "trial / plan limit" popup (LimitModal listens for this). */
export const announce = (message: string) => window.dispatchEvent(new CustomEvent("venus:limit", { detail: { message } }));
