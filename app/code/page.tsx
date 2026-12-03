"use client";

// Venus Code is merged into Apps: there is no separate Code page any more.
// Old links (/code?chat=..&project=..) land on the dashboard with the Apps panel open on that app.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { appsLink } from "@/lib/open-apps";

export default function CodeRedirect() {
  const router = useRouter();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const chat = q.get("chat");
    router.replace(chat ? appsLink(chat, q.get("project") || undefined) : "/dashboard");
  }, [router]);
  return <div className="flex h-[100dvh] items-center justify-center bg-bg text-sm text-muted">Opening Apps…</div>;
}
