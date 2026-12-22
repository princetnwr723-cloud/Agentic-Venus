"use client";

import { useEffect, useSyncExternalStore } from "react";
import { HEADER_COMPACT_QUERY } from "@/lib/header-compact-core";

type Fn = () => void;

// ---- the chat-list drawer (phone). The header opens it, the sidebar shows it. ----
let drawerOpen = false;
const subs = new Set<Fn>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: Fn) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function openDrawer() {
  if (!drawerOpen) { drawerOpen = true; emit(); }
}
export function closeDrawer() {
  if (drawerOpen) { drawerOpen = false; emit(); }
}
export function useDrawer(): boolean {
  return useSyncExternalStore(subscribe, () => drawerOpen, () => false);
}

// ---- html[data-dash] switches on the phone look of the dashboard (see app/mobile.css). Reference-counted. ----
let dashUsers = 0;
export function useDashFlag() {
  useEffect(() => {
    dashUsers++;
    document.documentElement.setAttribute("data-dash", "1");
    return () => {
      dashUsers--;
      if (dashUsers <= 0) document.documentElement.removeAttribute("data-dash");
    };
  }, []);
}

// ---- true below Tailwind's md breakpoint (768px) ----
const mq = () => window.matchMedia("(max-width: 767px)");
const subMobile = (cb: Fn) => {
  const m = mq();
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
export function useIsMobile(): boolean {
  return useSyncExternalStore(subMobile, () => mq().matches, () => false);
}

// ---- compact chat header: phone + tablet (iPad) + narrow windows get ONE
// header orb; only a wide, fine-pointer PC keeps the saved header buttons.
// The exact rule lives in lib/header-compact-core.ts (pure, tested). ----
function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
/** True where the header collapses to the single orb (phone and tablet). SSR: false, like useIsMobile. */
export function useHeaderCompact(): boolean {
  return useMediaQuery(HEADER_COMPACT_QUERY);
}
/** True on tablet widths only (iPad portrait/landscape, incl. 1366px touch): compact but not phone. */
export function useIsTablet(): boolean {
  const compact = useHeaderCompact();
  const mobile = useIsMobile();
  return compact && !mobile;
}
// ---- full-screen chat (PC/tablet): the sidebar hides, only the chat page shows ----
// The header's two-lines button toggles it. On phone the drawer above does this job.
let sidebarHidden = false;
const sideSubs = new Set<Fn>();
export function toggleSidebar() {
  sidebarHidden = !sidebarHidden;
  sideSubs.forEach((f) => f());
}
export function useSidebarHidden(): boolean {
  return useSyncExternalStore(
    (f) => { sideSubs.add(f); return () => { sideSubs.delete(f); }; },
    () => sidebarHidden,
    () => false,
  );
}

// ---- header buddy size (profile → Buddy size). Default medium, a touch smaller than the old fixed 76. ----
export type BuddySize = "small" | "medium" | "large";
export const BUDDY_SIZES: Record<BuddySize, number> = { small: 56, medium: 68, large: 84 };
let buddySize: BuddySize = "medium";
let buddyLoaded = false;
const buddySubs = new Set<Fn>();
function loadBuddySize() {
  if (buddyLoaded || typeof window === "undefined") return;
  buddyLoaded = true;
  try {
    const v = localStorage.getItem("av:buddy-size");
    if (v === "small" || v === "medium" || v === "large") buddySize = v;
  } catch { /* private mode: medium it is */ }
}
export function setBuddySize(v: BuddySize) {
  loadBuddySize();
  buddySize = v;
  try { localStorage.setItem("av:buddy-size", v); } catch { /* ignore */ }
  buddySubs.forEach((f) => f());
}
export function useBuddySize(): BuddySize {
  loadBuddySize();
  return useSyncExternalStore(
    (f) => { buddySubs.add(f); return () => { buddySubs.delete(f); }; },
    () => buddySize,
    () => "medium" as BuddySize,
  );
}
