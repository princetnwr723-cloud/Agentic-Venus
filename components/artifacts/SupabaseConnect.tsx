"use client";
// "Connect Supabase": the backend of the website. The visitor's data (orders, bookings, notes ...) goes to the owner's own Supabase project.
//  - works before publishing too: the URL and the public anon key are given to the preview as window.ENV.SUPABASE_URL / SUPABASE_ANON_KEY
//  - once the website is live they are saved with it (the published page reads and writes the table venus_kv with the anon key; row level security protects it)
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Loader2, Plug, Unplug } from "lucide-react";
import { SUPABASE_SQL } from "@/lib/site-storage-client";
import type { EnvValues } from "@/lib/artifacts";
import type { SiteApi } from "@/components/artifacts/useSite";

const inp = "h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-avatar-sage";
const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-semibold transition disabled:opacity-50";
const GREEN = "#3ECF8E";

const URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i;
export const SB_URL = "SUPABASE_URL";
export const SB_KEY = "SUPABASE_ANON_KEY";

type Probe = { state: "ok" | "no-table" | "bad-key" | "unreachable"; text: string };
async function probe(url: string, key: string): Promise<Probe> {
  try {
    const r = await fetch(`${url}/rest/v1/venus_kv?select=key&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (r.ok) return { state: "ok", text: "Connected. The table venus_kv is ready." };
    if (r.status === 404) return { state: "no-table", text: "Connected, but the table venus_kv is missing. Run the SQL below once in your Supabase SQL editor." };
    if (r.status === 401 || r.status === 403) return { state: "bad-key", text: "Supabase refused this key. Copy the anon / publishable key again from Project Settings > API." };
    return { state: "unreachable", text: `Supabase answered ${r.status}. Check the project URL.` };
  } catch { return { state: "unreachable", text: "Could not reach this Supabase project. Check the URL and your internet." }; }
}

function looksPrivate(key: string): boolean {
  if (/service_role/i.test(key)) return true;
  try { const b = key.split(".")[1] || ""; const j = JSON.parse(atob(b.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b.length % 4)) % 4))); return j?.role === "service_role"; } catch { return false; }
}

export default function SupabaseConnect({ site, env, onEnv }: { site: SiteApi; env: EnvValues; onEnv: (v: EnvValues) => void }) {
  const saved = useMemo(() => ({ url: site.site?.settings.supabaseUrl || env[SB_URL] || "", key: site.site?.settings.supabaseKey || env[SB_KEY] || "" }), [site.site?.settings.supabaseUrl, site.site?.settings.supabaseKey, env]);
  const [url, setUrl] = useState(saved.url);
  const [key, setKey] = useState(saved.key);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Probe | null>(null);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { setUrl(saved.url); setKey(saved.key); }, [saved.url, saved.key]);
  const connected = Boolean(saved.url && saved.key);

  async function connect() {
    setProblem(""); setRes(null);
    const u = url.trim().replace(/\/+$/, ""); const k = key.trim();
    if (!URL_RE.test(u)) { setProblem("The project URL must look like https://xxxx.supabase.co"); return; }
    if (k.length < 20) { setProblem("Paste the anon / publishable key of the project."); return; }
    if (looksPrivate(k)) { setProblem("That is a service_role key. It must never be in a website. Use the anon / publishable key."); return; }
    setBusy(true);
    const p = await probe(u, k);
    setRes(p);
    if (p.state === "ok" || p.state === "no-table") {
      onEnv({ ...env, [SB_URL]: u, [SB_KEY]: k });
      if (site.site) await site.save({ supabaseUrl: u, supabaseKey: k });
    }
    setBusy(false);
  }
  async function disconnect() {
    const next = { ...env }; delete next[SB_URL]; delete next[SB_KEY];
    onEnv(next);
    if (site.site) await site.save({ supabaseUrl: "", supabaseKey: "" });
    setUrl(""); setKey(""); setRes(null);
  }
  const copySql = async () => { try { await navigator.clipboard.writeText(SUPABASE_SQL); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* blocked */ } };
  const step = "flex gap-3";
  const num = "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-panel2 text-[12px] font-semibold text-ink";

  return (
    <div className="space-y-4 text-[13px] text-ink">
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-3.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: GREEN + "22", color: GREEN }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.4 2.2c.5-.6 1.5-.2 1.5.6v8.2h5.3c.9 0 1.4 1 .8 1.7l-9.6 9.1c-.5.6-1.5.2-1.5-.6v-8.2H4.6c-.9 0-1.4-1-.8-1.7l9.6-9.1z" /></svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold">Supabase</div>
          <div className="text-[12px] text-muted">{connected ? "Connected: this website saves its data in your Supabase." : "Give this website a real backend: database, saved orders, bookings, notes."}</div>
        </div>
        {connected ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-avatar-sage/15 px-2.5 py-1 text-[11px] font-medium text-avatar-sage"><CheckCircle2 size={12} /> Connected</span> : null}
      </div>

      <div className={step}><span className={num}>1</span><div className="min-w-0 flex-1">
        <div className="font-medium">Create a free project</div>
        <a href="https://supabase.com/dashboard/new" target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-avatar-sky hover:underline">Open supabase.com <ExternalLink size={11} /></a>
      </div></div>

      <div className={step}><span className={num}>2</span><div className="min-w-0 flex-1">
        <div className="font-medium">Create the table (once)</div>
        <div className="mt-0.5 text-[12px] text-muted">In Supabase open SQL Editor, paste this and press Run.</div>
        <pre className="mt-2 max-h-36 overflow-auto rounded-xl bg-bg p-2.5 font-mono text-[11px] leading-snug text-ink">{SUPABASE_SQL}</pre>
        <button type="button" onClick={copySql} className={`${btn} mt-2 h-9 w-full bg-panel2 text-ink`}>{copied ? <Check size={14} /> : <Copy size={14} />} Copy SQL</button>
      </div></div>

      <div className={step}><span className={num}>3</span><div className="min-w-0 flex-1 space-y-2">
        <div className="font-medium">Paste the project URL and the anon key</div>
        <div className="text-[12px] text-muted">Project Settings &gt; API. The anon / publishable key is public by design. Never the service_role key.</div>
        <input className={inp} placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} autoComplete="off" />
        <input className={inp} type="password" placeholder="anon / publishable key" value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} autoComplete="off" />
      </div></div>

      {problem && <div className="flex items-start gap-2 rounded-xl bg-avatar-coral/10 px-3 py-2 text-[12px] text-avatar-coral"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{problem}</div>}
      {res && <div className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] ${res.state === "ok" ? "bg-avatar-sage/10 text-avatar-sage" : res.state === "no-table" ? "bg-avatar-amber/10 text-avatar-amber" : "bg-avatar-coral/10 text-avatar-coral"}`}>{res.state === "ok" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}{res.text}</div>}

      <button type="button" onClick={connect} disabled={busy || !url.trim() || !key.trim()} className={`${btn} w-full text-black hover:opacity-90`} style={{ background: GREEN }}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Plug size={15} />} {connected ? "Test and save again" : "Connect Supabase"}
      </button>
      {connected && <button type="button" onClick={disconnect} className="inline-flex items-center gap-1.5 text-[12px] text-avatar-coral hover:underline"><Unplug size={13} /> Disconnect Supabase</button>}
      <div className="text-[11.5px] leading-relaxed text-faint">{site.site ? "The live website now saves its data in your Supabase." : "Publish the website and it will use your Supabase. Until then the preview reads the same keys from window.ENV."} Without Supabase the data is kept on AgenticVenus.</div>
    </div>
  );
}
