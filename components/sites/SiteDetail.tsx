"use client";
// One published website, inside the Apps panel: Visits (counted for you), Data (messages from its forms, or a read-only look at your own
// Supabase) and Backend (ours, or your own Supabase). Keys are typed here, never into the chat; the secret key goes to the server, is stored
// encrypted, is never shown again and is never put into a page.
import { useEffect, useState } from "react";
import { Copy, ExternalLink, Loader2, Trash2 } from "lucide-react";
import type { StatsView } from "@/lib/site-plan";
import { Bars, Locked, PlanNote, StatCard, Top } from "@/components/sites/analytics-ui";
import { ago, fmt, sitesApi, type SiteView } from "@/components/sites/api";

type Row = { id: string; c: string; d: Record<string, string>; ts: number };
type SbRows = { table: string; count: number | null; columns: string[]; rows: Array<Record<string, string>> };
const input = "w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";
const btn = "inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-line bg-panel2 px-3.5 text-[13px] font-medium text-ink transition hover:bg-panel active:opacity-70 disabled:opacity-60";

export default function SiteDetail({ site, onChanged, onGone }: { site: SiteView; onChanged: () => void; onGone: () => void }) {
  const slug = site.slug, mode = site.backend.mode;
  const [tab, setTab] = useState<"visits" | "data" | "backend">("visits");
  const [stats, setStats] = useState<StatsView | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [colls, setColls] = useState<Record<string, number>>({});
  const [tables, setTables] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [table, setTable] = useState("");
  const [sb, setSb] = useState<SbRows | null>(null);
  const [form, setForm] = useState({ url: "", anonKey: "", serviceKey: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [tier, setTier] = useState("free");

  useEffect(() => {
    let dead = false;
    setErr("");
    (async () => {
      try {
        if (tab === "visits") { const r = await sitesApi<{ stats: StatsView }>({ action: "stats", slug }); if (!dead) { setStats(r.stats); setTier(r.stats.tier); } }
        if (tab === "data" && mode === "managed") { const r = await sitesApi<{ rows: Row[]; collections: Record<string, number> }>({ action: "rows", slug }); if (!dead) { setRows(r.rows); setColls(r.collections); } }
        if (tab === "data" && mode === "supabase") { const r = await sitesApi<{ tables: string[]; note?: string }>({ action: "sb_tables", slug }); if (!dead) { setTables(r.tables); setNote(r.note || ""); } }
      } catch (e) { if (!dead) setErr(e instanceof Error ? e.message : "Could not load."); }
    })();
    return () => { dead = true; };
  }, [slug, tab, mode]);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true); setErr("");
    try { return await fn(); } catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
  }
  const look = (t: string) => run(async () => { setTable(t); setSb(await sitesApi<SbRows>({ action: "sb_rows", slug, table: t })); });
  const connect = () => run(async () => { await sitesApi({ action: "connect_supabase", slug, url: form.url, anonKey: form.anonKey, serviceKey: form.serviceKey }); setForm({ url: "", anonKey: "", serviceKey: "" }); onChanged(); setTab("data"); });
  const managed = () => run(async () => { await sitesApi({ action: "use_managed", slug }); onChanged(); });
  const drop = () => {
    if (!window.confirm(`Take “${slug}” offline? Its files, visit numbers and form messages are deleted. This cannot be undone.`)) return;
    void run(async () => { await sitesApi({ action: "unpublish", slug }); onGone(); });
  };
  const delRow = (id: string) => run(async () => { await sitesApi({ action: "row_delete", slug, id }); setRows((l) => l.filter((x) => x.id !== id)); onChanged(); });
  const copy = async () => { try { await navigator.clipboard.writeText(site.url); setCopied(true); window.setTimeout(() => setCopied(false), 1400); } catch { /* the link is shown anyway */ } };
  const tabBtn = (k: typeof tab, label: string) => (
    <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${tab === k ? "border-gold bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}>{label}</button>
  );
  const card = (label: string, a: { views: number; uniques: number } | null) => (a ? <StatCard label={label} big={fmt(a.views)} small={`${fmt(a.uniques)} visitors`} /> : <Locked label={label} />);

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-panel p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <a href={site.url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold text-ink hover:underline">{site.url.replace(/^https?:\/\//, "")}<ExternalLink size={13} className="shrink-0 text-muted" /></a>
          <button type="button" onClick={copy} className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink" aria-label="Copy link" title={copied ? "Copied" : "Copy link"}><Copy size={14} /></button>
          <span className="ml-auto text-[11px] text-faint">v{site.version} · {site.files} files · updated {ago(site.updatedAt)}</span>
        </div>
        {site.suspended && <p className="mt-2 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">This site is suspended and is not shown to visitors.</p>}
        <div className="mt-3 flex flex-wrap gap-1.5">{tabBtn("visits", "Visits")}{tabBtn("data", "Data")}{tabBtn("backend", "Backend")}</div>
      </div>

      {tab === "visits" && (
        <div className="rounded-2xl border border-line bg-panel p-3.5">
          {!stats ? <p className="flex items-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Counting…</p> : (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">{card("Today", stats.today)}{card("Last 7 days", stats.last7)}{card("Last 30 days", stats.last30)}</div>
              <div>
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">Page views, last {stats.series.length} days</p>
                <Bars label="Page views per day" rows={stats.series.map((x) => ({ day: x.day, value: x.views, hint: `${x.views} views, ${x.uniques} visitors` }))} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3"><Top title="Top pages" list={stats.pages} /><Top title="Came from" list={stats.referrers} /><Top title="Countries" list={stats.countries} /></div>
              {stats.devices && <p className="text-[11px] text-faint">{fmt(stats.devices.mobile)} mobile · {fmt(stats.devices.desktop)} desktop</p>}
              <PlanNote locked={stats.locked} tier={tier} />
              <p className="text-[11px] text-faint">Bots are left out and a visitor counts once a day. The agent reads these same numbers: ask it “how is my site doing?”.</p>
            </div>
          )}
        </div>
      )}

      {tab === "data" && mode === "managed" && (
        <div className="rounded-2xl border border-line bg-panel p-3.5">
          <p className="text-xs text-muted">Messages from the forms on your site (a form that posts to <span className="text-ink">/_av/submit/contact</span>). Saved on our servers.</p>
          {Object.keys(colls).length > 0 && <p className="mt-2 text-[11px] text-faint">Forms: {Object.entries(colls).map(([k, n]) => `${k} (${n})`).join(" · ")}</p>}
          {rows.length === 0 ? <p className="mt-3 rounded-xl border border-line bg-bg px-3 py-6 text-center text-xs text-muted">No messages yet.</p> : (
            <ul className="mt-3 space-y-2">
              {rows.map((r) => (
                <li key={r.id} className="rounded-xl border border-line bg-bg px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-faint"><span>{r.c} · {ago(r.ts)}</span><button type="button" disabled={busy} onClick={() => delRow(r.id)} className="rounded-full p-1 text-muted hover:text-ink disabled:opacity-50" aria-label="Delete message"><Trash2 size={13} /></button></div>
                  <dl className="mt-1 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs">{Object.entries(r.d).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words text-ink">{v}</dd></div>)}</dl>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "data" && site.backend.mode === "supabase" && (
        <div className="rounded-2xl border border-line bg-panel p-3.5">
          <p className="text-xs text-muted">A read-only look at your own Supabase ({site.backend.url.replace(/^https?:\/\//, "")}). Nothing here can change your data.</p>
          {note && <p className="mt-2 text-[11px] text-faint">{note}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">{tables.map((t) => <button key={t} type="button" disabled={busy} onClick={() => look(t)} aria-pressed={table === t} className={`rounded-full border px-3 py-1 text-xs ${table === t ? "border-gold bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}>{t}</button>)}</div>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (table.trim()) void look(table.trim()); }}>
            <input value={table} onChange={(e) => setTable(e.target.value)} placeholder="or type a table name" className={input} aria-label="Table name" />
            <button type="submit" disabled={busy || !table.trim()} className="shrink-0 rounded-xl bg-white px-4 text-sm font-medium text-bg disabled:opacity-60">Show</button>
          </form>
          {sb && (
            <div className="mt-3">
              <p className="mb-1.5 text-[11px] text-faint">{sb.table}: {sb.count ?? "?"} rows (first {sb.rows.length})</p>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-max text-left text-xs">
                  <thead className="bg-bg text-muted"><tr>{sb.columns.map((c) => <th key={c} className="px-2.5 py-1.5 font-medium">{c}</th>)}</tr></thead>
                  <tbody>{sb.rows.map((r, i) => <tr key={i} className="border-t border-line">{sb.columns.map((c) => <td key={c} className="max-w-[16rem] truncate px-2.5 py-1.5 text-ink">{r[c]}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "backend" && (
        <div className="space-y-3">
          <div className={`rounded-2xl border p-3.5 ${mode === "managed" ? "border-gold bg-goldSoft" : "border-line bg-panel"}`}>
            <p className="text-sm font-medium text-ink">AgenticVenus backend {mode === "managed" && <span className="ml-1 text-[11px] font-normal text-muted">· in use</span>}</p>
            <p className="mt-0.5 text-xs text-muted">Forms on your site save to our servers and show up in the Data tab. Nothing to set up. Each site&apos;s data is kept apart from every other site.</p>
            {mode !== "managed" && <button type="button" disabled={busy} onClick={managed} className={btn + " mt-2"}>Use our backend instead</button>}
          </div>
          <div className={`rounded-2xl border p-3.5 ${mode === "supabase" ? "border-gold bg-goldSoft" : "border-line bg-panel"}`}>
            <p className="text-sm font-medium text-ink">My own Supabase {mode === "supabase" && <span className="ml-1 text-[11px] font-normal text-muted">· in use</span>}</p>
            <p className="mt-0.5 text-xs text-muted">Your data stays in your project. Your site gets <span className="text-ink">window.AV.supabase</span> (URL and anon key) to talk to it. The preview in the Data tab is read-only.</p>
            <div className="mt-3 space-y-2">
              <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="Project URL: https://abcd1234.supabase.co" className={input} aria-label="Supabase project URL" autoComplete="off" />
              <input value={form.anonKey} onChange={(e) => setForm({ ...form, anonKey: e.target.value })} placeholder="anon / publishable key (this one is public)" className={input} aria-label="Supabase anon key" autoComplete="off" />
              <input value={form.serviceKey} onChange={(e) => setForm({ ...form, serviceKey: e.target.value })} type="password" placeholder="secret key (optional): only for the preview, stored encrypted" className={input} aria-label="Supabase secret key" autoComplete="off" />
              <p className="text-[11px] text-faint">Supabase → Project Settings → API. The secret key is never put in your site and never shown again. Leave it empty if you prefer: the preview then shows only what your security rules allow.</p>
              <button type="button" disabled={busy || !form.url || !form.anonKey} onClick={connect} className="rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-bg disabled:opacity-60">{busy ? "Checking…" : mode === "supabase" ? "Save new keys" : "Connect my Supabase"}</button>
            </div>
          </div>
          <button type="button" disabled={busy} onClick={drop} className="flex items-center gap-1.5 px-1 text-xs text-red-300 hover:text-red-200 disabled:opacity-60"><Trash2 size={13} /> Take this site offline</button>
        </div>
      )}
      {err && <p className="whitespace-pre-wrap rounded-xl border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{err}</p>}
    </div>
  );
}
