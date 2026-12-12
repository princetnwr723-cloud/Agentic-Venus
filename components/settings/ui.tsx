"use client";
// Small building blocks shared by every Settings section.
import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-3xl border border-line bg-panel p-5 shadow-panel ${className}`}>{children}</div>;
}

export function SectionTitle({ icon, children, hint }: { icon?: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <div className="mb-3 mt-8 first:mt-0">
      <h2 className="flex items-center gap-2.5 text-[17px] font-semibold text-ink">{icon && <span className="text-muted">{icon}</span>}{children}</h2>
      {hint && <p className="mt-1 text-sm leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}

/** one line of a card: label (+ hint) on the left, a control on the right */
export function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line/70 py-3.5 first:pt-0 last:border-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[15px] text-ink">{label}</div>
        {hint && <div className="mt-0.5 text-[13px] leading-relaxed text-muted">{hint}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-panel2 ring-1 ring-inset ring-line"}`}
    >
      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-2xl border border-line bg-bg p-1">
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={`rounded-xl px-3.5 py-1.5 text-sm transition-colors ${o.id === value ? "bg-accent font-medium text-white shadow-[0_4px_14px_rgba(91,76,245,0.3)]" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** a tiny picture of the app, drawn with CSS, used by the theme and accent cards */
export function MiniApp({ bg, panel, line, accent, className = "" }: { bg: string; panel: string; line: string; accent: string; className?: string }) {
  return (
    <div className={`relative aspect-[16/10] w-full overflow-hidden rounded-2xl ring-1 ring-black/10 ${className}`} style={{ background: bg }} aria-hidden="true">
      <div className="absolute inset-y-0 left-0 w-[28%] p-2" style={{ background: panel }}>
        <div className="mb-1.5 h-1.5 w-8 rounded-full" style={{ background: line }} />
        {[0, 1, 2].map((i) => <div key={i} className="mb-1 h-3 rounded-md" style={{ background: i === 1 ? accent : line, opacity: i === 1 ? 0.9 : 0.5 }} />)}
      </div>
      <div className="absolute inset-y-0 left-[28%] right-0 p-2">
        <div className="mb-1 ml-auto h-3 w-[55%] rounded-lg" style={{ background: accent }} />
        <div className="mb-1 h-2.5 w-[70%] rounded-lg" style={{ background: panel }} />
        <div className="absolute inset-x-2 bottom-2 flex h-5 items-center justify-end rounded-lg px-1" style={{ background: panel }}>
          <div className="h-3 w-3 rounded-md" style={{ background: accent }} />
        </div>
      </div>
    </div>
  );
}
