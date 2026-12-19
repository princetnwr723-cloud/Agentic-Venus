"use client";
// Pageview on every route change (autocapture-lite) + clicks on elements carrying
// data-track="<allowlisted event>" e.g. data-track="venus_dive_download_click".
// No-ops until NEXT_PUBLIC_POSTHOG_KEY / NEXT_PUBLIC_ANALYTICS_URL is set (lib/analytics.ts).
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { track, trackPageview, type FunnelEvent } from "@/lib/analytics";

export default function AnalyticsPageview() {
  const pathname = usePathname();
  const last = useRef("");
  useEffect(() => {
    if (!pathname || pathname === last.current) return;
    last.current = pathname;
    trackPageview(pathname);
  }, [pathname]);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-track]");
      const name = el?.getAttribute("data-track");
      if (name) track(name as FunnelEvent, { path: location.pathname.slice(0, 40) });
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);
  return null;
}
