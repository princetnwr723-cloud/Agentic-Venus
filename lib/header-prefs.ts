"use client";
// Which buttons the dashboard header shows (at most three, beside the buddy). The rest stay in Settings and the profile tools.
// Saved on this device (localStorage); changed from About → "Header buttons".
import { useSyncExternalStore } from "react";

export const HEADER_BUTTONS: Array<{ key: string; label: string; hint: string }> = [
  { key: "pc", label: "Browser", hint: "Your cloud browser" },
  { key: "routines", label: "Routines", hint: "Scheduled tasks" },
  { key: "connectors", label: "Connectors", hint: "Link your tools" },
  { key: "team", label: "Team", hint: "Teammates working together" },
  { key: "autopilot", label: "Proposals & meetings", hint: "Yes / No cards and the notetaker" },
  { key: "artifacts", label: "Artifacts", hint: "Pages, apps, slides, videos" },
  { key: "skills", label: "Memory & Skills", hint: "What it knows" },
  { key: "runs", label: "Runs", hint: "Background tasks" },
  { key: "vmaps", label: "Vmaps", hint: "Maps & leads" },
  { key: "vpassword", label: "vPassword", hint: "Logins vault" },
];

/** The header as it ships: browser, routines, connectors. At most three fit beside the buddy. */
export const DEFAULT_HEADER = ["pc", "routines", "connectors"];
export const MAX_HEADER_BUTTONS = 3;

const KEY = "av:header-buttons";
const subs = new Set<() => void>();
let cache: string | null = null;
let cacheRaw: string | null | undefined;

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cacheRaw && cache !== null) return JSON.parse(cache);
    cacheRaw = raw;
    if (!raw) { cache = JSON.stringify(DEFAULT_HEADER); return DEFAULT_HEADER; }
    const arr = JSON.parse(raw);
    const ok = Array.isArray(arr) ? [...new Set(arr.filter((k) => HEADER_BUTTONS.some((b) => b.key === k)))].slice(0, MAX_HEADER_BUTTONS) : DEFAULT_HEADER;
    cache = JSON.stringify(ok);
    return ok;
  } catch { return DEFAULT_HEADER; }
}

export function setHeaderButtons(keys: string[]) {
  const clean = [...new Set(keys.filter((k) => HEADER_BUTTONS.some((b) => b.key === k)))].slice(0, MAX_HEADER_BUTTONS);
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* private mode: not remembered */ }
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) f(); };
  window.addEventListener("storage", onStorage);
  return () => { subs.delete(f); window.removeEventListener("storage", onStorage); };
};

let lastSnap = "";
const snapshot = () => { const s = JSON.stringify(read()); lastSnap = s; return s; };

/** Keys of the buttons shown on the header. */
export function useHeaderButtons(): string[] {
  const s = useSyncExternalStore(subscribe, snapshot, () => JSON.stringify(DEFAULT_HEADER));
  void lastSnap;
  return JSON.parse(s);
}
