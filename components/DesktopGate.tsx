"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BuddyLoader from "@/components/BuddyLoader";
import { useAuth } from "@/lib/auth-context";

/**
 * The PC app opens the website's home page, which is only marketing. There it shows the buddy while it checks who is
 * signed in, then goes straight to the dashboard (signed in) or the login page. On the website nothing changes.
 * The layout marks the page data-desktop before the first paint, so the landing page never flashes.
 */
export default function DesktopGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [desktop, setDesktop] = useState(false);

  useEffect(() => { setDesktop("venusDesktop" in window); }, []);
  useEffect(() => {
    if (!desktop || loading) return;
    router.replace(user ? "/dashboard" : "/login");
  }, [desktop, loading, user, router]);

  if (desktop) return <BuddyLoader />;
  return <>{children}</>;
}
