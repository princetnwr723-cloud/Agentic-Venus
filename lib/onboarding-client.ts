"use client";

// Client side of /api/onboarding. The auth token rides along via secure-fetch
// (installed in lib/auth-context); uid is sent too for the dev fallback.
// Neither helper throws: a failed check must read as "unknown", never as
// "show the panel", or a server hiccup brings back the every-open panel.
import { parseOnboardingServerState, type OnboardingServerState } from "@/lib/onboarding-core";

export async function fetchOnboardingState(
  uid: string,
): Promise<{ ok: boolean; state: OnboardingServerState | null }> {
  try {
    const res = await fetch(`/api/onboarding?uid=${encodeURIComponent(uid)}`, { cache: "no-store" });
    if (!res.ok) return { ok: false, state: null };
    const d = await res.json().catch(() => ({}));
    return { ok: true, state: parseOnboardingServerState(d?.state) };
  } catch { return { ok: false, state: null }; }
}

export async function saveOnboardingState(uid: string, state: OnboardingServerState): Promise<void> {
  try {
    await fetch("/api/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid, state }),
      keepalive: true, // the write still lands if the app is closed right after tapping X
    });
  } catch { /* local cache still guards this device; next open backfills */ }
}
