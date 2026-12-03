"use client";
// Small drawing pieces shared by the website panel and the app numbers: numbers, a 30-day bar chart, top lists, and the "your plan" note.
import type { Lock } from "@/lib/site-plan";
import { fmt } from "@/components/sites/api";

export function StatCard({ label, big, small }: { label: string; big: string; small?: string }) {
  return <div className="rounded-xl border border-line bg-bg px-3 py-2.5"><p className="text-[11px] text-faint">{label}</p><p className="truncate text-lg font-semibold tabular-nums text-ink">{big}</p>{small && <p className="truncate text-[11px] text-muted">{small}</p>}</div>;
}
export function Locked({ label }: { label: string }) {
  return <div className="rounded-xl border border-dashed border-line bg-bg px-3 py-2.5"><p className="text-[11px] text-faint">{label}</p><p className="text-sm font-medium text-muted">Not in your plan</p></div>;
}

/** Bars, one per day. `value` is what the bar shows (views, orders ...). */
export function Bars({ rows, label }: { rows: Array<{ day: string; value: number; hint: string }>; label: string }) {
  const max = Math.max(1, ...rows.map((x) => x.value));
  return (
    <div className="flex h-24 items-end gap-[3px]" role="img" aria-label={label}>
      {rows.map((x) => (
        <div key={x.day} className="group flex h-full min-w-[2px] flex-1 items-end" title={`${x.day}: ${x.hint}`}>
          <div className="w-full rounded-sm bg-gold/70 group-hover:bg-gold" style={{ height: `${Math.max(x.value ? 6 : 2, Math.round((x.value / max) * 100))}%`, opacity: x.value ? 1 : 0.25 }} />
        </div>
      ))}
    </div>
  );
}
export function Top({ title, list, empty = "Nothing yet" }: { title: string; list: Array<{ name: string; n: number }> | null; empty?: string }) {
  if (list === null) return null;
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">{title}</p>
      {list.length === 0 ? <p className="text-xs text-faint">{empty}</p> : (
        <ul className="space-y-1">{list.map((x) => <li key={x.name} className="flex items-center justify-between gap-2 text-xs"><span className="truncate text-ink">{x.name}</span><span className="shrink-0 tabular-nums text-muted">{fmt(x.n)}</span></li>)}</ul>
      )}
    </div>
  );
}
/** What the plan leaves out, and one tap to the plans. Shown only when something is left out. */
export function PlanNote({ locked, tier }: { locked: Lock[]; tier: string }) {
  if (!locked.length) return null;
  const first = locked[0].plan.toLowerCase().replace(/\s+/g, "");
  return (
    <div className="rounded-xl border border-line bg-bg px-3.5 py-3 text-xs text-muted">
      <p className="font-medium text-ink">More numbers with a higher plan</p>
      <p className="mt-1">{locked.map((l) => `${l.what} (${l.plan})`).join(" · ")}</p>
      <p className="mt-1 text-faint">You are on {tier === "owner" ? "the owner plan" : tier === "free" ? "the free trial" : `the ${tier.charAt(0).toUpperCase()}${tier.slice(1)} plan`}. What was counted before you upgrade is kept, so it shows up as soon as you do.</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href={`/checkout?plan=${encodeURIComponent(first)}`} className="mt-2 inline-block rounded-lg border border-line px-3 py-1.5 font-medium text-ink hover:bg-panel2">See plans</a>
    </div>
  );
}
