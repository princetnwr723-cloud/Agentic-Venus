"use client";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { ToastDetail } from "@/lib/toast";
import { friendlyErrorText } from "@/lib/friendly-error";

/** Shows the messages sent with toast(). Mount it once on a screen. */
export default function ToastHost() {
  const [t, setT] = useState<ToastDetail | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ToastDetail>).detail;
      if (!d?.message) return;
      setT(d);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setT(null), d.ms ?? 6000);
    };
    window.addEventListener("venus:toast", on);
    return () => { window.removeEventListener("venus:toast", on); if (timer.current) clearTimeout(timer.current); };
  }, []);
  if (!t) return null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--sab,0px)+1.25rem)] z-[120] flex justify-center px-4">
      <div className="cc-in pointer-events-auto flex max-w-[92vw] items-center gap-3 rounded-2xl border border-line bg-panel2 py-2.5 pl-4 pr-2.5 text-sm text-ink shadow-2xl">
        <span className="min-w-0 break-words">{friendlyErrorText(t.message)}</span> {/* plain English only: raw errors never reach a toast */}
        {t.action && (
          <button type="button" onClick={() => { t.action?.run(); setT(null); }} className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white">{t.action.label}</button>
        )}
        <button type="button" onClick={() => setT(null)} aria-label="Dismiss" className="shrink-0 rounded-full p-1 text-muted hover:text-ink"><X size={14} /></button>
      </div>
    </div>
  );
}
