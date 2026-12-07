"use client";
// Publish an artifact as a website on <name>.mystore.agenticvenus.xyz, plus its Website settings (title, icon, own Supabase) and Analytics.
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Check, Copy, ExternalLink, Globe, Loader2, Settings, Upload, X } from "lucide-react";
import type { Artifact } from "@/lib/artifacts";
import { SUPABASE_SQL } from "@/lib/site-storage-client";

type Settings_ = { title: string; description: string; emoji: string; supabaseUrl: string; supabaseKey: string; trackVisits: boolean };
type Site = { slug: string; url: string; title: string; views: number; updatedAt: number; settings: Settings_ };
type Stats = { totals: { views: number; uniques: number; today: number; week: number; month: number; last: number; savedItems: number }; series: Array<{ day: string; views: number; uniques: number }>; referrers: Array<{ name: string; count: number }>; devices: Array<{ name: string; count: number }>; countries: Array<{ name: string; count: number }>; pages: Array<{ name: string; count: number }> };
export type SiteTab = "publish" | "settings" | "analytics";

async function api<T = any>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch("/api/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error || `Failed (HTTP ${r.status}).`);
  return d as T;
}
const inp = "h-9 w-full rounded-lg border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-avatar-teal";
const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition disabled:opacity-50";

function Bars({ rows }: { rows: Array<{ name: string; count: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <div className="text-[12px] text-faint">No data yet.</div>;
  return <div className="space-y-1.5">{rows.map((r) => (
    <div key={r.name} className="flex items-center gap-2 text-[12px]"><span className="w-24 shrink-0 truncate text-muted">{r.name.replace(/_/g, " ")}</span><div className="h-2 flex-1 overflow-hidden rounded bg-panel2"><div className="h-full rounded bg-avatar-teal" style={{ width: `${(r.count / max) * 100}%` }} /></div><span className="w-8 text-right text-ink">{r.count}</span></div>
  ))}</div>;
}

export default function SitePanel({ artifact, chatId, tab: start, onClose }: { artifact: Artifact; chatId: string | null; tab: SiteTab; onClose: () => void }) {
  const [tab, setTab] = useState<SiteTab>(start);
  const [site, setSite] = useState<Site | null>(null);
  const [domain, setDomain] = useState("mystore.agenticvenus.xyz");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [name, setName] = useState(() => artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30));
  const [form, setForm] = useState<Settings_ | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try { const d = await api<{ site: Site | null; domain: string }>({ action: "for", chatId, artId: artifact.id }); setSite(d.site); setForm(d.site?.settings ?? null); if (d.domain) setDomain(d.domain); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load."); }
    setLoading(false);
  }, [chatId, artifact.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (tab === "analytics" && site) { setStats(null); api<Stats>({ action: "analytics", slug: site.slug, days: 14 }).then(setStats).catch((e) => setErr(e.message)); } }, [tab, site?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (t: string, k: string) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 1300); } catch { /* blocked */ } };
  async function publish() {
    setBusy(true); setErr(""); setMsg("");
    try { const d = await api<{ site: Site; domain: string }>({ action: "publish", chatId, artifact: artifact, ...(name && !site ? { slug: name } : {}) }); setSite(d.site); setForm(d.site.settings); setDomain(d.domain); setMsg(site ? "Updated. The live site shows this version." : "Your website is live."); void copy(d.site.url, "url"); }
    catch (e) { setErr(e instanceof Error ? e.message : "Publish failed."); }
    setBusy(false);
  }
  async function save() {
    if (!site || !form) return;
    setBusy(true); setErr(""); setMsg("");
    try { const d = await api<{ site: Site }>({ action: "save", slug: site.slug, settings: form }); setSite(d.site); setForm(d.site.settings); setMsg("Saved."); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); }
    setBusy(false);
  }
  async function offline() {
    if (!site || !window.confirm(`Take ${site.slug}.${domain} offline? The link stops working.`)) return;
    setBusy(true);
    try { await api({ action: "unpublish", slug: site.slug }); setSite(null); setForm(null); setMsg("The website is offline."); setTab("publish"); } catch (e) { setErr(e instanceof Error ? e.message : "Failed."); }
    setBusy(false);
  }
  const tabs: Array<[SiteTab, string, React.ReactNode]> = [["publish", "Publish", <Upload key="p" size={13} />], ["settings", "Settings", <Settings key="s" size={13} />], ["analytics", "Analytics", <BarChart3 key="a" size={13} />]];
  const needSite = (children: React.ReactNode) => site && form ? children : <div className="px-4 py-8 text-center text-[13px] text-muted">Publish the website first, then {tab === "settings" ? "its settings" : "its analytics"} appear here.<div className="mt-3"><button type="button" onClick={() => setTab("publish")} className={`${btn} bg-avatar-teal text-black`}>Go to Publish</button></div></div>;
  const max = Math.max(1, ...(stats?.series.map((s) => s.views) ?? [1]));

  return (
    <div className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[430px] flex-col border-l border-line bg-bg shadow-2xl">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Globe size={16} className="text-avatar-teal" />
        <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold text-ink">Website</div><div className="truncate text-[11px] text-faint">{site ? `${site.slug}.${domain}` : `yourname.${domain}`}</div></div>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><X size={16} /></button>
      </div>
      <div className="flex shrink-0 gap-1 border-b border-line px-2 py-1.5">
        {tabs.map(([k, l, i]) => <button key={k} type="button" onClick={() => setTab(k)} className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${tab === k ? "bg-panel2 text-ink" : "text-muted hover:text-ink"}`}>{i}{l}</button>)}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px] text-ink">
        {(err || msg) && <div className={`mb-3 rounded-lg px-3 py-2 text-xs ${err ? "bg-avatar-coral/10 text-avatar-coral" : "bg-avatar-teal/10 text-avatar-teal"}`}>{err || msg}</div>}
        {loading ? <div className="flex justify-center py-10"><Loader2 className="animate-spin text-faint" /></div> : tab === "publish" ? (
          <div className="space-y-4">
            {!site ? (
              <>
                <div className="text-muted">Put “{artifact.title}” online with its own address. Anyone with the link can open it.</div>
                <label className="block"><span className="mb-1 block text-[12px] text-muted">Website name</span>
                  <div className="flex items-center gap-1"><input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} placeholder="my-shop" className={inp} maxLength={40} /></div>
                </label>
                <div className="truncate rounded-lg bg-panel px-3 py-2 font-mono text-[12px] text-avatar-teal">https://{name || "my-shop"}.{domain}</div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-line bg-panel p-3">
                  <div className="mb-1 flex items-center gap-1.5 text-[12px] text-avatar-teal"><span className="h-1.5 w-1.5 rounded-full bg-avatar-teal" /> Live</div>
                  <a href={site.url} target="_blank" rel="noreferrer" className="block break-all font-mono text-[12.5px] text-avatar-teal underline">{site.url}</a>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => copy(site.url, "url")} className={`${btn} flex-1 bg-panel2 text-ink`}>{copied === "url" ? <Check size={14} /> : <Copy size={14} />} Copy link</button>
                    <a href={site.url} target="_blank" rel="noreferrer" className={`${btn} flex-1 bg-panel2 text-ink`}><ExternalLink size={14} /> Open</a>
                  </div>
                </div>
                <div className="text-[12px] text-faint">Changed the page in the chat? Press “Update website” to put the newest version online. {site.views} visits so far.</div>
              </>
            )}
            <button type="button" onClick={publish} disabled={busy || (!site && name.length < 3)} className={`${btn} w-full bg-avatar-teal text-black hover:opacity-90`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} {site ? "Update website" : "Publish website"}</button>
            {site && <button type="button" onClick={offline} disabled={busy} className={`${btn} w-full text-avatar-coral hover:bg-avatar-coral/10`}>Take offline</button>}
          </div>
        ) : tab === "settings" ? needSite(form && (
          <div className="space-y-4">
            <label className="block"><span className="mb-1 block text-[12px] text-muted">Website title (browser tab and Google)</span><input className={inp} value={form.title} maxLength={80} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-[12px] text-muted">Short description</span><textarea className={`${inp} h-20 resize-none py-2`} value={form.description} maxLength={200} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-[12px] text-muted">Icon (one emoji)</span><input className={`${inp} w-24 text-center text-lg`} value={form.emoji} onChange={(e) => setForm({ ...form, emoji: e.target.value })} /></label>
            <label className="flex items-center justify-between rounded-lg border border-line bg-panel px-3 py-2.5"><span><span className="block text-[13px] text-ink">Count visits</span><span className="block text-[11.5px] text-faint">Anonymous, no cookies. Shown in Analytics.</span></span><input type="checkbox" checked={form.trackVisits} onChange={(e) => setForm({ ...form, trackVisits: e.target.checked })} className="h-4 w-4 accent-teal-400" /></label>
            <div className="rounded-xl border border-line bg-panel p-3">
              <div className="mb-1 text-[13px] font-semibold text-ink">Store the data in your own Supabase</div>
              <div className="mb-3 text-[12px] leading-relaxed text-muted">Orders, bookings, notes and everything the website saves go to your Supabase project instead of ours. Optional.</div>
              <label className="mb-2 block"><span className="mb-1 block text-[12px] text-muted">Project URL</span><input className={inp} placeholder="https://xxxx.supabase.co" value={form.supabaseUrl} onChange={(e) => setForm({ ...form, supabaseUrl: e.target.value })} /></label>
              <label className="mb-2 block"><span className="mb-1 block text-[12px] text-muted">anon / publishable key (never the service_role key)</span><input className={inp} placeholder="eyJ… or sb_publishable_…" value={form.supabaseKey} onChange={(e) => setForm({ ...form, supabaseKey: e.target.value })} /></label>
              <div className="mb-1 text-[12px] text-muted">1. In Supabase open SQL Editor and run this once:</div>
              <pre className="max-h-40 overflow-auto rounded-lg bg-bg p-2 font-mono text-[11px] leading-snug text-ink">{SUPABASE_SQL}</pre>
              <button type="button" onClick={() => copy(SUPABASE_SQL, "sql")} className={`${btn} mt-2 w-full bg-panel2 text-ink`}>{copied === "sql" ? <Check size={14} /> : <Copy size={14} />} Copy SQL</button>
              <div className="mt-2 text-[11.5px] leading-relaxed text-faint">2. Paste the URL and anon key above and Save. The anon key is public by design; the policies above let visitors read and write only this table. {form.supabaseUrl && form.supabaseKey ? "Data is now saved in your Supabase." : "Without it, data is saved on AgenticVenus."}</div>
              {(form.supabaseUrl || form.supabaseKey) && <button type="button" onClick={() => setForm({ ...form, supabaseUrl: "", supabaseKey: "" })} className="mt-2 text-[12px] text-avatar-coral hover:underline">Disconnect Supabase (press Save)</button>}
            </div>
            <button type="button" onClick={save} disabled={busy} className={`${btn} w-full bg-avatar-teal text-black hover:opacity-90`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save settings</button>
          </div>
        )) : needSite(!stats ? <div className="flex justify-center py-10"><Loader2 className="animate-spin text-faint" /></div> : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2">
              {[["Visits", stats.totals.views], ["Visitors", stats.totals.uniques], ["Today", stats.totals.today], ["Last 7 days", stats.totals.week]].map(([l, v]) => <div key={String(l)} className="rounded-xl border border-line bg-panel px-3 py-2.5"><div className="text-[11.5px] text-faint">{l}</div><div className="text-xl font-semibold text-ink">{v}</div></div>)}
            </div>
            <div>
              <div className="mb-2 text-[12px] font-semibold text-muted">Visits, last 14 days</div>
              <div className="flex h-28 items-end gap-1">{stats.series.map((s) => <div key={s.day} title={`${s.day}: ${s.views} visits, ${s.uniques} visitors`} className="flex-1 rounded-t bg-avatar-teal/80" style={{ height: `${Math.max(3, (s.views / max) * 100)}%`, opacity: s.views ? 1 : 0.25 }} />)}</div>
              <div className="mt-1 flex justify-between text-[10px] text-faint"><span>{stats.series[0]?.day.slice(5)}</span><span>{stats.series[stats.series.length - 1]?.day.slice(5)}</span></div>
            </div>
            <div><div className="mb-2 text-[12px] font-semibold text-muted">Where visitors come from</div><Bars rows={stats.referrers} /></div>
            <div><div className="mb-2 text-[12px] font-semibold text-muted">Devices</div><Bars rows={stats.devices} /></div>
            <div><div className="mb-2 text-[12px] font-semibold text-muted">Countries</div><Bars rows={stats.countries} /></div>
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[12px] text-muted">Items saved by the website: <span className="text-ink">{stats.totals.savedItems}</span>{form?.supabaseUrl ? " (on AgenticVenus before you connected Supabase)" : ""}{stats.totals.last ? ` · last visit ${new Date(stats.totals.last).toLocaleString()}` : ""}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
