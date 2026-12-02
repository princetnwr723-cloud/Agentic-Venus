"use client";

// Chat card for a ```vleads block (made by the vmaps.leads / vmaps.find tools): an animated lead map, a ranked and filterable list with a
// 0-100 score per lead, call / WhatsApp / e-mail / website / social buttons, and CSV download or copy.
// The block is plain JSON; every field is checked here before it is shown or turned into a link.
import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown, Clock, Copy, Download, Facebook, Globe, Instagram, Linkedin, Mail, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { toCsv, type LeadRow } from "@/lib/vmaps/csv";
import { scoreLead, whatsappLink, type Socials } from "@/lib/vmaps/leads";
import type { VMapSpec } from "./VMapView";
import { GRADE_COLOR, GRADE_WORD, gradeOf } from "./vmap-util";
import "./vmaps.css";

const View = dynamic(() => import("./VMapView"), {
  ssr: false,
  loading: () => <div className="flex h-72 items-center justify-center bg-bg text-xs text-faint"><span className="animate-pulse">Loading map…</span></div>,
});

const str = (v: unknown, n = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const okGeo = (lat: unknown, lon: unknown) => Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180;

function web(v: unknown): string | undefined {
  try {
    const u = new URL(str(v, 200));
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.toString() : undefined;
  } catch { return undefined; }
}
const mail = (v: unknown) => { const t = str(v, 120).toLowerCase(); return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(t) ? t : undefined; };
const tel = (v: unknown) => { const t = str(v, 24).replace(/[^0-9+()\-\s]/g, "").trim(); return t.replace(/\D/g, "").length >= 6 ? t : undefined; };

export type Lead = LeadRow & { score: number };
export type LeadsData = {
  title: string; rows: Lead[]; center?: { name: string; lat: number; lon: number }; radiusM?: number; scanned?: number; labels?: string[];
};

export function normLeads(raw: any): LeadsData | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.leads)) return null;
  const rows: Lead[] = raw.leads
    .filter((l: any) => l && str(l.name) && okGeo(l.lat, l.lon))
    .slice(0, 20)
    .map((l: any) => {
      const soc: Socials = {};
      for (const k of ["facebook", "instagram", "linkedin", "twitter", "youtube"] as const) { const u = web(l.soc?.[k]); if (u) soc[k] = u; }
      const base: LeadRow = {
        name: str(l.name, 100), lat: Number(l.lat), lon: Number(l.lon),
        distM: Number.isFinite(Number(l.distM)) ? Math.round(Number(l.distM)) : undefined,
        address: str(l.address, 120) || undefined, phone: tel(l.phone), website: web(l.website), email: mail(l.email), about: str(l.about, 200) || undefined,
        cat: str(l.cat, 24) || undefined, hours: str(l.hours, 60) || undefined, viaWeb: l.viaWeb === true ? true : undefined,
        soc: Object.keys(soc).length ? soc : undefined,
      };
      const given = Number(l.score);
      const score = Number.isFinite(given) ? Math.min(100, Math.max(0, Math.round(given))) : scoreLead({ ...base, socials: base.soc }).score;
      return { ...base, score };
    });
  if (!rows.length) return null;
  const c = raw.center && okGeo(raw.center.lat, raw.center.lon) ? { name: str(raw.center.name, 60) || "Search centre", lat: Number(raw.center.lat), lon: Number(raw.center.lon) } : undefined;
  const radiusM = Number(raw.radiusM);
  return {
    title: str(raw.title, 90) || "Leads", rows, center: c,
    radiusM: c && Number.isFinite(radiusM) && radiusM > 0 ? Math.min(50_000, radiusM) : undefined,
    scanned: Number.isFinite(Number(raw.scanned)) ? Math.round(Number(raw.scanned)) : undefined,
    labels: Array.isArray(raw.labels) ? raw.labels.map((x: unknown) => str(x, 24)).filter(Boolean).slice(0, 4) : undefined,
  };
}

const dist = (m?: number) => (m === undefined ? "" : m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const dial = (p: string) => `tel:${p.replace(/[^0-9+]/g, "")}`;

type Filter = "all" | "phone" | "whatsapp" | "email" | "website";
type Sort = "score" | "distance" | "name";
const DEFAULT_MSG = "Hello, I found your business on the map and would like to talk about working together. Is this a good time?";

/** Counts up from 0 once the card appears (instant for people who asked for reduced motion). */
function useCount(target: number, delay = 450, ms = 900): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    let raf = 0, t0 = 0;
    const timer = window.setTimeout(() => {
      const step = (now: number) => {
        if (!t0) t0 = now;
        const f = Math.min(1, (now - t0) / ms);
        setV(Math.round(target * (1 - Math.pow(1 - f, 3))));
        if (f < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, delay);
    return () => { window.clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [target, delay, ms]);
  return v;
}

function Stat({ label, value, of, i, color }: { label: string; value: number; of: number; i: number; color: string }) {
  const shown = useCount(value, 400 + i * 90);
  return (
    <div className="vm-pop rounded-lg border border-line bg-bg px-2.5 py-2" style={{ "--i": i } as CSSProperties}>
      <div className="text-[18px] font-semibold leading-none text-ink">{shown}<span className="text-[11px] font-normal text-faint">/{of}</span></div>
      <div className="mt-1 text-[10.5px] uppercase tracking-wide text-faint">{label}</div>
      <div className="vm-bar mt-1.5" style={{ "--c": color, "--i": i } as CSSProperties}><i style={{ width: `${of ? Math.round((value / of) * 100) : 0}%` }} /></div>
    </div>
  );
}

const chip = "inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-1 text-[11.5px] text-ink transition-colors hover:bg-panel2";

export default function VLeadsCard({ code, fallback }: { code: string; fallback: ReactNode }) {
  const data = useMemo(() => {
    try { return normLeads(JSON.parse(code)); } catch { return null; }
  }, [code]);
  const uid = useId().replace(/[^a-z0-9]/gi, "");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("score");
  const [active, setActive] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState(DEFAULT_MSG);
  const [showMsg, setShowMsg] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shown = useMemo(() => {
    const keep = rows.filter((r) => (filter === "phone" ? r.phone : filter === "whatsapp" ? whatsappLink(r.phone) : filter === "email" ? r.email : filter === "website" ? r.website : true));
    return [...keep].sort((a, b) =>
      sort === "distance" ? (a.distM ?? 1e9) - (b.distM ?? 1e9) : sort === "name" ? a.name.localeCompare(b.name) : b.score - a.score || (a.distM ?? 1e9) - (b.distM ?? 1e9));
  }, [rows, filter, sort]);

  const offset = data?.center ? 1 : 0;
  const spec: VMapSpec = useMemo(() => ({
    title: data?.title ?? "Leads",
    markers: [
      ...(data?.center ? [{ name: data.center.name, lat: data.center.lat, lon: data.center.lon, role: "center" as const, note: "search centre" }] : []),
      ...shown.map((r) => ({ name: r.name, lat: r.lat, lon: r.lon, grade: gradeOf(r.score), note: [`score ${r.score}`, dist(r.distM), r.phone].filter(Boolean).join(" · ") })),
    ],
    radiusM: data?.radiusM,
  }), [data, shown]);

  if (!data) return <>{fallback}</>;
  const { title, labels, scanned } = data;

  const count = (f: (r: Lead) => unknown) => rows.filter(f).length;
  const counts: Record<Filter, number> = {
    all: rows.length, phone: count((r) => r.phone), whatsapp: count((r) => whatsappLink(r.phone)), email: count((r) => r.email), website: count((r) => r.website),
  };
  const best = rows.filter((r) => r.score >= 70).length;
  const visible = all ? shown : shown.slice(0, 8);

  const flash = (key: string) => { setCopied(key); window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500); };
  const copy = async (key: string, text: string) => { try { await navigator.clipboard.writeText(text); flash(key); } catch { /* the browser refused: the download button still works */ } };
  const download = () => {
    const blob = new Blob([toCsv(shown)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `leads-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "vmaps"}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const pickRow = (i: number) => setActive((cur) => (cur === i ? null : i));
  const pickPin = (markerIndex: number) => {
    const i = markerIndex - offset;
    if (i < 0 || i >= shown.length) return;
    setActive(i);
    if (i >= 8) setAll(true);
    window.setTimeout(() => document.getElementById(`vl${uid}-${i}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80);
  };
  const FILTERS: Array<[Filter, string]> = [["all", "All"], ["phone", "Phone"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["website", "Website"]];

  return (
    <div className="vm-card my-2 overflow-hidden rounded-xl border border-line bg-panel" style={{ width: "40rem", maxWidth: "100%" }}>
      <div className="flex items-start gap-2 px-4 pt-3">
        <MapPin className="mt-1 h-4 w-4 text-faint" />
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">Vmaps · leads</div>
          <div className="truncate text-[15px] font-semibold text-ink">{title}</div>
          <div className="mt-0.5 text-[11.5px] text-faint">
            {scanned ? `${scanned} places checked · ` : ""}{best} top-grade lead{best === 1 ? "" : "s"}{labels?.length ? ` · ${labels.join(" + ")}` : ""}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 px-4 pt-3">
        <Stat label="Leads" value={rows.length} of={rows.length} i={0} color="#3FC9AE" />
        <Stat label="Phones" value={counts.phone} of={rows.length} i={1} color="#E7B24D" />
        <Stat label="WhatsApp" value={counts.whatsapp} of={rows.length} i={2} color="#7FBF93" />
        <Stat label="Emails" value={counts.email} of={rows.length} i={3} color="#F08A5E" />
      </div>

      <div className="mt-3"><View spec={spec} active={active === null ? null : active + offset} onPick={pickPin} height={300} /></div>

      <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3">
        {FILTERS.filter(([k]) => k === "all" || counts[k] > 0).map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setFilter(k); setActive(null); }}
            className={`rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${filter === k ? "border-transparent bg-ink text-bg" : "border-line text-ink hover:bg-panel2"}`}>
            {label} <span className="opacity-60">{counts[k]}</span>
          </button>
        ))}
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort leads"
          className="ml-auto rounded-full border border-line bg-bg px-2.5 py-1 text-[11.5px] text-ink">
          <option value="score">Best score</option>
          <option value="distance">Nearest</option>
          <option value="name">A to Z</option>
        </select>
      </div>

      <ol className="mt-2">
        {visible.map((r, i) => {
          const g = gradeOf(r.score), color = GRADE_COLOR[g];
          const wa = whatsappLink(r.phone, msg);
          const soc = r.soc ?? {};
          return (
            <li key={`${r.name}-${r.lat}-${r.lon}`} id={`vl${uid}-${i}`} className={`vm-row border-t border-line px-4 py-3 ${active === i ? "vm-active" : ""}`} style={{ "--i": i, "--c": color } as CSSProperties}>
              <button type="button" onClick={() => pickRow(i)} className="flex w-full items-start gap-3 text-left">
                <span className="vm-pop mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold text-[#0b0b0d]" style={{ background: color, "--i": i } as CSSProperties}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[14px] font-semibold text-ink">{r.name}</span>
                    <span title={GRADE_WORD[g]} className="rounded-full px-1.5 py-[1px] text-[10px] font-bold" style={{ background: `${color}26`, color }}>{g} · {r.score}</span>
                    {r.cat && <span className="rounded-full border border-line px-1.5 py-[1px] text-[10px] text-faint">{r.cat}</span>}
                    {r.viaWeb && <span title="Found by a web search, not on the business's own page: check it" className="rounded-full border border-line px-1.5 py-[1px] text-[10px] text-faint">from web · verify</span>}
                  </span>
                  <span className="vm-bar mt-1.5 block" style={{ "--c": color, "--i": i } as CSSProperties}><i style={{ width: `${r.score}%` }} /></span>
                  {r.about && <span className="mt-1.5 block text-[12.5px] text-faint">{r.about}</span>}
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-faint">
                    {r.distM !== undefined && <span>{dist(r.distM)} away</span>}
                    {r.address && <span>{r.address}</span>}
                    {r.hours && <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{r.hours}</span>}
                  </span>
                </span>
              </button>
              <div className="mt-2 flex flex-wrap gap-1.5 pl-10">
                {r.phone && <a className={chip} href={dial(r.phone)}><Phone className="h-3 w-3" />{r.phone}</a>}
                {wa && <a className={chip} href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-3 w-3" />WhatsApp</a>}
                {r.email && <a className={chip} href={`mailto:${r.email}`}><Mail className="h-3 w-3" />{r.email}</a>}
                {r.website && <a className={chip} href={r.website} target="_blank" rel="noopener noreferrer"><Globe className="h-3 w-3" />{host(r.website)}</a>}
                {soc.facebook && <a className={chip} href={soc.facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook"><Facebook className="h-3 w-3" /></a>}
                {soc.instagram && <a className={chip} href={soc.instagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram"><Instagram className="h-3 w-3" /></a>}
                {soc.linkedin && <a className={chip} href={soc.linkedin} target="_blank" rel="noopener noreferrer" aria-label="LinkedIn"><Linkedin className="h-3 w-3" /></a>}
                <a className={chip} href={`https://www.openstreetmap.org/directions?to=${r.lat}%2C${r.lon}`} target="_blank" rel="noopener noreferrer"><Navigation className="h-3 w-3" />Directions</a>
              </div>
            </li>
          );
        })}
        {!shown.length && <li className="border-t border-line px-4 py-6 text-center text-[12.5px] text-faint">No lead matches this filter.</li>}
      </ol>

      {shown.length > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="flex w-full items-center justify-center gap-1 border-t border-line py-2 text-[12px] text-faint transition-colors hover:bg-panel2 hover:text-ink">
          {all ? "Show fewer" : `Show all ${shown.length}`}<ChevronDown className={`h-3.5 w-3.5 transition-transform ${all ? "rotate-180" : ""}`} />
        </button>
      )}

      <div className="border-t border-line px-4 py-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={download} className={chip}><Download className="h-3.5 w-3.5" />Download CSV</button>
          <button type="button" onClick={() => copy("csv", toCsv(shown))} className={chip}>{copied === "csv" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}Copy CSV</button>
          <button type="button" onClick={() => copy("phones", shown.filter((r) => r.phone).map((r) => r.phone).join("\n"))} className={chip}>{copied === "phones" ? <Check className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}Copy phones</button>
          <button type="button" onClick={() => copy("emails", shown.filter((r) => r.email).map((r) => r.email).join("\n"))} className={chip}>{copied === "emails" ? <Check className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}Copy emails</button>
          <button type="button" onClick={() => setShowMsg((v) => !v)} className={chip}><MessageCircle className="h-3.5 w-3.5" />WhatsApp message</button>
        </div>
        {showMsg && (
          <div className="mt-2">
            <textarea value={msg} onChange={(e) => setMsg(e.target.value.slice(0, 300))} rows={3} aria-label="First WhatsApp message"
              className="w-full resize-none rounded-lg border border-line bg-bg px-3 py-2 text-[12.5px] text-ink outline-none" />
            <div className="mt-1 text-[11px] text-faint">This text is filled in when you tap a WhatsApp button. Nothing is sent by itself: WhatsApp opens and you press send.</div>
          </div>
        )}
        <div className="mt-2 text-[11px] leading-relaxed text-faint">
          Map data © OpenStreetMap contributors and each business&apos;s own public website. It can be outdated or incomplete: check before you contact anyone, and follow spam and data-protection rules (DPDP Act, TRAI/DND, WhatsApp policy).
        </div>
      </div>
    </div>
  );
}