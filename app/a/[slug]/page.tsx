"use client";

// The customer's page of a Venus App (no login): scan the table QR, pick from the menu, place the order, pay by UPI and watch the
// status. The same page is the online booking form and the enquiry form for other businesses. Light, big touch targets, one column.
// Prices are shown here but never trusted: the server recomputes every total from the stored menu.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";

type Field = { key: string; label: string; type: string; options?: string[]; required?: boolean };
type Item = { id: string; name: string; category: string; price: number; veg: boolean | null };
type Cfg = { title: string; name: string; icon: string; accent: string; currency: string; kind: "order" | "booking" | "lead"; intro: string; whatsapp: string; upi: boolean; tables: number; menu: Item[]; fields: Field[] };
type Placed = { id: string; key: string; code: string; total?: number; status: string; upi?: { pa: string; link: string } };

const fmt = (n: number, cur: string) => `${cur}${(Math.round(n * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode: the page still works */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
// the page counts itself once when it opens: the day (so a visitor counts once a day), where they came from, which table QR. Nothing personal is sent.
function viewQuery(slug: string): string {
  try {
    const day = new Date().toISOString().slice(0, 10), key = `vapp:${slug}:seen`, seen = store.get(key) === day;
    if (!seen) store.set(key, day);
    const t = new URLSearchParams(window.location.search).get("t") || "";
    return `&view=1&u=${seen ? 0 : 1}&r=${encodeURIComponent(document.referrer.slice(0, 300))}&t=${encodeURIComponent(t.slice(0, 12))}`;
  } catch { return ""; }
}
const inp = "w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-[16px] text-slate-900 outline-none focus:border-slate-500";

export default function PublicApp() {
  const { slug } = useParams<{ slug: string }>();
  const [cfg, setCfg] = useState<Cfg | null>(null), [err, setErr] = useState("");
  const [table, setTable] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cat, setCat] = useState(""), [sheet, setSheet] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const [placed, setPlaced] = useState<Placed | null>(null), [live, setLive] = useState<{ status: string; pay: string } | null>(null);
  const [done, setDone] = useState(false);
  const lastKey = `vapp:${slug}:last`;
  const hold = useRef(false);

  useEffect(() => {
    try { const t = new URLSearchParams(window.location.search).get("t"); if (t) setTable(t.replace(/[^A-Za-z0-9 -]/g, "").slice(0, 12)); } catch { /* no query */ }
    (async () => {
      try {
        const r = await fetch(`/api/vapp-public?slug=${encodeURIComponent(String(slug))}${viewQuery(String(slug))}`, { cache: "no-store" });
        const d = await r.json();
        if (!r.ok) throw new Error(d?.error || "This page is not available.");
        setCfg(d); setCat(d.menu?.[0]?.category ?? "");
        const saved = store.get(lastKey);
        if (saved && d.kind === "order") { try { const p = JSON.parse(saved); if (p?.id && p?.key && Date.now() - (p.at || 0) < 6 * 3600_000) setPlaced(p); else store.del(lastKey); } catch { store.del(lastKey); } }
      } catch (e) { setErr(e instanceof Error ? e.message : "This page is not available."); }
    })();
  }, [slug, lastKey]);

  // live status of the placed order
  const poll = useCallback(async () => {
    if (!placed) return;
    try {
      const r = await fetch(`/api/vapp-public?slug=${encodeURIComponent(String(slug))}&order=${encodeURIComponent(placed.id)}&key=${encodeURIComponent(placed.key)}`, { cache: "no-store" });
      if (r.ok) { const d = await r.json(); setLive({ status: d.status, pay: d.pay }); }
    } catch { /* offline for a moment: the next poll tries again */ }
  }, [placed, slug]);
  useEffect(() => { if (!placed) return; poll(); const t = setInterval(() => { if (!document.hidden) poll(); }, 6000); return () => clearInterval(t); }, [placed, poll]);

  const accent = cfg?.accent || "#0f766e";
  const cats = useMemo(() => [...new Set((cfg?.menu ?? []).map((m) => m.category))], [cfg]);
  const lines = useMemo(() => (cfg?.menu ?? []).filter((m) => (cart[m.id] ?? 0) > 0).map((m) => ({ ...m, qty: cart[m.id] })), [cfg, cart]);
  const count = lines.reduce((a, l) => a + l.qty, 0), total = lines.reduce((a, l) => a + l.qty * l.price, 0);
  const bump = (id: string, d: number) => setCart((c) => { const n = Math.max(0, Math.min(30, (c[id] ?? 0) + d)); const o = { ...c }; if (n) o[id] = n; else delete o[id]; return o; });

  const submit = async () => {
    if (!cfg || hold.current) return;
    hold.current = true; setBusy(true); setMsg("");
    try {
      const body: Record<string, unknown> = { slug, action: "submit", ...form };
      if (cfg.kind === "order") { body.table = table; body.lines = lines.map((l) => ({ id: l.id, qty: l.qty })); }
      else for (const f of cfg.fields) if (f.required && !String(form[f.key] ?? "").trim()) throw new Error(`Please fill in: ${f.label}`);
      const r = await fetch("/api/vapp-public", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || "Could not send. Please try again.");
      if (cfg.kind === "order") { const p: Placed = { id: d.id, key: d.key, code: d.code, total: d.total, status: d.status, upi: d.upi }; setPlaced(p); setLive({ status: d.status, pay: "Unpaid" }); store.set(lastKey, JSON.stringify({ ...p, at: Date.now() })); setCart({}); setSheet(false); }
      else setDone(true);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not send. Please try again."); }
    finally { hold.current = false; setBusy(false); }
  };
  const claimPaid = async () => {
    if (!placed) return;
    try { await fetch("/api/vapp-public", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, action: "paid", id: placed.id, key: placed.key }) }); } catch { /* the owner can still confirm at the counter */ }
    poll();
  };

  const shell = (children: ReactNode) => (
    <div className="fixed inset-0 overflow-y-auto bg-slate-50 text-slate-900" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="mx-auto flex min-h-full max-w-xl flex-col bg-white shadow-sm">
        <div className="flex-1">{children}</div>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/?ref=made-by" target="_blank" rel="noopener noreferrer" className="block bg-[#0b0b10] py-3.5 text-center text-[13px] font-medium text-[#b9b9c9] hover:text-white">Made by <b className="font-bold text-white">AgenticVenus</b></a>
      </div>
    </div>
  );
  if (err) return shell(<div className="px-6 py-24 text-center"><div className="text-4xl">😕</div><p className="mt-3 text-base font-medium">{err}</p><p className="mt-1 text-sm text-slate-500">Please ask the staff for help.</p></div>);
  if (!cfg) return shell(<div className="py-32 text-center text-sm text-slate-400"><span className="animate-pulse">Loading…</span></div>);

  const head = (
    <div className="px-4 pb-3 pt-5" style={{ borderBottom: `3px solid ${accent}` }}>
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl text-2xl" style={{ background: accent + "22" }}>{cfg.icon}</span>
        <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-bold">{cfg.title}</h1>{cfg.kind === "order" && table && <div className="text-sm text-slate-500">Table {table}</div>}</div>
        {cfg.whatsapp && <a href={`https://wa.me/${cfg.whatsapp}`} target="_blank" rel="noopener noreferrer" className="rounded-full border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">WhatsApp</a>}
      </div>
      {cfg.intro && <p className="mt-2 text-sm text-slate-600">{cfg.intro}</p>}
    </div>
  );

  // ---------- order placed ----------
  if (cfg.kind === "order" && placed) {
    const st = live?.status ?? placed.status, pay = live?.pay ?? "Unpaid", paid = pay === "Paid", cancelled = /cancel/i.test(st);
    return shell(<>{head}
      <div className="px-4 py-6 text-center">
        <div className="text-5xl">{cancelled ? "❌" : "✅"}</div>
        <h2 className="mt-2 text-xl font-bold">{cancelled ? "Order cancelled" : "Order sent to the kitchen"}</h2>
        <div className="mt-1 text-sm text-slate-500">Order code</div>
        <div className="text-3xl font-extrabold tracking-widest" style={{ color: accent }}>{placed.code}</div>
        <div className="mx-auto mt-4 inline-flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2 text-sm font-semibold">Status: {st}{paid ? " · Paid ✓" : ""}</div>
        {placed.total !== undefined && <div className="mt-4 text-base">Total <b>{fmt(placed.total, cfg.currency)}</b></div>}
        {!paid && !cancelled && placed.upi && (
          <div className="mt-5 space-y-2">
            <a href={placed.upi.link} className="block rounded-xl py-3.5 text-base font-bold text-white" style={{ background: accent }}>Pay {fmt(placed.total ?? 0, cfg.currency)} with UPI</a>
            {pay === "Claimed" ? <p className="text-sm text-slate-500">Thanks! The staff will confirm your payment.</p> : <button type="button" onClick={claimPaid} className="w-full rounded-xl border border-slate-300 py-3 text-sm font-medium">I have paid</button>}
            <p className="text-xs text-slate-400">Opens your UPI app (GPay, PhonePe, Paytm…). You can also pay at the counter.</p>
          </div>
        )}
        {!paid && !cancelled && !placed.upi && <p className="mt-4 text-sm text-slate-500">Please pay at the counter.</p>}
        <button type="button" onClick={() => { store.del(lastKey); setPlaced(null); setLive(null); }} className="mt-6 text-sm font-medium underline" style={{ color: accent }}>Order something else</button>
      </div></>);
  }

  // ---------- booking / enquiry ----------
  if (cfg.kind !== "order") {
    if (done) return shell(<>{head}<div className="px-4 py-16 text-center"><div className="text-5xl">✅</div><h2 className="mt-3 text-xl font-bold">Thank you!</h2><p className="mt-1 text-sm text-slate-600">We have your request and will get back to you soon.</p>{cfg.whatsapp && <a href={`https://wa.me/${cfg.whatsapp}`} className="mt-5 inline-block rounded-xl px-5 py-3 font-semibold text-white" style={{ background: accent }}>Chat on WhatsApp</a>}</div></>);
    return shell(<>{head}
      <div className="space-y-3 px-4 py-5">
        {cfg.fields.map((f) => (
          <label key={f.key} className="block text-sm font-medium text-slate-700">{f.label}{f.required ? " *" : ""}
            {f.type === "longtext" ? <textarea rows={3} className={inp + " mt-1"} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              : f.type === "select" ? <select className={inp + " mt-1"} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}><option value="">Select…</option>{(f.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
              : <input className={inp + " mt-1"} type={f.type === "date" ? "date" : f.type === "time" ? "time" : f.type === "phone" ? "tel" : "text"} inputMode={f.type === "number" || f.type === "money" ? "decimal" : undefined} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />}
          </label>
        ))}
        {msg && <p className="text-sm text-red-600">{msg}</p>}
        <button type="button" disabled={busy} onClick={submit} className="w-full rounded-xl py-3.5 text-base font-bold text-white disabled:opacity-60" style={{ background: accent }}>{busy ? "Sending…" : cfg.kind === "booking" ? "Request booking" : "Send"}</button>
      </div></>);
  }

  // ---------- menu ----------
  return shell(<>
    {head}
    {cfg.menu.length === 0 ? <div className="px-4 py-16 text-center text-slate-500">The menu is not ready yet. Please ask the staff.</div> : (
      <>
        {cats.length > 1 && (
          <div className="sticky top-0 z-10 flex gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2.5">
            {cats.map((c) => <button key={c} type="button" onClick={() => { setCat(c); document.getElementById(`cat-${c}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ${cat === c ? "text-white" : "bg-slate-100 text-slate-700"}`} style={cat === c ? { background: accent } : undefined}>{c}</button>)}
          </div>
        )}
        <div className="pb-28">
          {cats.map((c) => (
            <section key={c} id={`cat-${c}`} className="scroll-mt-14 px-4 pt-4">
              <h2 className="mb-1 text-sm font-bold uppercase tracking-wide text-slate-500">{c}</h2>
              <ul className="divide-y divide-slate-100">
                {cfg.menu.filter((m) => m.category === c).map((m) => {
                  const q = cart[m.id] ?? 0;
                  return (
                    <li key={m.id} className="flex items-center gap-3 py-3">
                      <span className={`h-3.5 w-3.5 shrink-0 rounded-sm border-2 ${m.veg === true ? "border-green-600" : m.veg === false ? "border-red-600" : "border-transparent"}`} aria-hidden>{m.veg !== null && <span className={`m-auto mt-[1px] block h-1.5 w-1.5 rounded-full ${m.veg ? "bg-green-600" : "bg-red-600"}`} />}</span>
                      <div className="min-w-0 flex-1"><div className="break-words text-[15px] font-medium">{m.name}</div><div className="text-sm text-slate-500">{fmt(m.price, cfg.currency)}</div></div>
                      {q === 0 ? <button type="button" onClick={() => bump(m.id, 1)} className="rounded-xl border-2 px-5 py-2 text-sm font-bold" style={{ borderColor: accent, color: accent }}>ADD</button> : (
                        <div className="flex items-center overflow-hidden rounded-xl text-white" style={{ background: accent }}>
                          <button type="button" aria-label="Less" onClick={() => bump(m.id, -1)} className="h-10 w-10 text-lg font-bold">−</button>
                          <span className="w-6 text-center text-sm font-bold">{q}</span>
                          <button type="button" aria-label="More" onClick={() => bump(m.id, 1)} className="h-10 w-10 text-lg font-bold">+</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </>
    )}
    {count > 0 && !sheet && (
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-xl px-3 pt-2" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <button type="button" onClick={() => setSheet(true)} className="flex w-full items-center justify-between rounded-2xl px-5 py-4 text-white shadow-lg" style={{ background: accent }}>
          <span className="text-sm font-semibold">{count} item{count > 1 ? "s" : ""}</span><span className="text-base font-bold">View cart · {fmt(total, cfg.currency)}</span>
        </button>
      </div>
    )}
    {sheet && (
      <div className="fixed inset-0 z-30 flex items-end bg-black/40" onClick={() => setSheet(false)}>
        <div className="mx-auto max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white px-4 pt-4" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
          <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-bold">Your order</h2><button type="button" onClick={() => setSheet(false)} className="px-2 py-1 text-sm text-slate-500">Close</button></div>
          <ul className="divide-y divide-slate-100">
            {lines.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1"><div className="break-words text-[15px]">{l.name}</div><div className="text-sm text-slate-500">{fmt(l.price, cfg.currency)} each</div></div>
                <div className="flex items-center rounded-xl border border-slate-300"><button type="button" aria-label="Less" onClick={() => bump(l.id, -1)} className="h-9 w-9 text-lg">−</button><span className="w-6 text-center text-sm font-bold">{l.qty}</span><button type="button" aria-label="More" onClick={() => bump(l.id, 1)} className="h-9 w-9 text-lg">+</button></div>
                <div className="w-16 text-right text-sm font-semibold">{fmt(l.qty * l.price, cfg.currency)}</div>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-2">
            {cfg.tables > 0 && !table && <input className={inp} inputMode="numeric" placeholder="Table number" value={table} onChange={(e) => setTable(e.target.value.replace(/[^A-Za-z0-9 -]/g, "").slice(0, 12))} />}
            {cfg.tables === 0 && !table && <input className={inp} placeholder="Table number (optional)" value={table} onChange={(e) => setTable(e.target.value.replace(/[^A-Za-z0-9 -]/g, "").slice(0, 12))} />}
            {cfg.fields.map((f) => <input key={f.key} className={inp} type={f.type === "phone" ? "tel" : "text"} placeholder={f.label + " (optional)"} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />)}
          </div>
          <div className="mt-4 flex items-center justify-between text-base"><span>Total</span><b className="text-xl">{fmt(total, cfg.currency)}</b></div>
          {msg && <p className="mt-2 text-sm text-red-600">{msg}</p>}
          <button type="button" disabled={busy || count === 0} onClick={submit} className="mt-3 w-full rounded-2xl py-4 text-base font-bold text-white disabled:opacity-60" style={{ background: accent }}>{busy ? "Sending…" : cfg.upi ? "Place order and pay" : "Place order"}</button>
          <p className="mt-2 text-center text-xs text-slate-400">{cfg.upi ? "You pay in your own UPI app after placing the order." : "You pay at the counter."}</p>
        </div>
      </div>
    )}
  </>);
}
