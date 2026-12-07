"use client";
// window.storage of a PUBLISHED website. Visitors are not signed in, so the data goes to
//  - the owner's own Supabase project when they connected one in Website settings (table venus_kv, the browser calls Supabase directly
//    with the public anon key; row level security protects it), otherwise
//  - AgenticVenus (/api/site-data), shared by the visitors of that one site.
export type SiteBackend = { slug: string; supabaseUrl?: string; supabaseKey?: string };

async function sb(b: Required<Pick<SiteBackend, "supabaseUrl" | "supabaseKey" | "slug">>, path: string, init: RequestInit = {}) {
  const res = await fetch(`${b.supabaseUrl}/rest/v1/venus_kv${path}`, { ...init, headers: { apikey: b.supabaseKey, Authorization: `Bearer ${b.supabaseKey}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) } });
  if (!res.ok) { const t = await res.text().catch(() => ""); throw new Error(res.status === 404 ? "The table venus_kv is missing in your Supabase. Run the SQL from Website settings." : `Supabase said ${res.status}: ${t.slice(0, 120)}`); }
  return res;
}

export async function siteStorageCall(b: SiteBackend, op: string, args: unknown[]): Promise<unknown> {
  const a = args.map((x) => (typeof x === "string" ? x : String(x ?? "")));
  if (b.supabaseUrl && b.supabaseKey) {
    const c = { slug: b.slug, supabaseUrl: b.supabaseUrl, supabaseKey: b.supabaseKey };
    const site = `site=eq.${encodeURIComponent(b.slug)}`;
    if (op === "get") { const r = await (await sb(c, `?${site}&key=eq.${encodeURIComponent(a[0])}&select=value&limit=1`)).json(); if (!r.length) throw new Error("not found"); return { key: a[0], value: r[0].value, shared: true }; }
    if (op === "set") { if (a[1].length > 200_000) throw new Error("value too large (200 KB max)"); await sb(c, "?on_conflict=site,key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ site: b.slug, key: a[0], value: a[1], updated_at: new Date().toISOString() }) }); return { key: a[0], value: a[1], shared: true }; }
    if (op === "delete") { await sb(c, `?${site}&key=eq.${encodeURIComponent(a[0])}`, { method: "DELETE" }); return { key: a[0], deleted: true, shared: true }; }
    if (op === "list") { const r = await (await sb(c, `?${site}&key=like.${encodeURIComponent((a[0] ?? "").replace(/[*%]/g, "") + "*")}&select=key&limit=1000`)).json(); return { keys: r.map((x: { key: string }) => x.key), prefix: a[0] ?? "", shared: true }; }
    throw new Error("unknown storage operation");
  }
  const res = await fetch("/api/site-data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: b.slug, op, args: a }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "storage failed");
  return d.value;
}

/** The SQL the owner runs once in their Supabase project (SQL editor). */
export const SUPABASE_SQL = `create table if not exists public.venus_kv (
  site text not null,
  key text not null,
  value text not null,
  updated_at timestamptz default now(),
  primary key (site, key)
);
alter table public.venus_kv enable row level security;
create policy "venus_kv public read"  on public.venus_kv for select using (true);
create policy "venus_kv public write" on public.venus_kv for insert with check (true);
create policy "venus_kv public update" on public.venus_kv for update using (true);
create policy "venus_kv public delete" on public.venus_kv for delete using (true);`;
