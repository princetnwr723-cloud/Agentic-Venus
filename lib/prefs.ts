"use client";
// Small on-device preferences used by Settings: notifications, keyboard shortcuts, auto-archive.
// One tiny store: every value lives in localStorage and every screen that reads it updates when it changes.
import { useSyncExternalStore } from "react";

type Defaults = {
  "notify.on": boolean;        // browser notifications when a coworker writes back
  "notify.away": boolean;      // ...but only when you are not looking at that chat
  "notify.sound": boolean;     // a short sound with each one
  "shortcuts.on": boolean;     // keyboard shortcuts
  "archive.days": number;      // archive coworkers idle for this many days (0 = never)
};
export const DEFAULTS: Defaults = { "notify.on": true, "notify.away": true, "notify.sound": true, "shortcuts.on": true, "archive.days": 0 };

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const kk = (k: keyof Defaults) => `av:pref:${k}`;

export function getPref<K extends keyof Defaults>(k: K): Defaults[K] {
  try {
    const raw = localStorage.getItem(kk(k));
    if (raw === null) return DEFAULTS[k];
    return (typeof DEFAULTS[k] === "number" ? (Number(raw) || 0) : raw === "1") as Defaults[K];
  } catch { return DEFAULTS[k]; }
}
export function setPref<K extends keyof Defaults>(k: K, v: Defaults[K]) {
  try { localStorage.setItem(kk(k), typeof v === "number" ? String(v) : v ? "1" : "0"); } catch { /* private mode */ }
  emit();
}
export function usePref<K extends keyof Defaults>(k: K): Defaults[K] {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => getPref(k),
    () => DEFAULTS[k],
  );
}
