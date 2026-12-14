"use client";
// Everything the Share / Publish / More windows need about the website of one artifact: its state, publish, settings, analytics,
// the custom domain (Pro) and Supabase. One hook, so the windows never disagree.
import { useCallback, useEffect, useState } from "react";
import type { Artifact } from "@/lib/artifacts";

export type SiteSettings = { title: string; description: string; emoji: string; supabaseUrl: string; supabaseKey: string; trackVisits: boolean; customDomain: string };
export type Site = { slug: string; url: string; title: string; views: number; updatedAt: number; settings: SiteSettings };
export type Stats = { totals: { views: number; uniques: number; today: number; week: number; month: number; last: number; savedItems: number }; series: Array<{ day: string; views: number; uniques: number }>; referrers: Array<{ name: string; count: number }>; devices: Array<{ name: string; count: number }>; countries: Array<{ name: string; count: number }>; pages: Array<{ name: string; count: number }> };
export type DnsRecord = { type: string; name: string; value: string; note: string };

export async function siteApi<T = any>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch("/api/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d?.error || `Failed (HTTP ${r.status}).`), { status: r.status });
  return d as T;
}

export const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

export function useSite(artifact: Artifact, chatId: string | null) {
  const [site, setSite] = useState<Site | null>(null);
  const [domain, setDomain] = useState("agenticvnus.xyz");
  const [pro, setPro] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [dns, setDns] = useState<DnsRecord | null>(null);
  const [pointed, setPointed] = useState<boolean | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const d = await siteApi<{ site: Site | null; domain: string; pro: boolean }>({ action: "for", chatId, artId: artifact.id });
      setSite(d.site); setPro(Boolean(d.pro)); if (d.domain) setDomain(d.domain);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load."); }
    setLoading(false);
  }, [chatId, artifact.id]);
  useEffect(() => { setSite(null); setStats(null); setDns(null); setPointed(null); setMsg(""); void load(); }, [load]);

  const run = useCallback(async <T,>(what: string, fn: () => Promise<T>): Promise<T | null> => {
    setBusy(what); setErr(""); setMsg("");
    try { return await fn(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong."); return null; }
    finally { setBusy(""); }
  }, []);

  /** Puts the newest version online. `supabase` (from the Connect Supabase window) is saved with the site the first time. */
  const publish = useCallback(async (name?: string, supabase?: { url: string; key: string }) => {
    const d = await run("publish", () => siteApi<{ site: Site; domain: string }>({ action: "publish", chatId, artifact, ...(name && (!site || name !== site.slug) ? { slug: name } : {}) }));
    if (!d) return null;
    let next = d.site;
    setDomain(d.domain);
    if (supabase?.url && supabase.key && !next.settings.supabaseUrl) {
      try { next = (await siteApi<{ site: Site }>({ action: "save", slug: next.slug, settings: { supabaseUrl: supabase.url, supabaseKey: supabase.key } })).site; } catch (e) { setErr(e instanceof Error ? e.message : "Published, but Supabase could not be saved."); }
    }
    setSite(next); setMsg(site ? "Updated. The live site shows this version." : "Your website is live.");
    return next;
  }, [run, chatId, artifact, site]);

  const save = useCallback(async (settings: Partial<SiteSettings>) => {
    if (!site) return null;
    const d = await run("save", () => siteApi<{ site: Site }>({ action: "save", slug: site.slug, settings }));
    if (d) { setSite(d.site); setMsg("Saved."); }
    return d?.site ?? null;
  }, [run, site]);

  const offline = useCallback(async () => {
    if (!site) return;
    const ok = await run("offline", () => siteApi({ action: "unpublish", slug: site.slug }));
    if (ok) { setSite(null); setStats(null); setMsg("The website is offline."); }
  }, [run, site]);

  const loadStats = useCallback(async () => {
    if (!site) return;
    setStats(null);
    try { setStats(await siteApi<Stats>({ action: "analytics", slug: site.slug, days: 14 })); } catch (e) { setErr(e instanceof Error ? e.message : "Analytics failed."); }
  }, [site]);

  const addDomain = useCallback(async (host: string) => {
    if (!site) return;
    const d = await run("domain", () => siteApi<{ site: Site; dns: DnsRecord; automatic: boolean; error: string }>({ action: "domain-add", slug: site.slug, domain: host }));
    if (d) { setSite(d.site); setDns(d.dns); setPointed(null); setMsg(d.automatic ? "Domain added. Point your DNS as shown below." : d.error ? `Saved. Add the domain in your hosting project too (${d.error}).` : "Domain saved. Point your DNS as shown below."); }
  }, [run, site]);
  const checkDomain = useCallback(async () => {
    if (!site) return;
    const d = await run("check", () => siteApi<{ pointed: boolean; dns: DnsRecord }>({ action: "domain-check", slug: site.slug }));
    if (d) { setPointed(d.pointed); setDns(d.dns); setMsg(d.pointed ? "Your domain points to this website." : "DNS does not point here yet. It can take a few minutes up to a few hours."); }
  }, [run, site]);
  const removeDomain = useCallback(async () => {
    if (!site) return;
    const d = await run("domain", () => siteApi<{ site: Site }>({ action: "domain-remove", slug: site.slug }));
    if (d) { setSite(d.site); setDns(null); setPointed(null); setMsg("Custom domain removed."); }
  }, [run, site]);

  return { site, domain, pro, loading, busy, err, msg, dns, pointed, stats, setErr, setMsg, load, publish, save, offline, loadStats, addDomain, checkDomain, removeDomain };
}
export type SiteApi = ReturnType<typeof useSite>;
