"use client";

// Any screen that crashes lands here: one calm English message, a real retry,
// and a full recovery (clear temporary data + reload). Raw errors are logged
// to the console only — never shown.
import { useEffect } from "react";
import { recoverApp } from "@/lib/autorepair/client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("[app] screen error", error); }, [error]);
  return (
    <div className="mx-auto mt-24 max-w-sm rounded-2xl border border-line bg-panel p-5 text-center">
      <p className="text-sm font-medium text-ink">This screen hit a problem.</p>
      <p className="mt-1 text-xs text-muted">Your chats and work are safe. Try again, or let me clear the temporary data and reopen it.</p>
      <div className="mt-3 flex items-center justify-center gap-2">
        <button type="button" onClick={reset} className="rounded-full border border-line px-4 py-1.5 text-[13px] text-ink">Try again</button>
        <button type="button" onClick={() => { void recoverApp().then((did) => { if (!did) reset(); }); }} className="rounded-full bg-gold px-4 py-1.5 text-[13px] font-semibold text-black">Fix it</button>
      </div>
    </div>
  );
}
