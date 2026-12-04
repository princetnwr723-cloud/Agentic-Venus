// Server-only. Hosted sites: the files of a published site, its visit counters, its form submissions and its backend choice.
// The browser never touches these collections (firestore.rules deny everything that is not listed, and hostedSites is not listed).
//   hostedSites/{slug}                       the site: owner, manifest of files, version, backend, counters (slug = the sub-domain, globally unique)
//   hostedSites/{slug}/files/{hash(path)}    one file (text as utf8, everything else as base64; at most ~650 KB each)
//   hostedSites/{slug}/stats/{day}_{shard}   visit counters per UTC day, spread over a few shard documents so one popular site never hits one hot document
//   hostedSites/{slug}/rows/{id}             form submissions (the managed backend)
// The service key of an owner's own Supabase is encrypted in the vault (lib/vault.ts); the anon / publishable key is public by design and is stored in the site.
import { createHash, randomBytes } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { billingSummary } from "@/lib/billing-server";
import { isOwner } from "@/lib/owner";
import { vaultDelete, vaultGet, vaultPut } from "@/lib/vault";
import { safeFetch } from "@/lib/tools/net";
import { exec } from "@/lib/e2b-server";
import { q, wsRoot } from "@/lib/code-server";
import { codeSandboxFor } from "@/lib/repo-server";
import {
  SITE_LIMITS, dayKey, findSecrets, isTextFile, mapKey, publishable, safeTable, siteUrl, slugProblem, summarize,
  supabaseKeyKind, supabaseOrigin, type DayDoc,
} from "@/lib/site-core";
import { SITE_TIERS, insightsForTier, statsForTier, tierOf, type InsightsView, type SiteTier, type StatsView } from "@/lib/site-plan";
import { publicInsights } from "@/lib/vapp-insights";
import { getApp, listRecords, loadPublic } from "@/lib/vapp-server";

export type Backend = { mode: "managed" | "supabase"; supabase?: { url: string; anonKey: string; hasService: boolean } };
export type SiteDoc = {
  slug: string; uid: string; chatId: string; title: string; version: number;
  files: Record<string, { size: number; type: string }>; total: number;
  createdAt: number; updatedAt: number; rows: number; backend: Backend; suspended?: boolean;
};
export type StoredFile = { buf: Buffer; type: string };

const db = () => getAdminDb();
const siteRef = (slug: string) => db().collection("hostedSites").doc(slug);
const hashOf = (path: string) => createHash("sha256").update(path).digest("hex").slice(0, 32);
const SHARDS = 5;

/** The domain the sites live under. Empty = the feature is off. */
export const sitesDomain = () => String(process.env.SITES_DOMAIN || "").trim().toLowerCase();
export const statsTz = () => { const n = Number(process.env.SITES_STATS_TZ_MIN); return Number.isFinite(n) && Math.abs(n) <= 840 ? n : 0; };
export const urlFor = (slug: string) => siteUrl(slug, sitesDomain());
export const appBase = () => String(process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");

// ---------------- the plan decides how much of it the owner gets ----------------
const tierCache = new Map<string, { at: number; tier: SiteTier }>();
/** The owner of the deployment gets everything; everybody else gets what their plan says (lib/site-plan.ts). There is no free plan: the free trial and a failed lookup get the small tier, never more. */
export async function tierFor(uid: string): Promise<SiteTier> {
  const hit = tierCache.get(uid);
  if (hit && Date.now() - hit.at < 60_000) return hit.tier;
  let tier = SITE_TIERS.free;
  try {
    if (await isOwner(uid)) tier = SITE_TIERS.owner;
    else { const b = await billingSummary(uid); tier = b.access === "paid" ? tierOf(b.plan) : SITE_TIERS.free; }   // trial / no plan = the small tier; a paid plan = its own
  } catch { /* the small tier */ }
  if (tierCache.size > 500) tierCache.clear();
  tierCache.set(uid, { at: Date.now(), tier });
  return tier;
}

// ---------------- small caches (per warm instance), so a busy page does not read the database on every view ----------------
const siteCache = new Map<string, { at: number; site: SiteDoc | null }>();
const fileCache = new Map<string, { at: number; f: StoredFile }>();
const SITE_TTL = 20_000, FILE_TTL = 60_000, FILE_CACHE_MAX = 100, FILE_CACHE_BYTES = 200_000;
const forget = (slug: string) => { siteCache.delete(slug); for (const k of fileCache.keys()) if (k.startsWith(slug + ":")) fileCache.delete(k); };

// The manifest is stored as a list of {p: path, s: size, t: type}, so file names never have to be valid Firestore field names.
type RawFile = { p?: unknown; s?: unknown; t?: unknown };
const toManifest = (raw: unknown): SiteDoc["files"] => {
  const out: SiteDoc["files"] = {};
  if (Array.isArray(raw)) for (const x of raw as RawFile[]) if (typeof x?.p === "string") out[x.p] = { size: Number(x.s) || 0, type: String(x.t ?? "") };
  return out;
};
const fromManifest = (m: SiteDoc["files"]) => Object.entries(m).map(([p, f]) => ({ p, s: f.size, t: f.type }));

const toSite = (slug: string, d: Record<string, any>): SiteDoc => ({
  slug, uid: String(d.uid ?? ""), chatId: String(d.chatId ?? ""), title: String(d.title ?? slug), version: d.version ?? 1,
  files: toManifest(d.files), total: d.total ?? 0, createdAt: d.createdAt ?? 0, updatedAt: d.updatedAt ?? 0, rows: d.rows ?? 0,
  backend: d.backend?.mode === "supabase" && d.backend.supabase ? d.backend : { mode: "managed" }, ...(d.suspended ? { suspended: true } : {}),
});

export async function getSite(slug: string, fresh = false): Promise<SiteDoc | null> {
  const hit = siteCache.get(slug);
  if (!fresh && hit && Date.now() - hit.at < SITE_TTL) return hit.site;
  const s = await siteRef(slug).get();
  const site = s.exists ? toSite(slug, s.data() as Record<string, any>) : null;
  siteCache.set(slug, { at: Date.now(), site });
  if (siteCache.size > 500) siteCache.delete(siteCache.keys().next().value as string);
  return site;
}
/** The site, only if it belongs to this owner. Same message for "not there" and "not yours". */
export async function getOwnedSite(uid: string, slug: string): Promise<SiteDoc> {
  const s = await getSite(String(slug || "").toLowerCase().slice(0, 40), true);
  if (!s || s.uid !== uid) throw new Error("That site was not found in your account.");
  return s;
}
export async function listSites(uid: string): Promise<SiteDoc[]> {
  const q1 = await db().collection("hostedSites").where("uid", "==", uid).limit(50).get();
  return q1.docs.map((d) => toSite(d.id, d.data() as Record<string, any>)).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readFile(site: SiteDoc, path: string): Promise<StoredFile | null> {
  const meta = site.files[path];
  if (!meta) return null;
  const key = `${site.slug}:${site.version}:${path}`;
  const hit = fileCache.get(key);
  if (hit && Date.now() - hit.at < FILE_TTL) return hit.f;
  const s = await siteRef(site.slug).collection("files").doc(hashOf(path)).get();
  if (!s.exists) return null;
  const d = s.data() as { enc?: string; data?: string; type?: string };
  const f: StoredFile = { buf: Buffer.from(String(d.data ?? ""), d.enc === "b" ? "base64" : "utf8"), type: String(d.type || meta.type) };
  if (f.buf.length <= FILE_CACHE_BYTES) {
    fileCache.set(key, { at: Date.now(), f });
    if (fileCache.size > FILE_CACHE_MAX) fileCache.delete(fileCache.keys().next().value as string);
  }
  return f;
}

const appHit = new Map<string, { at: number; ok: boolean }>();
/** Is there a public Venus App page (a store, a booking page) with this name? Then name.<domain> sends the visitor to it. Remembered for 20 s. */
export async function appPageExists(slug: string): Promise<boolean> {
  const hit = appHit.get(slug);
  if (hit && Date.now() - hit.at < SITE_TTL) return hit.ok;
  let ok = false;
  try { ok = !!(await loadPublic(slug)); } catch { /* not there */ }
  if (appHit.size > 500) appHit.clear();
  appHit.set(slug, { at: Date.now(), ok });
  return ok;
}

// ---------------- publishing ----------------
export type PubFile = { path: string; buf: Buffer };

/** Checks, stores the files, then switches the site to them. A failed publish leaves the old version online. */
export async function publishFiles(uid: string, chatId: string, slug: string, title: string, input: PubFile[], maxSites = SITE_LIMITS.sitesPerUser): Promise<{ url: string; files: number; bytes: number; version: number; created: boolean }> {
  const bad = slugProblem(slug);
  if (bad) throw new Error(bad);
  const files = input.filter((f) => publishable(f.path));
  if (!files.some((f) => f.path === "index.html")) throw new Error("There is no index.html at the top of the folder. A site needs an index.html as its front page.");
  if (files.length > SITE_LIMITS.files) throw new Error(`Too many files (${files.length}). The limit is ${SITE_LIMITS.files}.`);
  let total = 0;
  for (const f of files) {
    if (f.buf.length > SITE_LIMITS.fileBytes) throw new Error(`"${f.path}" is ${Math.round(f.buf.length / 1000)} KB. One file may be at most ${Math.round(SITE_LIMITS.fileBytes / 1000)} KB: compress the image or video, or host the big file elsewhere.`);
    total += f.buf.length;
  }
  if (total > SITE_LIMITS.totalBytes) throw new Error(`The site is ${(total / 1e6).toFixed(1)} MB. The limit is ${SITE_LIMITS.totalBytes / 1e6} MB.`);
  const secrets = files.flatMap((f) => (isTextFile(f.path) ? findSecrets(f.path, f.buf.toString("utf8")) : []));
  if (secrets.length) throw new Error(`Not published: ${secrets.slice(0, 3).join("; ")}. A secret key must never be in a public page. Remove it (use the anon / publishable key in the page, and keep the secret one in the Sites panel).`);

  const existing = await getSite(slug, true);
  if (existing && existing.uid !== uid) throw new Error(`The name "${slug}" is already taken. Please choose another one.`);
  if (existing?.suspended) throw new Error("This site was suspended. Please contact support.");
  if (!existing && (await listSites(uid)).length >= maxSites) throw new Error(`Your plan allows ${maxSites} live site${maxSites === 1 ? "" : "s"} and you have ${maxSites}. Unpublish one (Apps button → Websites), or upgrade your plan for more.`);

  const ref = siteRef(slug), manifest: SiteDoc["files"] = {};
  // 1) claim the name BEFORE writing a single file, so two people racing for the same new name can never overwrite each other's files
  const now = Date.now();
  const claimed = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (s.exists) {
      if ((s.data() as Partial<SiteDoc>).uid !== uid) throw new Error(`The name "${slug}" is already taken. Please choose another one.`);
      return false;
    }
    tx.set(ref, { uid, chatId, title: String(title || slug).slice(0, 80), version: 0, files: [], total: 0, createdAt: now, updatedAt: now, rows: 0, backend: { mode: "managed" } });
    return true;
  });
  const names = new Set<string>();
  let version = 0;
  try {
    // 2) the files
    for (let i = 0; i < files.length; i += 8) {
      await Promise.all(files.slice(i, i + 8).map(async (f) => {
        const type = isTextFile(f.path) ? "t" : "b";
        const asText = type === "t" && Buffer.from(f.buf.toString("utf8"), "utf8").equals(f.buf);
        const id = hashOf(f.path);
        await ref.collection("files").doc(id).set({ path: f.path, enc: asText ? "u" : "b", data: asText ? f.buf.toString("utf8") : f.buf.toString("base64"), type, size: f.buf.length });
        manifest[f.path] = { size: f.buf.length, type };
        names.add(id);
      }));
    }
    // 3) switch the site to the new files in one step
    version = await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const d = (s.data() ?? {}) as { uid?: string; version?: number };
      if (!s.exists || d.uid !== uid) throw new Error("This site changed while publishing. Please try again.");
      const next = (d.version ?? 0) + 1;
      tx.update(ref, { chatId, title: String(title || slug).slice(0, 80), version: next, files: fromManifest(manifest), total, updatedAt: Date.now() });
      return next;
    });
  } catch (e) {
    if (claimed) await ref.delete().catch(() => undefined);
    throw e;
  }
  // old files that are no longer part of the site
  const old = await ref.collection("files").select().get();
  const stale = old.docs.filter((d) => !names.has(d.id));
  for (let i = 0; i < stale.length; i += 400) { const b = db().batch(); for (const d of stale.slice(i, i + 400)) b.delete(d.ref); await b.commit(); }
  forget(slug);
  return { url: urlFor(slug), files: files.length, bytes: total, version, created: claimed };
}

/** Takes the site offline and deletes its files, counters and submissions. The name is free again. */
export async function unpublish(uid: string, slug: string): Promise<void> {
  const s = await getOwnedSite(uid, slug);
  const ref = siteRef(s.slug);
  for (const sub of ["files", "stats", "rows"]) {
    for (;;) {
      const part = await ref.collection(sub).limit(400).get();
      if (part.empty) break;
      const b = db().batch(); for (const d of part.docs) b.delete(d.ref); await b.commit();
    }
  }
  await ref.delete();
  await vaultDelete(uid, `site.${s.slug}.service`);
  forget(s.slug);
}

/** The files of the chat's computer that make up the site. A built folder (dist, build, out, public, docs) is found when the top has no index.html. */
export async function collectWorkspace(uid: string, chatId: string, dir?: string, ws?: string): Promise<{ dir: string; files: PubFile[] }> {
  const d = String(dir || "").trim().replace(/^\.?\/+/, "").replace(/\/+$/, "");
  if (d && (!/^[A-Za-z0-9._\/-]+$/.test(d) || d.split("/").some((x) => x === ".." || x.startsWith(".")))) throw new Error("That folder name is not allowed.");
  const { sb } = await codeSandboxFor(uid, chatId);
  const script = `cd ${q(wsRoot(ws || chatId))} 2>/dev/null || { echo NOWS; exit 3; }
D=${q(d)}
PICK=""
if [ -n "$D" ]; then [ -f "$D/index.html" ] && PICK="$D"; else for c in . dist build out public docs; do [ -f "$c/index.html" ] && { PICK="$c"; break; }; done; fi
[ -n "$PICK" ] || { echo NOINDEX; exit 4; }
echo "@@DIR=$PICK"
cd "$PICK"
tot=0
find . -type f ! -path '*/.*' ! -path '*/node_modules/*' | head -400 | while IFS= read -r f; do
  f="\${f#./}"
  s=$(stat -c %s "$f" 2>/dev/null) || continue
  [ "$s" -le ${SITE_LIMITS.fileBytes} ] || { printf '@@BIG %s\\n' "$f"; continue; }
  tot=$((tot+s))
  [ "$tot" -le 7000000 ] || { echo "@@TOOBIG"; break; }
  printf '@@%s\\n' "$f"; base64 -w0 "$f"; printf '\\n'
done`;
  const r = await exec(sb, `bash -c ${q(script)}`, 50_000);
  const out = r.stdout;
  if (out.startsWith("NOWS")) throw new Error("This chat has no workspace yet. Build the website first.");
  if (out.startsWith("NOINDEX")) throw new Error(d ? `There is no index.html inside "${d}".` : "No index.html was found (looked in the top folder, dist, build, out, public and docs). For a Vite or React project run the build first (npm run build) so the finished files exist, then publish again. Next.js apps with a server can not be hosted here: use the Vercel deploy for those.");
  const files: PubFile[] = [];
  let picked = "", cur = "";
  const big: string[] = [];
  let tooBig = false;
  for (const line of out.split("\n")) {
    if (line.startsWith("@@DIR=")) picked = line.slice(6);
    else if (line === "@@TOOBIG") tooBig = true;
    else if (line.startsWith("@@BIG ")) big.push(line.slice(6));
    else if (line.startsWith("@@")) cur = line.slice(2);
    else if (cur && line.trim()) { files.push({ path: cur, buf: Buffer.from(line.trim(), "base64") }); cur = ""; }
  }
  if (big.length) throw new Error(`These files are over ${Math.round(SITE_LIMITS.fileBytes / 1000)} KB: ${big.slice(0, 3).join(", ")}. Compress them first (or host the big file elsewhere).`);
  if (tooBig) throw new Error(`The site is bigger than ${SITE_LIMITS.totalBytes / 1e6} MB. Make the images and videos smaller.`);
  return { dir: picked || ".", files };
}

// ---------------- visits ----------------
// "site" = a published website (hostedSites/{name}); "app" = the public page of a Venus App (vappPublic/{slug}). Same counters, same rules.
export type Kind = "site" | "app";
const statsCol = (kind: Kind, slug: string) => (kind === "site" ? siteRef(slug) : db().collection("vappPublic").doc(slug)).collection("stats");
export type Visit = { path: string; ref: string; country: string; device: "mobile" | "desktop"; unique: boolean };
/** Counts one page view. Never throws: a counter that fails must not break the visitor's page. */
export async function recordVisit(kind: Kind, slug: string, v: Visit): Promise<void> {
  try {
    const day = dayKey(Date.now(), statsTz()), shard = randomBytes(1)[0] % SHARDS, inc = FieldValue.increment(1);
    const body: Record<string, unknown> = { day, views: inc, p: { [mapKey(v.path)]: inc }, d: { [v.device]: inc } };
    if (v.unique) body.uniques = inc;
    if (v.ref) body.r = { [mapKey(v.ref)]: inc };
    if (/^[A-Z]{2}$/.test(v.country)) body.g = { [v.country]: inc };
    await statsCol(kind, slug).doc(`${day}_${shard}`).set(body, { merge: true });
  } catch { /* the visitor still gets the page */ }
}
/** The visits of one site / app page, cut to the owner's plan (history window and which breakdowns they get). */
export async function getStatsView(kind: Kind, slug: string, tier: SiteTier, days = 30): Promise<StatsView> {
  const now = Date.now(), tz = statsTz(), span = tier.historyDays;
  const since = dayKey(now - (span - 1) * 86_400_000, tz);
  const snap = await statsCol(kind, slug).where("day", ">=", since).limit(SHARDS * 100).get();
  return statsForTier(summarize(snap.docs.map((d) => d.data() as DayDoc), now, tz, span), tier, Math.max(1, Math.min(90, Math.round(days))));
}

/** What the public page of an app brought in (orders, bookings, enquiries, money) + its visits, cut to the plan. null = the app has no public page. */
export async function getAppInsights(uid: string, appId: string, tier: SiteTier, days = 30): Promise<{ insights: InsightsView | null; visits: StatsView | null; slug: string | null }> {
  const app = await getApp(uid, appId);
  if (!app) throw new Error("This app was not found in your account.");
  const slug = app.slug ?? null;
  const raw = publicInsights(await listRecords(uid, appId, 1500), app.spec, Date.now(), Math.min(90, tier.historyDays));
  return {
    insights: raw ? insightsForTier(raw, tier, Math.max(1, Math.min(90, Math.round(days)))) : null,
    visits: slug && app.spec.public?.enabled ? await getStatsView("app", slug, tier, days) : null, slug,
  };
}

// ---------------- the managed backend: form submissions ----------------
export type Row = { id: string; c: string; d: Record<string, string>; ts: number };
/** One submission from a visitor's form. Per-site caps (total and per day) so a leaked page can not fill the database. */
export async function addRow(slug: string, collection: string, d: Record<string, string>): Promise<void> {
  const ref = siteRef(slug), day = new Date().toISOString().slice(0, 10), id = randomBytes(8).toString("hex");
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new Error("This site is not available.");
    const x = s.data() as { rows?: number; pub?: { day: string; n: number }; suspended?: boolean };
    if (x.suspended) throw new Error("This site is not available.");
    const n = x.pub?.day === day ? x.pub.n : 0;
    if (n >= SITE_LIMITS.rowsPerDay || (x.rows ?? 0) >= SITE_LIMITS.rowsPerSite) throw new Error("This form is getting too many messages right now. Please try again later.");
    tx.update(ref, { rows: FieldValue.increment(1), pub: { day, n: n + 1 } });
    tx.set(ref.collection("rows").doc(id), { c: collection, d, ts: Date.now() });
  });
  siteCache.delete(slug);
}
export async function listRows(slug: string, collection?: string, limit = 100): Promise<{ rows: Row[]; collections: Record<string, number> }> {
  const snap = await siteRef(slug).collection("rows").orderBy("ts", "desc").limit(500).get();
  const all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Row, "id">) }));
  const collections: Record<string, number> = {};
  for (const r of all) collections[r.c] = (collections[r.c] ?? 0) + 1;
  return { rows: all.filter((r) => !collection || r.c === collection).slice(0, Math.min(limit, 200)), collections };
}
export async function deleteRow(slug: string, id: string): Promise<boolean> {
  const ref = siteRef(slug), row = ref.collection("rows").doc(String(id).slice(0, 40));
  const s = await row.get(); if (!s.exists) return false;
  const b = db().batch(); b.delete(row); b.update(ref, { rows: FieldValue.increment(-1) }); await b.commit();
  siteCache.delete(slug);
  return true;
}

// ---------------- the owner's own Supabase ----------------
const sbHeaders = (key: string): Record<string, string> => (key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` });

/** Saves the owner's Supabase. The anon key goes into the site (public by design); the service key (optional, only for the preview) is encrypted. */
export async function connectSupabase(uid: string, slug: string, input: { url: unknown; anonKey: unknown; serviceKey?: unknown }): Promise<Backend> {
  const site = await getOwnedSite(uid, slug);
  const url = supabaseOrigin(input.url);
  if (!url) throw new Error("The project URL must start with https:// (like https://abcd1234.supabase.co).");
  const anonKey = String(input.anonKey ?? "").trim(), serviceKey = String(input.serviceKey ?? "").trim();
  const ak = supabaseKeyKind(anonKey);
  if (ak === "service") throw new Error("That is the SECRET key. Here, paste the anon (publishable) key. The secret key has its own field below and is never put into your site.");
  if (ak !== "anon") throw new Error("That does not look like an anon / publishable key (Supabase → Project Settings → API).");
  if (serviceKey && supabaseKeyKind(serviceKey) !== "service") throw new Error("The secret key field needs the service_role / secret key (or leave it empty: the preview then shows only what your security rules allow).");
  const res = await safeFetch(`${url}/auth/v1/health`, { headers: { apikey: anonKey } }, 12_000).catch(() => null);
  if (!res) throw new Error("Could not reach that Supabase project. Check the URL.");
  if (res.status === 401 || res.status === 403) throw new Error("Supabase did not accept that key. Check the URL and the key belong to the same project.");
  if (serviceKey) await vaultPut(uid, `site.${site.slug}.service`, serviceKey); else await vaultDelete(uid, `site.${site.slug}.service`);
  const backend: Backend = { mode: "supabase", supabase: { url, anonKey, hasService: !!serviceKey } };
  await siteRef(site.slug).update({ backend, updatedAt: Date.now() });
  forget(site.slug);
  return backend;
}
export async function switchToManaged(uid: string, slug: string): Promise<void> {
  const site = await getOwnedSite(uid, slug);
  await siteRef(site.slug).update({ backend: { mode: "managed" }, updatedAt: Date.now() });
  await vaultDelete(uid, `site.${site.slug}.service`);
  forget(site.slug);
}

async function sbCall(uid: string, site: SiteDoc, path: string, accept = "application/json", extra: Record<string, string> = {}) {
  const sb = site.backend.supabase;
  if (site.backend.mode !== "supabase" || !sb) throw new Error("This site does not use your own Supabase.");
  const key = sb.hasService ? (await vaultGet(uid, `site.${site.slug}.service`)) || sb.anonKey : sb.anonKey;
  return safeFetch(`${sb.url}${path}`, { headers: { ...sbHeaders(key), Accept: accept, ...extra } }, 15_000);
}
/** Read-only list of the tables the owner's project exposes. Newer Supabase projects only show it to the secret key. */
export async function supabaseTables(uid: string, slug: string): Promise<{ tables: string[]; note?: string }> {
  const site = await getOwnedSite(uid, slug);
  const r = await sbCall(uid, site, "/rest/v1/", "application/openapi+json");
  if (!r.ok) return { tables: [], note: site.backend.supabase?.hasService ? "Supabase did not list the tables. Type a table name to look at it." : "Your project only lists tables to the secret key. Add it in the Backend tab, or type a table name to look at it." };
  const j = (await r.json().catch(() => ({}))) as { definitions?: Record<string, unknown>; paths?: Record<string, unknown> };
  const names = Object.keys(j.definitions ?? {}).length ? Object.keys(j.definitions ?? {}) : Object.keys(j.paths ?? {}).map((p) => p.replace(/^\//, "")).filter((p) => p && !p.startsWith("rpc/"));
  return { tables: names.filter((n) => safeTable(n)).sort().slice(0, 100) };
}
export async function supabaseRows(uid: string, slug: string, table: unknown, limit = 50): Promise<{ table: string; count: number | null; columns: string[]; rows: Array<Record<string, string>> }> {
  const t = safeTable(table);
  if (!t) throw new Error("That table name is not valid.");
  const site = await getOwnedSite(uid, slug);
  const n = Math.max(1, Math.min(100, Math.round(limit)));
  const r = await sbCall(uid, site, `/rest/v1/${t}?select=*&limit=${n}`, "application/json", { Prefer: "count=exact" });
  const body = await r.text();
  if (!r.ok) {
    let m = ""; try { m = String((JSON.parse(body) as { message?: unknown }).message ?? ""); } catch { /* not json */ }
    throw new Error(r.status === 404 ? `There is no table "${t}" (or your security rules hide it).` : `Supabase said: ${(m || `HTTP ${r.status}`).slice(0, 160)}`);
  }
  let data: unknown = []; try { data = JSON.parse(body); } catch { /* empty */ }
  const list = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  const total = Number(/\/(\d+)$/.exec(r.headers.get("content-range") || "")?.[1]);
  const columns = [...new Set(list.flatMap((x) => Object.keys(x ?? {})))].slice(0, 20);
  const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).slice(0, 200);
  return { table: t, count: Number.isFinite(total) ? total : null, columns, rows: list.map((x) => Object.fromEntries(columns.map((c) => [c, cell(x?.[c])]))) };
}

/** What the agent and the panel say about a site's data side, in one place. */
export const backendText = (s: SiteDoc) => s.backend.mode === "supabase" && s.backend.supabase
  ? `Own Supabase (${s.backend.supabase.url}); ${s.backend.supabase.hasService ? "the secret key is saved encrypted, so the preview shows everything" : "anon key only, so the preview shows what the security rules allow"}. The page gets window.AV.supabase = {url, anonKey}.`
  : `Our managed backend: forms post to /_av/submit/<name> (JSON or a normal HTML form) and arrive in the Sites panel; ${s.rows} message(s) so far.`;
