"use client";
// The More tab (like Lovable's): an icon rail on the left, one section on the right.
//   Analytics · Database (Supabase) · Domains (custom domain, Pro) · Env keys · Security · Settings
import { useEffect, useMemo, useState } from "react";
import { BarChart3, Check, CheckCircle2, Copy, Database, ExternalLink, Globe, KeyRound, Loader2, Lock, RefreshCw, Settings as Cog, ShieldAlert, ShieldCheck, Trash2, Zap } from "lucide-react";
import type { Artifact, EnvValues } from "@/lib/artifacts";
import { scanArtifact } from "@/lib/site-security";
import { dnsRecordFor } from "@/lib/site-domain";
import EnvPanel from "@/components/artifacts/EnvPanel";
import SupabaseConnect from "@/components/artifacts/SupabaseConnect";
import type { SiteApi, SiteSettings } from "@/components/artifacts/useSite";

export type MoreTab = "analytics" | "database" | "domains" | "env" | "security" | "settings";
export const MORE_TABS: Array<[MoreTab, string, typeof BarChart3]> = [
  ["analytics", "Analytics", BarChart3], ["database", "Database", Database], ["domains", "Domains", Globe], ["env", "Env keys", KeyRound], ["security", "Security", ShieldCheck], ["settings", "Settings", Cog],
];

const inp = "h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-avatar-sky";
const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-semibold transition disabled:opacity-50";
const Title = ({ children, sub }: { children: React.ReactNode; sub?: string }) => <div className="mb-4"><h2 className="text-[22px] font-semibold text-ink">{children}</h2>{sub && <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{sub}</p>}</div>;
const Banner = ({ site }: { site: SiteApi }) => (site.err || site.msg) ? <div className={`mb-3 rounded-xl px-3 py-2 text-[12.5px] ${site.err ? "bg-avatar-coral/10 text-avatar-coral" : "bg-avatar-sage/10 text-avatar-sage"}`}>{site.err || site.msg}</div> : null;

function NeedSite({ what, site, onPublish }: { what: string; site: SiteApi; onPublish: () => void }) {
  return (
    <div className="rounded-2xl border border-line bg-panel px-4 py-8 text-center">
      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-panel2 text-muted"><Globe size={18} /></div>
      <div className="text-[14px] font-semibold text-ink">Publish the website first</div>
      <div className="mx-auto mt-1 max-w-xs text-[12.5px] text-muted">{what}</div>
      <button type="button" onClick={onPublish} disabled={site.loading} className={`${btn} mt-4 bg-avatar-sky text-black hover:opacity-90`}>Publish</button>
    </div>
  );
}

/* ---------------- Analytics ---------------- */
type Channel = "all" | "seo" | "social" | "referral" | "direct";
const SEO = /(google|bing|duckduckgo|yahoo|ecosia|baidu|yandex|brave|startpage)/;
const SOCIAL = /(facebook|instagram|twitter|^x_com|^t_co|linkedin|youtube|reddit|whatsapp|telegram|pinterest|tiktok|snapchat|threads)/;
const channelOf = (name: string): Exclude<Channel, "all"> => (name === "direct" || name === "other" ? "direct" : SEO.test(name) ? "seo" : SOCIAL.test(name) ? "social" : "referral");

function Bars({ rows }: { rows: Array<{ name: string; count: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <div className="text-[12.5px] text-faint">No data yet.</div>;
  return <div className="space-y-2">{rows.map((r) => (
    <div key={r.name} className="flex items-center gap-2 text-[12.5px]"><span className="w-28 shrink-0 truncate text-muted">{r.name.replace(/_/g, ".")}</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-panel2"><div className="h-full rounded-full bg-avatar-sky" style={{ width: `${(r.count / max) * 100}%` }} /></div><span className="w-9 text-right text-ink">{r.count}</span></div>
  ))}</div>;
}

function AreaChart({ points, labels, faded }: { points: number[]; labels: string[]; faded?: boolean }) {
  const W = 640, H = 220, L = 38, B = 26, T = 10, R = 8;
  const top = Math.max(4, Math.ceil(Math.max(...points, 1) / 4) * 4);
  const x = (i: number) => L + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f));
  const every = Math.max(1, Math.ceil(labels.length / 5));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={`h-auto w-full ${faded ? "opacity-40" : ""}`} role="img" aria-label="Visits chart">
      <defs><linearGradient id="mvArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5FA6F0" stopOpacity=".35" /><stop offset="1" stopColor="#5FA6F0" stopOpacity="0" /></linearGradient></defs>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="currentColor" strokeOpacity=".12" strokeDasharray="4 4" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="currentColor" fillOpacity=".5">{t}</text></g>)}
      <path d={area} fill="url(#mvArea)" /><path d={line} fill="none" stroke="#5FA6F0" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {labels.map((l, i) => i % every === 0 ? <text key={l} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="currentColor" fillOpacity=".5">{l}</text> : null)}
    </svg>
  );
}

function Analytics({ site, onPublish }: { site: SiteApi; onPublish: () => void }) {
  const [ch, setCh] = useState<Channel>("all");
  const [metric, setMetric] = useState<"views" | "uniques">("views");
  useEffect(() => { if (site.site) void site.loadStats(); }, [site.site?.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = site.stats;
  const sample = useMemo(() => [140, 140, 180, 220, 310, 380, 470, 600], []);
  const labels = (st?.series ?? []).map((s) => new Date(s.day + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }));
  const points = (st?.series ?? []).map((s) => s[metric]);
  const refs = (st?.referrers ?? []).filter((r) => ch === "all" || channelOf(r.name) === ch);
  const count = (c: Channel) => (st?.referrers ?? []).filter((r) => c === "all" || channelOf(r.name) === c).reduce((n, r) => n + r.count, 0);
  const chips: Array<[Channel, string]> = [["all", "All"], ["seo", "SEO"], ["social", "Social"], ["referral", "Referral"], ["direct", "Direct"]];
  return (
    <div>
      <Title>Analytics</Title>
      <Banner site={site} />
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-full border border-line bg-panel p-1">
        {chips.map(([k, l]) => <button key={k} type="button" onClick={() => setCh(k)} className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium ${ch === k ? "bg-panel2 text-ink" : "text-muted hover:text-ink"}`}>{l}{st && k !== "all" ? <span className="ml-1 text-faint">{count(k)}</span> : null}</button>)}
      </div>
      <div className="relative rounded-2xl border border-line bg-panel p-4 text-ink">
        <div className="mb-2 flex items-start justify-between gap-3">
          <div><div className="text-[13px] text-faint">{metric === "views" ? "Visits" : "Visitors"}</div><div className="text-[28px] font-semibold leading-tight">{st ? (metric === "views" ? st.totals.views : st.totals.uniques).toLocaleString() : site.site ? "…" : "0"}</div></div>
          <select value={metric} onChange={(e) => setMetric(e.target.value as "views" | "uniques")} aria-label="Metric" className="h-9 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none"><option value="views">Visits</option><option value="uniques">Visitors</option></select>
        </div>
        <AreaChart points={st ? points : sample} labels={st ? labels : ["Dec 7", "Dec 9", "Dec 11", "Dec 13"]} faded={!site.site} />
        {!site.site && !site.loading && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-[18rem] rounded-2xl border border-line bg-bg/95 p-5 text-center shadow-xl backdrop-blur">
              <BarChart3 size={22} className="mx-auto mb-2 text-muted" />
              <div className="text-[14px] font-semibold text-ink">Publish your app to start tracking visits</div>
              <div className="mt-1 text-[12.5px] text-muted">Share your app with a live URL to see its traffic here.</div>
              <button type="button" onClick={onPublish} className={`${btn} mt-3 bg-avatar-sky text-black hover:opacity-90`}>Publish</button>
            </div>
          </div>
        )}
        {site.site && !st && <div className="absolute inset-0 flex items-center justify-center bg-panel/60"><Loader2 className="animate-spin text-faint" /></div>}
      </div>
      {site.site && st && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Today", st.totals.today], ["7 days", st.totals.week], ["30 days", st.totals.month], ["Saved items", st.totals.savedItems]].map(([l, v]) => <div key={String(l)} className="rounded-xl border border-line bg-panel px-3 py-2.5"><div className="text-[11.5px] text-faint">{l}</div><div className="text-xl font-semibold text-ink">{v}</div></div>)}</div>
          <div className="rounded-2xl border border-line bg-panel p-4"><div className="mb-3 text-[13px] font-semibold text-ink">Where visitors come from</div><Bars rows={refs} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-panel p-4"><div className="mb-3 text-[13px] font-semibold text-ink">Devices</div><Bars rows={st.devices} /></div>
            <div className="rounded-2xl border border-line bg-panel p-4"><div className="mb-3 text-[13px] font-semibold text-ink">Countries</div><Bars rows={st.countries} /></div>
          </div>
          <div className="text-[11.5px] text-faint">Anonymous, no cookies.{st.totals.last ? ` Last visit ${new Date(st.totals.last).toLocaleString()}.` : ""}</div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Domains (Pro) ---------------- */
function Domains({ site, onPublish, onUpgrade }: { site: SiteApi; onPublish: () => void; onUpgrade: () => void }) {
  const [host, setHost] = useState("");
  const [copied, setCopied] = useState("");
  const s = site.site;
  const current = s?.settings.customDomain || "";
  const copy = async (t: string, k: string) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 1200); } catch { /* blocked */ } };
  return (
    <div>
      <Title sub="Your website already has a free address. With the Pro plan you can also use your own domain.">Domains</Title>
      <Banner site={site} />
      {!s ? <NeedSite site={site} onPublish={onPublish} what="Publish once, then connect your own domain here." /> : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-line bg-panel p-4">
            <div className="mb-1 text-[12px] text-faint">Free address</div>
            <div className="flex items-center gap-2"><a href={s.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink hover:underline">{s.url.replace("https://", "")}</a><button type="button" onClick={() => copy(s.url, "u")} aria-label="Copy" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink">{copied === "u" ? <Check size={15} /> : <Copy size={15} />}</button></div>
          </div>

          <div className="rounded-2xl border border-line bg-panel p-4">
            <div className="mb-3 flex items-center justify-between gap-2"><div className="text-[14px] font-semibold text-ink">Your own domain</div><span className="inline-flex items-center gap-1 rounded-full bg-avatar-violet/15 px-2 py-0.5 text-[11px] font-semibold text-avatar-violet"><Zap size={11} /> Pro</span></div>
            {!site.pro ? (
              <div className="rounded-xl bg-bg p-4 text-center">
                <Lock size={20} className="mx-auto mb-2 text-muted" />
                <div className="text-[13.5px] font-semibold text-ink">Custom domains need the Pro plan</div>
                <div className="mx-auto mt-1 max-w-xs text-[12.5px] text-muted">Use www.yourbrand.com instead of the free address. Upgrade to add it.</div>
                <button type="button" onClick={onUpgrade} className={`${btn} mt-3 bg-avatar-violet text-black hover:opacity-90`}><Zap size={15} /> Upgrade to Pro</button>
              </div>
            ) : current ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2"><Globe size={15} className="shrink-0 text-avatar-sky" /><span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{current}</span>{site.pointed === true && <span className="inline-flex items-center gap-1 rounded-full bg-avatar-sage/15 px-2 py-0.5 text-[11px] text-avatar-sage"><CheckCircle2 size={11} /> Connected</span>}</div>
                <div className="rounded-xl bg-bg p-3 text-[12.5px] text-muted">
                  <div className="mb-2 text-ink">Add this record where you bought the domain:</div>
                  {(() => { const d = site.dns ?? dnsRecordFor(current); return (
                    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 font-mono text-[12px]">
                      <span className="text-faint">Type</span><span className="text-ink">{d.type}</span><span />
                      <span className="text-faint">Name</span><span className="truncate text-ink">{d.name}</span><button type="button" onClick={() => copy(d.name, "n")} aria-label="Copy name" className="text-muted hover:text-ink">{copied === "n" ? <Check size={13} /> : <Copy size={13} />}</button>
                      <span className="text-faint">Value</span><span className="truncate text-ink">{d.value}</span><button type="button" onClick={() => copy(d.value, "v")} aria-label="Copy value" className="text-muted hover:text-ink">{copied === "v" ? <Check size={13} /> : <Copy size={13} />}</button>
                    </div>); })()}
                  <div className="mt-2 text-[11.5px] text-faint">DNS can take a few minutes up to a few hours to spread.</div>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void site.checkDomain()} disabled={!!site.busy} className={`${btn} flex-1 bg-panel2 text-ink`}>{site.busy === "check" ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Check connection</button>
                  <button type="button" onClick={() => void site.removeDomain()} disabled={!!site.busy} aria-label="Remove domain" className={`${btn} px-3 text-avatar-coral hover:bg-avatar-coral/10`}><Trash2 size={15} /></button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <input className={inp} value={host} onChange={(e) => setHost(e.target.value)} placeholder="www.yourbrand.com" spellCheck={false} autoCapitalize="none" />
                <button type="button" onClick={() => void site.addDomain(host)} disabled={!!site.busy || host.trim().length < 4} className={`${btn} w-full bg-avatar-sky text-black hover:opacity-90`}>{site.busy === "domain" ? <Loader2 size={15} className="animate-spin" /> : <Globe size={15} />} Add domain</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Security ---------------- */
function Security({ artifact }: { artifact: Artifact }) {
  const [n, setN] = useState(0);
  const list = useMemo(() => scanArtifact(artifact), [artifact, n]); // eslint-disable-line react-hooks/exhaustive-deps
  const tone = { high: "bg-avatar-coral/10 text-avatar-coral", medium: "bg-avatar-amber/10 text-avatar-amber", low: "bg-panel2 text-muted" } as const;
  return (
    <div>
      <Title sub="Checked before publishing: secret keys and a Supabase service_role key must never be inside a public page.">Security</Title>
      {list.length === 0 ? (
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-4"><ShieldCheck size={22} className="shrink-0 text-avatar-sage" /><div><div className="text-[14px] font-semibold text-ink">No security findings</div><div className="text-[12.5px] text-muted">No secret keys were found in this website.</div></div></div>
      ) : (
        <div className="space-y-2">{list.map((f, i) => (
          <div key={i} className={`rounded-2xl p-3.5 ${tone[f.level]}`}><div className="flex items-center gap-2 text-[13.5px] font-semibold"><ShieldAlert size={15} />{f.title}<span className="ml-auto text-[11px] font-normal uppercase opacity-80">{f.level}</span></div><div className="mt-1 text-[12.5px] text-ink/80">{f.detail}</div><div className="mt-1 font-mono text-[11px] opacity-70">{f.file}:{f.line}</div></div>
        ))}</div>
      )}
      <button type="button" onClick={() => setN((x) => x + 1)} className={`${btn} mt-4 bg-panel2 text-ink`}><RefreshCw size={15} /> Scan again</button>
    </div>
  );
}

/* ---------------- Settings ---------------- */
function Settings({ site, artifact, onPublish }: { site: SiteApi; artifact: Artifact; onPublish: () => void }) {
  const s = site.site;
  const [f, setF] = useState<Pick<SiteSettings, "title" | "description" | "emoji" | "trackVisits"> | null>(null);
  useEffect(() => { setF(s ? { title: s.settings.title, description: s.settings.description, emoji: s.settings.emoji, trackVisits: s.settings.trackVisits } : null); }, [s?.slug, s?.settings.title, s?.settings.description, s?.settings.emoji, s?.settings.trackVisits]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <Title sub={`How “${artifact.title}” looks when it is online.`}>Settings</Title>
      <Banner site={site} />
      {!s || !f ? <NeedSite site={site} onPublish={onPublish} what="Title, icon and description appear after the website is live." /> : (
        <div className="space-y-4">
          <label className="block"><span className="mb-1 block text-[12px] text-muted">Website title (browser tab and Google)</span><input className={inp} value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="block"><span className="mb-1 block text-[12px] text-muted">Short description</span><textarea className={`${inp} h-24 resize-none py-2`} value={f.description} maxLength={200} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <label className="block"><span className="mb-1 block text-[12px] text-muted">Icon (one emoji)</span><input className={`${inp} w-24 text-center text-lg`} value={f.emoji} onChange={(e) => setF({ ...f, emoji: e.target.value })} /></label>
          <label className="flex items-center justify-between rounded-xl border border-line bg-panel px-3 py-3"><span><span className="block text-[13px] text-ink">Count visits</span><span className="block text-[11.5px] text-faint">Anonymous, no cookies. Shown in Analytics.</span></span><input type="checkbox" checked={f.trackVisits} onChange={(e) => setF({ ...f, trackVisits: e.target.checked })} className="h-4 w-4 accent-sky-400" /></label>
          <button type="button" onClick={() => void site.save(f)} disabled={!!site.busy} className={`${btn} w-full bg-avatar-sky text-black hover:opacity-90`}>{site.busy === "save" ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Save settings</button>
          <button type="button" onClick={() => { if (window.confirm(`Take ${s.slug} offline? The link stops working.`)) void site.offline(); }} disabled={!!site.busy} className={`${btn} w-full text-avatar-coral hover:bg-avatar-coral/10`}>Take website offline</button>
          <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-avatar-sky hover:underline"><ExternalLink size={12} /> {s.url.replace("https://", "")}</a>
        </div>
      )}
    </div>
  );
}

export default function MoreHub({ artifact, site, tab, onTab, env, needed, onEnv, onPublish, onUpgrade }: {
  artifact: Artifact; site: SiteApi; tab: MoreTab; onTab: (t: MoreTab) => void; env: EnvValues; needed: string[]; onEnv: (v: EnvValues) => void; onPublish: () => void; onUpgrade: () => void;
}) {
  const missing = needed.filter((n) => !(env[n] ?? "").trim()).length;
  return (
    <div className="flex h-full min-h-0 w-full">
      <nav aria-label="More" className="flex w-[58px] shrink-0 flex-col items-center gap-1.5 overflow-y-auto border-r border-line py-3">
        {MORE_TABS.map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => onTab(k)} aria-label={label} title={label} className={`relative flex h-11 w-11 items-center justify-center rounded-xl transition ${tab === k ? "bg-panel2 text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}>
            <Icon size={20} />
            {k === "env" && missing > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-avatar-coral px-1 text-[10px] font-bold text-black">{missing}</span>}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5">
        {tab === "analytics" && <Analytics site={site} onPublish={onPublish} />}
        {tab === "database" && <div><Title sub="Connect your own Supabase as the backend of this website.">Database</Title><SupabaseConnect site={site} env={env} onEnv={onEnv} /></div>}
        {tab === "domains" && <Domains site={site} onPublish={onPublish} onUpgrade={onUpgrade} />}
        {tab === "env" && <div><Title sub="Keys this website reads as window.ENV. They stay in this browser.">Env keys</Title><EnvPanel embedded names={needed} values={env} onSave={onEnv} onClose={() => onTab("analytics")} /></div>}
        {tab === "security" && <Security artifact={artifact} />}
        {tab === "settings" && <Settings site={site} artifact={artifact} onPublish={onPublish} />}
      </div>
    </div>
  );
}
