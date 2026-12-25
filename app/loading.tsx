"use client";

// The small orange buddy is the FIRST screen only (Prince, 25 Dec): it
// paints once when the app opens. Later route changes keep the app's dark
// surface with no loader replay, so moving around feels instant, like a
// real app — never a website spinner between pages.
import { useEffect } from "react";
import BuddyLoader from "@/components/BuddyLoader";

// Client-session flag only: never read or written during SSR, where the
// module would be shared across requests.
let shownThisSession = false;

export default function Loading() {
  const replay = typeof window !== "undefined" && shownThisSession;
  useEffect(() => { shownThisSession = true; }, []);
  if (replay) {
    return <div className="fixed inset-0 z-[90] bg-[#0e0e0e]" aria-hidden="true" />;
  }
  return <BuddyLoader />;
}
