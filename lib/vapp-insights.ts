// Venus Apps: what the owner's PUBLIC page brought in (orders, bookings, enquiries). Pure: no network, no database, no React.
// It reads the records the public page created (src "public") and answers: how many, how much money, when, which items.
import { cleanLines, dayKey, type PublicKind, type Rec, type VApp } from "./vapp-core.ts";

export type Bucket = { n: number; revenue: number };
export type Insights = {
  kind: PublicKind; label: string; currency: string;
  today: Bucket; last7: Bucket; last30: Bucket;
  series: Array<{ day: string; n: number; revenue: number }>;
  topItems: Array<{ name: string; qty: number; revenue: number }>;
  hours: number[];                                   // 24 counters: the owner's local hour of each request
  byStatus: Array<{ name: string; n: number }>;
};

const LABEL: Record<PublicKind, string> = { order: "orders", booking: "bookings", lead: "enquiries" };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** null = the app has no public page (nothing to analyse). `days` = how many days the chart covers. */
export function publicInsights(recs: Rec[], spec: VApp, now: number, days = 30): Insights | null {
  const pub = spec.public;
  if (!pub?.enabled) return null;
  const tz = Number.isFinite(spec.tz) ? spec.tz : 0;
  const n = Math.max(1, Math.min(90, Math.round(days)));
  const first = dayKey(now - (n - 1) * 86_400_000, tz);                // everything below covers the same window as the chart
  const mine = recs.filter((r) => r.src === "public" && r.c === pub.collection && dayKey(r.ts, tz) >= first);
  const per = new Map<string, Bucket>();
  const items = new Map<string, { qty: number; revenue: number }>();
  const status = new Map<string, number>();
  const hours = new Array<number>(24).fill(0);
  for (const r of mine) {
    const k = dayKey(r.ts, tz), e = per.get(k) ?? { n: 0, revenue: 0 };
    const cancelled = /cancel/i.test(r.status);
    e.n++;
    if (pub.kind === "order" && !cancelled) {
      const t = Number(r.d.total);
      if (Number.isFinite(t) && t > 0) e.revenue += t;
      for (const l of cleanLines(r.d.lines)) { const x = items.get(l.name) ?? { qty: 0, revenue: 0 }; x.qty += l.qty; x.revenue += l.qty * l.price; items.set(l.name, x); }
    }
    per.set(k, e);
    status.set(r.status || "New", (status.get(r.status || "New") ?? 0) + 1);
    hours[new Date(r.ts + tz * 60_000).getUTCHours()]++;
  }
  const series: Insights["series"] = [];
  for (let i = n - 1; i >= 0; i--) { const k = dayKey(now - i * 86_400_000, tz), e = per.get(k); series.push({ day: k, n: e?.n ?? 0, revenue: r2(e?.revenue ?? 0) }); }
  const sum = (m: number): Bucket => series.slice(-m).reduce((a, x) => ({ n: a.n + x.n, revenue: r2(a.revenue + x.revenue) }), { n: 0, revenue: 0 });
  return {
    kind: pub.kind, label: LABEL[pub.kind], currency: spec.currency,
    today: sum(1), last7: sum(7), last30: sum(30), series,
    topItems: [...items.entries()].map(([name, v]) => ({ name, qty: v.qty, revenue: r2(v.revenue) })).sort((a, b) => b.qty - a.qty).slice(0, 8),
    hours, byStatus: [...status.entries()].map(([name, c]) => ({ name, n: c })).sort((a, b) => b.n - a.n).slice(0, 8),
  };
}
