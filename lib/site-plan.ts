// What each plan gets from hosted sites and the analytics of sites and apps. Pure: safe in the browser, on the server and in node --test.
// The server ALWAYS cuts the numbers to the plan before it sends them (the browser only draws what it receives), and visits are
// collected for every plan, so upgrading reveals the history that was already counted (within the plan's history window).
import type { PlanId } from "./plans.ts";
import type { Insights } from "./vapp-insights.ts";
import type { Stats } from "./site-core.ts";

export type TierId = PlanId | "owner";
export type SiteTier = {
  id: TierId; name: string;
  sites: number;                                   // live sites at once
  historyDays: number;                             // how far back the numbers go
  referrers: boolean; countries: boolean; devices: boolean;   // visit breakdowns
  revenue: boolean; topItems: boolean; hours: boolean;        // app (store / booking) analysis
};
const T = (id: TierId, name: string, sites: number, historyDays: number, f: Partial<Pick<SiteTier, "referrers" | "countries" | "devices" | "revenue" | "topItems" | "hours">> = {}): SiteTier =>
  ({ id, name, sites, historyDays, referrers: false, countries: false, devices: false, revenue: false, topItems: false, hours: false, ...f });
const ALL = { referrers: true, countries: true, devices: true, revenue: true, topItems: true, hours: true };

export const SITE_TIERS: Record<TierId, SiteTier> = {
  free: T("free", "Trial", 1, 7),                  // the free trial (there is no free plan): small, like a taste
  pro: T("pro", "Pro", 3, 30, { referrers: true, revenue: true }),
  plus: T("plus", "Plus", 5, 90, { referrers: true, countries: true, devices: true, revenue: true, topItems: true }),
  max: T("max", "Max", 10, 90, ALL),
  max2x: T("max2x", "Max 2x", 15, 90, ALL),
  ultra: T("ultra", "Ultra", 25, 90, ALL),
  owner: T("owner", "Owner", 50, 90, ALL),
};
export const tierOf = (id: unknown): SiteTier => SITE_TIERS[String(id) as TierId] ?? SITE_TIERS.free;

/** The cheapest plan that has a feature, for "Upgrade to Pro to see ...". */
const FIRST: Record<"referrers" | "countries" | "devices" | "revenue" | "topItems" | "hours" | "history30" | "history90", string> = {
  referrers: "Pro", revenue: "Pro", history30: "Pro", countries: "Plus", devices: "Plus", topItems: "Plus", history90: "Plus", hours: "Max",
};
export type Lock = { what: string; plan: string };

export type StatsView = {
  today: Stats["today"]; last7: Stats["last7"]; last30: Stats["last30"] | null;
  series: Stats["series"]; pages: Stats["pages"];
  referrers: Stats["referrers"] | null; countries: Stats["countries"] | null; devices: Stats["devices"] | null;
  locked: Lock[]; historyDays: number; tier: TierId;
};
/** Visits cut to the plan. `chartDays` = how many days the chart may show (never more than the plan's history). */
export function statsForTier(s: Stats, tier: SiteTier, chartDays = 30): StatsView {
  const locked: Lock[] = [];
  const keep = Math.max(1, Math.min(chartDays, tier.historyDays, s.series.length));
  const full30 = tier.historyDays >= 30;
  if (!full30) locked.push({ what: "30-day totals and history", plan: FIRST.history30 });
  else if (tier.historyDays < 90) locked.push({ what: "90-day history", plan: FIRST.history90 });
  if (!tier.referrers) locked.push({ what: "where visitors came from", plan: FIRST.referrers });
  if (!tier.countries) locked.push({ what: "countries", plan: FIRST.countries });
  if (!tier.devices) locked.push({ what: "mobile vs desktop", plan: FIRST.devices });
  return {
    today: s.today, last7: s.last7, last30: full30 ? s.last30 : null, series: s.series.slice(-keep), pages: s.pages,
    referrers: tier.referrers ? s.referrers : null, countries: tier.countries ? s.countries : null, devices: tier.devices ? s.devices : null,
    locked, historyDays: tier.historyDays, tier: tier.id,
  };
}

export type InsightsView = {
  kind: Insights["kind"]; label: string; currency: string;
  today: Insights["today"]; last7: Insights["last7"]; last30: Insights["last30"] | null;
  series: Insights["series"]; byStatus: Insights["byStatus"];
  revenue: boolean; topItems: Insights["topItems"] | null; hours: Insights["hours"] | null;
  locked: Lock[]; historyDays: number; tier: TierId;
};
export function insightsForTier(i: Insights, tier: SiteTier, chartDays = 30): InsightsView {
  const locked: Lock[] = [];
  const keep = Math.max(1, Math.min(chartDays, tier.historyDays, i.series.length));
  const full30 = tier.historyDays >= 30;
  if (!full30) locked.push({ what: "30-day totals and history", plan: FIRST.history30 });
  if (!tier.revenue && i.kind === "order") locked.push({ what: "money earned", plan: FIRST.revenue });
  if (!tier.topItems && i.kind === "order") locked.push({ what: "best-selling items", plan: FIRST.topItems });
  if (!tier.hours) locked.push({ what: "busiest hours", plan: FIRST.hours });
  const strip = (b: { n: number; revenue: number }) => (tier.revenue ? b : { n: b.n, revenue: 0 });
  return {
    kind: i.kind, label: i.label, currency: i.currency, today: strip(i.today), last7: strip(i.last7), last30: full30 ? strip(i.last30) : null,
    series: i.series.slice(-keep).map((x) => (tier.revenue ? x : { ...x, revenue: 0 })), byStatus: i.byStatus,
    revenue: tier.revenue, topItems: tier.topItems ? i.topItems : null, hours: tier.hours ? i.hours : null,
    locked, historyDays: tier.historyDays, tier: tier.id,
  };
}

const lockText = (l: Lock[]) => (l.length ? `\nNot included in this plan: ${l.map((x) => `${x.what} (${x.plan})`).join("; ")}. If it would help, tell the owner which plan unlocks it.` : "");
const list = (a: Array<{ name: string; n: number }> | null, name: string) => (a === null ? `${name}: not in this plan` : `${name}: ${a.length ? a.map((x) => `${x.name} (${x.n})`).join(", ") : "none yet"}`);
/** The visits in one short text, for the agent: the same numbers the owner sees. */
export function statsViewText(title: string, url: string, v: StatsView): string {
  const line = (a: string, x: { views: number; uniques: number } | null) => (x ? `${a}: ${x.views} page views, ${x.uniques} visitors` : `${a}: not in this plan`);
  return `${title} (${url})\n${line("Today", v.today)}\n${line("Last 7 days", v.last7)}\n${line("Last 30 days", v.last30)}\n` +
    `${list(v.pages, "Top pages")}\n${list(v.referrers, "Came from")}\n${list(v.countries, "Countries")}\n` +
    `${v.devices ? `Devices: ${v.devices.mobile} mobile, ${v.devices.desktop} desktop` : "Devices: not in this plan"}\n` +
    `(Bots are left out; a visitor counts once a day; days are UTC unless the owner set a time zone; history kept: ${v.historyDays} days.)${lockText(v.locked)}`;
}
const money = (n: number, cur: string) => `${cur}${Math.round(n * 100) / 100}`;
export function insightsViewText(title: string, v: InsightsView): string {
  const b = (a: string, x: { n: number; revenue: number } | null) => (x ? `${a}: ${x.n} ${v.label}${v.kind === "order" && v.revenue ? `, ${money(x.revenue, v.currency)}` : ""}` : `${a}: not in this plan`);
  return `${title}: what the public page brought in\n${b("Today", v.today)}\n${b("Last 7 days", v.last7)}\n${b("Last 30 days", v.last30)}\n` +
    `Status: ${v.byStatus.map((x) => `${x.name} (${x.n})`).join(", ") || "none yet"}\n` +
    (v.topItems === null ? (v.kind === "order" ? "Best-selling items: not in this plan\n" : "") : `Best-selling items: ${v.topItems.map((x) => `${x.name} (${x.qty})`).join(", ") || "none yet"}\n`) +
    (v.hours === null ? "Busiest hours: not in this plan" : `Busiest hours: ${v.hours.map((c, h) => [h, c] as const).filter(([, c]) => c > 0).sort((a, c) => c[1] - a[1]).slice(0, 3).map(([h, c]) => `${h}:00 (${c})`).join(", ") || "none yet"}`) + lockText(v.locked);
}
