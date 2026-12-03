"use client";
// The numbers of one Venus App's public page (QR ordering / booking / enquiry): visits, what it brought in, money, best sellers, busy hours.
// The server cuts them to the owner's plan; what is left out is said plainly, with one tap to the plans.
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { InsightsView, StatsView } from "@/lib/site-plan";
import { Bars, Locked, PlanNote, StatCard, Top } from "@/components/sites/analytics-ui";
import { fmt, sitesApi } from "@/components/sites/api";

type Res = { insights: InsightsView | null; visits: StatsView | null; slug: string | null };
const cur = (n: number, c: string) => `${c}${(Math.round(n * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function AppInsights({ appId, rev }: { appId: string; rev?: number }) {
  const [r, setR] = useState<Res | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let dead = false;
    setErr("");
    sitesApi<Res>({ action: "app_insights", appId }).then((x) => { if (!dead) setR(x); }).catch((e) => { if (!dead) setErr(e instanceof Error ? e.message : "Could not load the numbers."); });
    return () => { dead = true; };
  }, [appId, rev]);

  if (err) return <p className="rounded-xl border border-line bg-panel p-3 text-xs text-muted">{err}</p>;
  if (!r) return <p className="flex items-center gap-2 rounded-2xl border border-line bg-panel p-3.5 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Counting…</p>;
  if (!r.insights) return <p className="rounded-2xl border border-line bg-panel p-3.5 text-xs text-muted">Publish the public page (QR ordering, booking or enquiry form) and its visits and sales show up here.</p>;
  const i = r.insights, v = r.visits, money = i.kind === "order" && i.revenue;
  const hourMax = i.hours ? Math.max(1, ...i.hours) : 1;
  const tile = (label: string, b: { n: number; revenue: number } | null) => (b ? <StatCard label={label} big={fmt(b.n)} small={money ? cur(b.revenue, i.currency) : i.label} /> : <Locked label={label} />);
  const locked = [...(v?.locked ?? []), ...i.locked.filter((x) => !(v?.locked ?? []).some((y) => y.what === x.what))];
  return (
    <div className="space-y-4 rounded-2xl border border-line bg-panel p-3.5">
      <div>
        <p className="text-[13px] font-semibold text-ink">What your public page brought in</p>
        <p className="text-[11px] text-faint">{i.label[0].toUpperCase() + i.label.slice(1)} from customers{money ? " and the money" : ""}.</p>
      </div>
      <div className="grid grid-cols-3 gap-2">{tile("Today", i.today)}{tile("Last 7 days", i.last7)}{tile("Last 30 days", i.last30)}</div>
      <div>
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">{i.label}, last {i.series.length} days</p>
        <Bars label={`${i.label} per day`} rows={i.series.map((x) => ({ day: x.day, value: x.n, hint: `${x.n} ${i.label}${money ? `, ${cur(x.revenue, i.currency)}` : ""}` }))} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {i.topItems && i.topItems.length > 0 && <Top title="Best sellers" list={i.topItems.map((x) => ({ name: x.name, n: x.qty }))} />}
        {i.byStatus.length > 0 && <Top title="Status" list={i.byStatus.map((x) => ({ name: x.name, n: x.n }))} />}
      </div>
      {i.hours && i.hours.some((c) => c > 0) && (
        <div>
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">Busiest hours of the day</p>
          <Bars label="Requests per hour" rows={i.hours.map((c, h) => ({ day: `${h}:00`, value: c / hourMax, hint: `${c} at ${h}:00` }))} />
        </div>
      )}
      {v && (
        <div className="space-y-3 border-t border-line pt-3">
          <p className="text-[13px] font-semibold text-ink">Visits of the page</p>
          <div className="grid grid-cols-3 gap-2">
            <StatCard label="Today" big={fmt(v.today.views)} small={`${fmt(v.today.uniques)} visitors`} />
            <StatCard label="Last 7 days" big={fmt(v.last7.views)} small={`${fmt(v.last7.uniques)} visitors`} />
            {v.last30 ? <StatCard label="Last 30 days" big={fmt(v.last30.views)} small={`${fmt(v.last30.uniques)} visitors`} /> : <Locked label="Last 30 days" />}
          </div>
          <div className="grid gap-4 sm:grid-cols-3"><Top title="Pages / tables" list={v.pages} /><Top title="Came from" list={v.referrers} /><Top title="Countries" list={v.countries} /></div>
        </div>
      )}
      <PlanNote locked={locked} tier={i.tier} />
    </div>
  );
}
