"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { fetchAccess } from "@/lib/billing-client";
import { isNativeApp } from "@/lib/native";

// There is no free plan. Whoever is signed in but has no trial and no plan is sent to "Start your free trial"
// before they can open the app. The server enforces the same rule on every request, so this is only the friendly screen.
const PROTECTED = new Set(["dashboard", "m", "agent", "code", "venus", "missions", "runs", "account", "marketplace", "business", "vpassword", "channel-pay", "setup", "skills", "mcp", "vmaps"]);

/** Mounted once in the layout. */
export default function AccessGate() {
  const { user, loading } = useAuth();
  const path = usePathname() || "/";
  const router = useRouter();

  useEffect(() => {
    if (loading || !user) return;
    const first = path.split("/")[1] || "";
    const onTrialPage = first === "start-trial";
    if (!PROTECTED.has(first) && !onTrialPage) return;
    let dead = false;
    void fetchAccess(user.uid, { fresh: onTrialPage }).then((a) => {
      if (dead || !a) return; // server unreachable: do not lock anybody out because of a hiccup
      if (a.access === "none" && !onTrialPage) router.replace("/start-trial");
      if (a.access !== "none" && onTrialPage) router.replace(isNativeApp() ? "/m" : "/dashboard");
    });
    return () => { dead = true; };
  }, [user, loading, path, router]);

  return null;
}
