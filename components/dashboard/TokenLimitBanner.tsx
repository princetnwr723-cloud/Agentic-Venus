"use client";

// 80% / 100% weekly-token banner. At 100% new agent work is blocked
// server-side; chats, history and files keep working, and the banner says so.
import { useState } from "react";
import Link from "next/link";
import { useAccess } from "@/lib/billing-client";

export default function TokenLimitBanner() {
  const access = useAccess();
  const [hidden, setHidden] = useState(false);
  const t = access?.limits?.tokens;
  if (!t || hidden || (!t.warn80 && !t.exhausted)) return null;
  return (
    <div role="status" className={`fixed inset-x-3 top-3 z-[60] mx-auto max-w-xl rounded-2xl border px-4 py-3 shadow-panel sm:inset-x-0 ${t.exhausted ? "border-red-400/60 bg-panel text-ink" : "border-amber-400/60 bg-panel text-ink"}`}>
      <p className="text-[13px] leading-relaxed">
        {t.exhausted ? (
          <><strong>Weekly tokens used up.</strong> New agent work is paused until Monday. Your chats and files still work.</>
        ) : (
          <><strong>{Math.round(t.pctLeft)}% of this week&apos;s tokens left.</strong> It resets on Monday.</>
        )}
      </p>
      <div className="mt-2 flex gap-2">
        <Link href="/pricing" className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90">Upgrade</Link>
        {!t.exhausted && (
          <button onClick={() => setHidden(true)} className="rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2">Dismiss</button>
        )}
      </div>
    </div>
  );
}
