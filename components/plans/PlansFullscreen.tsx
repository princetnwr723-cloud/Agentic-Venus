"use client";
// The plans page in full screen, opened from Settings. Rendered in a portal so the Settings side panel's size rules do not squash it.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import Logo from "@/components/Logo";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import PlansPanel from "@/components/dashboard/PlansPanel";

export default function PlansFullscreen({ open, onClose, onNavigate }: { open: boolean; onClose: () => void; onNavigate?: () => void }) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", key); };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-bg pb-[calc(var(--sab)+24px)] pt-[calc(var(--sat)+0px)] text-ink" role="dialog" aria-label="Plans">
      <header className="sticky top-0 z-10 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1760px] items-center justify-between px-4 py-3 sm:px-6">
          <Logo size={18} />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <button onClick={onClose} aria-label="Close plans" className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted hover:bg-panel hover:text-ink"><X size={18} /></button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 pt-8 sm:px-6">
        <div className="mx-auto mb-8 max-w-2xl text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">Plans</p>
          <h2 className="mt-2 text-4xl font-semibold tracking-tight md:text-5xl">Choose your plan</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">Two plans at a time. Slide to see the next two.</p>
        </div>
        <PlansPanel compact={false} onNavigate={() => { onClose(); onNavigate?.(); }} />
      </div>
    </div>,
    document.body
  );
}
