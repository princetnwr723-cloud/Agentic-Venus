"use client";

// Chat card for a ```vapp block (made by the vapp.* tools): the owner's live business app, right inside the chat.
// The block only says which app ("app" id, optional "page"). The card loads the live data from /api/vapp and keeps it fresh,
// so orders that customers place from the QR page show up here by themselves. Everything is drawn from the cleaned spec:
// stat tiles, charts, kanban boards, tables, quick-add forms and the share page with printable table QR codes.
// Mobile first (one column, swipeable boards and tables, 44px touch targets) and it opens full screen on any device.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bell, Check, ChevronRight, Copy, ExternalLink, Maximize2, Minimize2, Printer, RefreshCw, Trash2 } from "lucide-react";
import { compute, parseFence, type Field, type Model, type Rec, type VApp } from "@/lib/vapp-core";

type Snap = { spec: VApp; recs: Rec[]; rev: number; version: number; slug: string | null };

async function api(action: string, extra: Record<string, unknown>): Promise<any> {
  const res = await fetch("/api/vapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || `App error (HTTP ${res.status}).`);
  return d;
}

const TONES: Array<[RegExp, string]> = [
  [/cancel|no.?show|overdue|expired|lost|reject|unpaid/i, "bg-avatar-coral/15 text-avatar-coral"],
  [/ready|done|served|paid|complete|active|won/i, "bg-avatar-sage/15 text-avatar-sage"],
  [/accept|confirm|doing|prepar|sent|review|expiring|claimed|progress/i, "bg-avatar-amber/15 text-avatar-amber"],
  [/new|open|lead|to.?do|draft|pending/i, "bg-avatar-sky/15 text-avatar-sky"],
];
const tone = (s: string) => TONES.find(([r]) => r.test(s))?.[1] ?? "bg-panel2 text-muted";
const ago = (ts: number) => { const s = Math.max(0, Math.round((Date.now() - ts) / 1000)); return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
const btn = "inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-line bg-panel2 px-3 text-xs font-medium text-ink transition hover:bg-panel disabled:opacity-50";

function Chip({ s }: { s: string }) { return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${tone(s)}`}>{s}</span>; }

function Stats({ m, accent }: { m: Extract<Model, { type: "stats" }>; accent: string }) {
  return (
    <div className="px-3 pt-3">
      {m.title && <div className="mb-1.5 text-xs font-semibold text-muted">{m.title}</div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {m.items.map((it, i) => (
          <div key={i} className="min-w-0 rounded-xl border border-line bg-panel2 px-3 py-2.5">
            <div className="truncate text-[11px] text-faint">{it.label}</div>
            <div className="mt-0.5 truncate text-xl font-semibold tabular-nums text-ink" style={{ color: accent }}>{it.text}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Chart({ m, accent }: { m: Extract<Model, { type: "chart" }>; accent: string }) {
  const n = m.values.length, max = Math.max(1, ...m.values);
  const W = 320, H = 130, pad = 18, bw = n ? (W - pad * 2) / n : 0;
  const x = (i: number) => pad + bw * i + bw / 2, y = (v: number) => H - 22 - (v / max) * (H - 48);
  const step = n > 14 ? 4 : n > 8 ? 2 : 1;
  const empty = m.values.every((v) => v === 0);
  return (
    <div className="px-3 pt-3">
      {m.title && <div className="mb-1 text-xs font-semibold text-muted">{m.title}</div>}
      <div className="rounded-xl border border-line bg-panel2 p-2">
        {empty ? <div className="py-6 text-center text-xs text-faint">No data yet</div> : (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={m.title || "chart"}>
            {[0.5, 1].map((f) => <line key={f} x1={pad} x2={W - pad} y1={y(max * f)} y2={y(max * f)} stroke="currentColor" className="text-line" strokeWidth="0.5" strokeDasharray="2 3" />)}
            {m.kind === "line" ? (
              <>
                <polyline fill="none" stroke={accent} strokeWidth="2" strokeLinejoin="round" points={m.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
                {m.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="2.5" fill={accent} />)}
              </>
            ) : m.values.map((v, i) => <rect key={i} x={x(i) - Math.min(bw * 0.32, 14)} y={y(v)} width={Math.min(bw * 0.64, 28)} height={Math.max(1, H - 22 - y(v))} rx="3" fill={accent} opacity="0.9" />)}
            {m.values.map((v, i) => (n <= 8 && v > 0 ? <text key={`v${i}`} x={x(i)} y={y(v) - 3} textAnchor="middle" fontSize="8" fill="currentColor" className="text-muted">{m.texts[i].replace(/\.00$/, "")}</text> : null))}
            {m.labels.map((l, i) => (i % step === 0 ? <text key={`l${i}`} x={x(i)} y={H - 8} textAnchor="middle" fontSize="8" fill="currentColor" className="text-faint">{l.length > 9 ? l.slice(0, 8) + "…" : l}</text> : null))}
          </svg>
        )}
      </div>
    </div>
  );
}

function Board({ m, act, busy }: { m: Extract<Model, { type: "board" }>; act: (id: string, status: string) => void; busy: Set<string> }) {
  return (
    <div className="pt-3">
      {m.title && <div className="mb-1.5 px-3 text-xs font-semibold text-muted">{m.title}</div>}
      <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto px-3 pb-2">
        {m.columns.map((c) => (
          <div key={c.status} className="w-[78%] max-w-[260px] shrink-0 snap-start rounded-xl border border-line bg-panel2 p-2 sm:w-[240px]">
            <div className="mb-2 flex items-center justify-between px-1"><Chip s={c.status} /><span className="text-[11px] tabular-nums text-faint">{c.count}</span></div>
            <div className="space-y-2">
              {c.items.length === 0 && <div className="px-1 py-3 text-center text-[11px] text-faint">Empty</div>}
              {c.items.map((it) => (
                <div key={it.id} className="rounded-lg border border-line bg-bg px-2.5 py-2">
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0 break-words text-[13px] font-semibold text-ink">{it.title}</div><span className="shrink-0 text-[10px] text-faint">{ago(it.ts)}</span></div>
                  {it.sub && <div className="mt-0.5 break-words text-xs text-muted">{it.sub}</div>}
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium tabular-nums text-ink">{it.extra}</span>
                    {it.next && <button type="button" disabled={busy.has(it.id)} onClick={() => act(it.id, it.next as string)} className="inline-flex min-h-[32px] items-center gap-0.5 rounded-md bg-panel2 px-2 text-[11px] font-medium text-ink ring-1 ring-line active:opacity-70 disabled:opacity-50">{it.next}<ChevronRight className="h-3 w-3" /></button>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Table({ m, act, del, busy }: { m: Extract<Model, { type: "table" | "list" }>; act: (id: string, status: string) => void; del: (id: string) => void; busy: Set<string> }) {
  const stIdx = m.columns.findIndex((c) => c.key === "status");
  return (
    <div className="px-3 pt-3">
      <div className="mb-1.5 flex items-center justify-between"><div className="text-xs font-semibold text-muted">{m.title || ""}</div><div className="text-[11px] text-faint">{m.count} total</div></div>
      {m.rows.length === 0 ? <div className="rounded-xl border border-line bg-panel2 py-6 text-center text-xs text-faint">Nothing here yet</div> : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[420px] border-collapse text-left text-[12.5px]">
            <thead className="bg-panel2 text-[11px] text-faint"><tr>{m.columns.map((c) => <th key={c.key} className="whitespace-nowrap px-2.5 py-2 font-medium">{c.label}</th>)}<th className="w-8" /></tr></thead>
            <tbody className="divide-y divide-line">
              {m.rows.map((r) => (
                <tr key={r.id} className="align-top">
                  {r.cells.map((c, i) => (
                    <td key={i} className="max-w-[220px] break-words px-2.5 py-2 text-ink">
                      {i === stIdx && c ? (
                        <select value={c} disabled={busy.has(r.id)} onChange={(e) => act(r.id, e.target.value)} className={`max-w-[120px] rounded-full border-0 px-2 py-1 text-[11px] font-medium outline-none ${tone(c)}`} aria-label="Status">
                          {m.statuses.map((s) => <option key={s} value={s} className="bg-panel text-ink">{s}</option>)}
                        </select>
                      ) : c}
                    </td>
                  ))}
                  <td className="px-1 py-1"><button type="button" aria-label="Delete" disabled={busy.has(r.id)} onClick={() => del(r.id)} className="flex h-8 w-8 items-center justify-center rounded-md text-faint hover:text-avatar-coral"><Trash2 className="h-3.5 w-3.5" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FormBlock({ m, onAdd }: { m: Extract<Model, { type: "form" }>; onAdd: (coll: string, data: Record<string, unknown>) => Promise<void> }) {
  const [v, setV] = useState<Record<string, string | boolean>>({});
  const [err, setErr] = useState(""), [ok, setOk] = useState(false), [pending, setPending] = useState(false);
  const set = (k: string, x: string | boolean) => { setV((p) => ({ ...p, [k]: x })); setOk(false); };
  const submit = async () => {
    setErr(""); setPending(true);
    try { await onAdd(m.collection, v); setV({}); setOk(true); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); } finally { setPending(false); }
  };
  const input = "min-h-[40px] w-full rounded-lg border border-line bg-bg px-2.5 text-[16px] text-ink outline-none focus:border-faint sm:text-sm";
  const field = (f: Field): ReactNode => {
    const val = v[f.key];
    if (f.type === "bool") return <label className="flex min-h-[40px] items-center gap-2 text-sm text-ink"><input type="checkbox" checked={val === true} onChange={(e) => set(f.key, e.target.checked)} className="h-4 w-4" /> {f.label}</label>;
    if (f.type === "select") return <select value={String(val ?? "")} onChange={(e) => set(f.key, e.target.value)} className={input}><option value="">{f.label}…</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
    if (f.type === "longtext") return <textarea value={String(val ?? "")} onChange={(e) => set(f.key, e.target.value)} placeholder={f.label} rows={2} className={input + " py-2"} />;
    const type = f.type === "date" ? "date" : f.type === "time" ? "time" : f.type === "phone" ? "tel" : "text";
    return <input type={type} inputMode={f.type === "number" || f.type === "money" ? "decimal" : undefined} value={String(val ?? "")} onChange={(e) => set(f.key, e.target.value)} placeholder={f.label + (f.required ? " *" : "")} aria-label={f.label} className={input} />;
  };
  return (
    <div className="px-3 pt-3">
      <div className="rounded-xl border border-line bg-panel2 p-3">
        {m.title && <div className="mb-2 text-xs font-semibold text-muted">{m.title}</div>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{m.fields.map((f) => <div key={f.key} className={f.type === "longtext" ? "sm:col-span-2" : ""}>{field(f)}</div>)}</div>
        <div className="mt-2.5 flex items-center gap-3">
          <button type="button" onClick={submit} disabled={pending} className="min-h-[40px] rounded-lg bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50">{pending ? "Saving…" : "Add"}</button>
          {ok && <span className="inline-flex items-center gap-1 text-xs text-avatar-sage"><Check className="h-3.5 w-3.5" /> Saved</span>}
          {err && <span className="text-xs text-avatar-coral">{err}</span>}
        </div>
      </div>
    </div>
  );
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const qrUrl = (data: string, size = 320) => `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=0&data=${encodeURIComponent(data)}`;
function openSheet(title: string, link: string, tables: number) {
  const w = window.open("", "_blank"); if (!w) return;
  const items = tables ? Array.from({ length: tables }, (_, i) => ({ label: `Table ${i + 1}`, url: `${link}?t=${i + 1}` })) : [{ label: "Scan to open", url: link }];
  w.document.write(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} QR codes</title>` +
    `<style>body{font-family:system-ui,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 12px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}.c{border:1px solid #bbb;border-radius:12px;padding:14px;text-align:center;break-inside:avoid}.c img{width:170px;height:170px}.c b{display:block;font-size:20px;margin-top:8px}.c small{color:#666}@media print{button{display:none}}</style>` +
    `<h1>${esc(title)}</h1><button onclick="window.print()" style="margin-bottom:12px;padding:8px 14px">Print</button><div class="g">` +
    items.map((i) => `<div class="c"><img src="${esc(qrUrl(i.url, 340))}" alt="QR"><b>${esc(i.label)}</b><small>Scan to order and pay</small></div>`).join("") + `</div>`);
  w.document.close();
}

function Links({ spec, slug }: { spec: VApp; slug: string | null }) {
  const [copied, setCopied] = useState("");
  const pub = spec.public;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  if (!pub || !slug) return <div className="px-3 pt-3"><div className="rounded-xl border border-line bg-panel2 p-3 text-xs text-muted">No public page yet. Tell Venus: “let customers {spec.kind === "salon" ? "book online" : spec.kind === "restaurant" ? "order by QR from the table" : "contact me through a form"}”.</div></div>;
  const link = `${origin}/a/${slug}`;
  const copy = async (t: string, k: string) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 1500); } catch { /* clipboard blocked: the link is shown anyway */ } };
  return (
    <div className="px-3 pt-3">
      <div className="rounded-xl border border-line bg-panel2 p-3">
        <div className="text-xs font-semibold text-muted">Public {pub.kind} page · live</div>
        <div className="mt-1.5 break-all text-[13px] text-ink">{link}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => copy(link, "main")}>{copied === "main" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied === "main" ? "Copied" : "Copy link"}</button>
          <a className={btn} href={link} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" /> Open</a>
          <button type="button" className={btn} onClick={() => openSheet(spec.title, link, pub.tables ?? 0)}><Printer className="h-3.5 w-3.5" /> Print QR sheet</button>
        </div>
        {pub.upi ? <div className="mt-2 text-[11px] text-faint">Payments go to UPI {pub.upi}. Customers pay in their own UPI app; confirm each payment here.</div> : pub.kind === "order" ? <div className="mt-2 text-[11px] text-faint">No UPI id set: customers order and pay at the counter.</div> : null}
      </div>
      {pub.kind === "order" && (
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {(pub.tables ? Array.from({ length: Math.min(pub.tables, 12) }, (_, i) => i + 1) : [0]).map((t) => (
            <div key={t} className="rounded-xl border border-line bg-panel2 p-2 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrUrl(t ? `${link}?t=${t}` : link, 200)} alt={t ? `QR for table ${t}` : "QR"} className="mx-auto h-auto w-full max-w-[110px] rounded bg-white p-1" loading="lazy" />
              <div className="mt-1 text-[11px] font-medium text-ink">{t ? `Table ${t}` : "Order here"}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function VAppCard({ code, fallback }: { code: string; fallback: ReactNode }) {
  const ref = useMemo(() => parseFence(code), [code]);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [err, setErr] = useState(""), [pageId, setPageId] = useState(ref?.page ?? ""), [full, setFull] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set()), [fresh, setFresh] = useState(0), [spin, setSpin] = useState(false);
  const rev = useRef(-1), seen = useRef<number>(0), fails = useRef(0), alive = useRef(true), first = useRef(true);

  const beep = () => { try { const A = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext; const c = new A(); const o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = 0.05; o.start(); o.stop(c.currentTime + 0.18); setTimeout(() => c.close(), 400); } catch { /* sound is optional */ } };

  const load = useCallback(async (force = false) => {
    if (!ref) return;
    try {
      const d = await api("snapshot", { appId: ref.app, rev: force ? undefined : rev.current, force });
      fails.current = 0; setErr("");
      if (!alive.current || !d.changed) return;
      rev.current = d.rev;
      const next: Snap = { spec: d.spec, recs: d.recs, rev: d.rev, version: d.version, slug: d.slug };
      const fromPublic = next.recs.filter((r) => r.src === "public" && r.ts > seen.current);
      if (first.current) { first.current = false; seen.current = Math.max(0, ...next.recs.filter((r) => r.src === "public").map((r) => r.ts)); }
      else if (fromPublic.length) { setFresh(fromPublic.length); beep(); setTimeout(() => setFresh(0), 9000); seen.current = Math.max(...fromPublic.map((r) => r.ts)); }
      setSnap(next);
    } catch (e) { fails.current++; if (!snap) setErr(e instanceof Error ? e.message : "Could not load the app."); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);

  useEffect(() => {
    alive.current = true; first.current = true; rev.current = -1; load(true);
    const t = setInterval(() => { if (!document.hidden && fails.current < 4) load(); }, 9000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive.current = false; clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [load]);

  useEffect(() => { if (!full) return; const o = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = o; }; }, [full]);

  const wrap = async (id: string, f: () => Promise<unknown>) => {
    setBusy((b) => new Set(b).add(id));
    try { await f(); await load(true); } catch (e) { setErr(e instanceof Error ? e.message : "Failed."); setTimeout(() => setErr(""), 4000); }
    finally { setBusy((b) => { const n = new Set(b); n.delete(id); return n; }); }
  };
  const act = (id: string, status: string) => wrap(id, () => api("rec_status", { appId: ref!.app, id, status }));
  const del = (id: string) => { if (window.confirm("Delete this record permanently?")) wrap(id, () => api("rec_delete", { appId: ref!.app, id })); };
  const add = async (collection: string, data: Record<string, unknown>) => { await api("rec_add", { appId: ref!.app, collection, data }); await load(true); };

  const page = snap ? snap.spec.pages.find((p) => p.id === pageId) ?? snap.spec.pages[0] : null;
  const models = useMemo(() => {
    if (!snap || !page) return [];
    const now = Date.now();
    return page.blocks.map((b) => { try { return compute(b, snap.spec, snap.recs, now); } catch { return { type: "text", body: "This block could not be drawn." } as Model; } });
  }, [snap, page]);

  if (!ref) return <>{fallback}</>;
  const accent = snap?.spec.accent || "#3FC9AE";
  const refresh = async () => { setSpin(true); await load(true); setTimeout(() => setSpin(false), 400); };

  const body = (
    <div className={`overflow-hidden border border-line bg-panel ${full ? "min-h-full" : "my-3 rounded-xl2"}`}>
      <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5" style={full ? { paddingTop: "max(0.625rem, env(safe-area-inset-top))" } : undefined}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg" style={{ background: accent + "26" }}>{snap?.spec.icon ?? "📊"}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-ink">{snap?.spec.title ?? "Loading app…"}</div>
          <div className="flex items-center gap-1.5 text-[11px] text-faint"><span className="h-1.5 w-1.5 rounded-full bg-avatar-sage" /> Live{snap ? ` · ${snap.recs.length} records · v${snap.version}` : ""}</div>
        </div>
        <button type="button" onClick={refresh} aria-label="Refresh" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-panel2"><RefreshCw className={`h-4 w-4 ${spin ? "animate-spin" : ""}`} /></button>
        <button type="button" onClick={() => setFull((f) => !f)} aria-label={full ? "Close full screen" : "Open full screen"} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-panel2">{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
      </div>
      {fresh > 0 && <div className="flex items-center gap-2 bg-avatar-amber/15 px-3 py-2 text-xs font-medium text-avatar-amber"><Bell className="h-3.5 w-3.5" /> {fresh} new from customers</div>}
      {err && <div className="px-3 py-2 text-xs text-avatar-coral">{err}</div>}
      {!snap && !err && <div className="flex h-40 items-center justify-center text-xs text-faint"><span className="animate-pulse">Opening your app…</span></div>}
      {snap && page && (
        <>
          {snap.spec.pages.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2" role="tablist">
              {snap.spec.pages.map((p) => {
                const on = p.id === page.id;
                return <button key={p.id} type="button" role="tab" aria-selected={on} onClick={() => setPageId(p.id)} className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition ${on ? "text-bg" : "bg-panel2 text-muted hover:text-ink"}`} style={on ? { background: accent } : undefined}>{p.icon && <span>{p.icon}</span>}{p.title}</button>;
              })}
            </div>
          )}
          <div className="pb-3">
            {models.length === 0 && <div className="px-4 py-10 text-center text-sm text-faint">This page is empty. Ask Venus to add something here.</div>}
            {models.map((m, i) => {
              switch (m.type) {
                case "stats": return <Stats key={i} m={m} accent={accent} />;
                case "chart": return <Chart key={i} m={m} accent={accent} />;
                case "board": return <Board key={i} m={m} act={act} busy={busy} />;
                case "table": case "list": return <Table key={i} m={m} act={act} del={del} busy={busy} />;
                case "form": return <FormBlock key={i} m={m} onAdd={add} />;
                case "links": return <Links key={i} spec={snap.spec} slug={snap.slug} />;
                default: return <div key={i} className="px-3 pt-3">{m.title && <div className="mb-1 text-xs font-semibold text-muted">{m.title}</div>}<div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">{m.body}</div></div>;
              }
            })}
          </div>
        </>
      )}
    </div>
  );
  return full && typeof document !== "undefined" ? createPortal(<div className="fixed inset-0 z-[90] overflow-y-auto bg-bg"><div className="mx-auto max-w-5xl">{body}</div></div>, document.body) : body;
}
