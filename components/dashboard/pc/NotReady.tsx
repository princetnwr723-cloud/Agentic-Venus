"use client";

import { Loader2 } from "lucide-react";

/** Shown in a tab while this chat's computer is not running yet. */
export default function NotReady({ busy, onStart, what }: { busy: boolean; onStart: () => void; what: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
      {busy ? <Loader2 size={20} className="animate-spin text-muted" /> : null}
      <p className="text-sm text-ink">{busy ? "Starting this chat's computer…" : `${what} needs this chat's computer`}</p>
      {!busy && (
        <>
          <p className="max-w-xs text-xs leading-relaxed text-muted">
            Every chat has its own computer: its own browser, terminal and files. Start it and everything in these tabs works.
          </p>
          <button onClick={onStart} className="rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
            Start computer
          </button>
        </>
      )}
    </div>
  );
}
