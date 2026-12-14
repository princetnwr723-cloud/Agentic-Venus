// Server-only. "Publish" puts an artifact online at  https://<name>.<SITES_DOMAIN>  (default agenticvnus.xyz).
// Collections (written only by this server; firestore.rules denies every client):
//   sites/{slug}                 the page + its settings (title, description, icon, optional own Supabase)
//   siteStats/{slug}             visit counters (total, per day, referrers, devices, countries)
//   siteStats/{slug}/visitors/*  one doc per visitor id, so "unique visitors" can be counted
//   siteData/{slug__hash}        shared key-value data of the site (used unless the owner connected their own Supabase)
import { createHash, randomBytes } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { promises as dns } from "dns";
import { getAdminDb } from "@/lib/firebase-admin";
import { accessFor } from "@/lib/billing-server";
import { dnsRecordFor } from "@/lib/site-domain";
import { makeArtifact, ARTIFACT_KINDS, type Artifact, type ArtifactKind } from "@/lib/artifacts";

const db = () => getAdminDb();
const sites = () => db().collection("sites");
const stats = () => db().collection("siteStats");
const data = () => db().collection("siteData");
const domains = () => db().collection("siteDomains"); // siteDomains/{host} -> { uid, slug }: the custom domains (Pro)

export const SITES_DOMAIN = (process.env.SITES_DOMAIN || process.env.NEXT_PUBLIC_SITES_DOMAIN || "agenticvnus.xyz").replace(/^\.+|\.+$/g, "").toLowerCase();
export const MAX_SITE_CHARS = 380_000;
const MAX_SITES_PER_USER = 100;
const RESERVED = new Set(["www", "app", "api", "admin", "mail", "ftp", "static", "assets", "cdn", "dashboard", "login", "account", "support", "help", "blog", "docs", "status"]);

export type SiteSettings = { title: string; description: string; emoji: string; supabaseUrl: string; supabaseKey: string; trackVisits: boolean; customDomain: string };
export const DEFAULT_SETTINGS: SiteSettings = { title: "", description: "", emoji: "🌐", supabaseUrl: "", supabaseKey: "", trackVisits: true, customDomain: "" };

export const siteUrl = (slug: string) => `https://${slug}.${SITES_DOMAIN}`;
export const cleanSlug = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const short = () => randomBytes(3).toString("hex");

/** The same cleaning the chat uses, so a forged body cannot store anything odd. */
export function cleanSiteInput(raw: unknown): Artifact | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind = String(r.kind ?? "");
  if (!ARTIFACT_KINDS.includes(kind as ArtifactKind)) return null;
  const content = String(r.content ?? "");
  if (!content.trim()) return null;
  return makeArtifact({ type: kind, id: String(r.id ?? ""), title: String(r.title ?? "") }, content);
}

function cleanSettings(raw: unknown, base: SiteSettings): SiteSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = { ...base, customDomain: base.customDomain || "" }; // the custom domain only changes through addCustomDomain / removeCustomDomain
  if (typeof r.title === "string") s.title = r.title.trim().slice(0, 80);
  if (typeof r.description === "string") s.description = r.description.trim().slice(0, 200);
  if (typeof r.emoji === "string") s.emoji = Array.from(r.emoji.trim()).slice(0, 2).join("") || "🌐";
  if (typeof r.trackVisits === "boolean") s.trackVisits = r.trackVisits;
  if (typeof r.supabaseUrl === "string") {
    const u = r.supabaseUrl.trim().replace(/\/+$/, "");
    if (u && !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(u)) throw fail("The Supabase URL must look like https://xxxx.supabase.co");
    s.supabaseUrl = u;
  }
  if (typeof r.supabaseKey === "string") {
    const k = r.supabaseKey.trim();
    if (k && !/^[A-Za-z0-9._-]{20,600}$/.test(k)) throw fail("The Supabase key looks wrong. Use the anon / publishable key (never the service_role key).");
    if (/service_role/i.test(k)) throw fail("Never paste the service_role key. Use the anon / publishable key.");
    try { const p = JSON.parse(Buffer.from(k.split(".")[1] || "", "base64url").toString("utf8")); if (p?.role === "service_role") throw fail("That is a service_role key. Use the anon / publishable key instead."); } catch (e) { if ((e as { status?: number }).status) throw e; }
    s.supabaseKey = k;
  }
  if (!s.supabaseUrl || !s.supabaseKey) { if (!s.supabaseUrl && !s.supabaseKey) { s.supabaseUrl = ""; s.supabaseKey = ""; } }
  return s;
}

const publicOf = (id: string, x: Record<string, any>) => ({ slug: id, url: siteUrl(id), title: String(x.title ?? ""), kind: String(x.kind ?? ""), updatedAt: Number(x.updatedAt) || 0, views: Number(x.views) || 0, settings: { ...DEFAULT_SETTINGS, ...(x.settings ?? {}) } as SiteSettings });

export async function publishSite(uid: string, chatId: string, a: Artifact, wanted?: string): Promise<ReturnType<typeof publicOf>> {
  if (a.content.length > MAX_SITE_CHARS) throw fail(`This is too big to publish (${Math.round(a.content.length / 1000)} KB, the limit is ${Math.round(MAX_SITE_CHARS / 1000)} KB).`, 413);
  const same = await sites().where("uid", "==", uid).where("chatId", "==", chatId || "none").where("artId", "==", a.id).limit(1).get();
  const now = Date.now();
  const want = cleanSlug(wanted);
  if (!same.empty && (!want || want === same.docs[0].id)) {
    const d = same.docs[0];
    await d.ref.update({ kind: a.kind, title: a.title, content: a.content, updatedAt: now });
    return publicOf(d.id, { ...d.data(), kind: a.kind, title: a.title, updatedAt: now });
  }
  if ((await sites().where("uid", "==", uid).count().get()).data().count >= MAX_SITES_PER_USER && same.empty) throw fail(`You already have ${MAX_SITES_PER_USER} websites. Take one offline first.`);
  let slug = want || cleanSlug(a.title) || "site";
  if (slug.length < 3) slug = `${slug}-site`;
  if (RESERVED.has(slug)) slug = `${slug}-${short()}`;
  const taken = await sites().doc(slug).get();
  if (taken.exists && taken.data()?.uid !== uid) {
    if (want) throw fail(`"${slug}" is already taken. Choose another name.`, 409);
    slug = `${slug}-${short()}`.slice(0, 40);
  }
  const oldSettings = same.empty ? null : (same.docs[0].data().settings as Partial<SiteSettings> | undefined) ?? null;
  if (!same.empty) await same.docs[0].ref.delete(); // the owner renamed the site: the old address goes offline
  const prev = (await sites().doc(slug).get()).data();
  const doc = { uid, chatId: chatId || "none", artId: a.id, kind: a.kind, title: a.title, content: a.content, createdAt: Number(prev?.createdAt) || now, updatedAt: now, views: Number(prev?.views) || 0, settings: prev?.settings ?? (oldSettings ? { ...DEFAULT_SETTINGS, ...oldSettings } : { ...DEFAULT_SETTINGS, title: a.title }) };
  await sites().doc(slug).set(doc);
  const movedHost = String((doc.settings as Partial<SiteSettings>).customDomain || "");
  if (oldSettings && movedHost) await domains().doc(movedHost).set({ uid, slug, at: now }, { merge: true }); // the custom domain follows the renamed site
  return publicOf(slug, doc);
}

async function owned(uid: string, slug: string) {
  const s = await sites().doc(cleanSlug(slug)).get();
  if (!s.exists || s.data()?.uid !== uid) throw fail("This website was not found.", 404);
  return s;
}

export async function listSites(uid: string) {
  const snap = await sites().where("uid", "==", uid).limit(MAX_SITES_PER_USER).get();
  return snap.docs.map((d) => publicOf(d.id, d.data())).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function siteForArtifact(uid: string, chatId: string, artId: string) {
  const s = await sites().where("uid", "==", uid).where("chatId", "==", chatId || "none").where("artId", "==", artId).limit(1).get();
  return s.empty ? null : publicOf(s.docs[0].id, s.docs[0].data());
}
export async function getSettings(uid: string, slug: string) { const s = await owned(uid, slug); return publicOf(s.id, s.data()!); }
export async function saveSettings(uid: string, slug: string, raw: unknown) {
  const s = await owned(uid, slug);
  const next = cleanSettings(raw, { ...DEFAULT_SETTINGS, ...(s.data()!.settings ?? {}) });
  await s.ref.update({ settings: next });
  return publicOf(s.id, { ...s.data(), settings: next });
}
export async function removeSite(uid: string, slug: string): Promise<boolean> {
  const s = await sites().doc(cleanSlug(slug)).get();
  if (!s.exists || s.data()?.uid !== uid) return false;
  const host = String((s.data()?.settings as Partial<SiteSettings> | undefined)?.customDomain || "");
  if (host) { await domains().doc(host).delete().catch(() => undefined); void vercelRemoveDomain(host); }
  await s.ref.delete();
  return true;
}

/** What a visitor may see: the page and its public settings, never the owner. The Supabase anon key is meant to be public (row-level security protects the data). */
export async function getPublicSite(slug: string) {
  const id = cleanSlug(slug);
  if (id.length < 3) return null;
  const s = await sites().doc(id).get();
  if (!s.exists) return null;
  const x = s.data()!;
  const a = cleanSiteInput({ kind: x.kind, id: x.artId, title: x.title, content: x.content });
  if (!a) return null;
  const st = { ...DEFAULT_SETTINGS, ...(x.settings ?? {}) } as SiteSettings;
  return { slug: id, kind: a.kind, title: st.title || a.title, content: a.content, updatedAt: Number(x.updatedAt) || 0, settings: { title: st.title || a.title, description: st.description, emoji: st.emoji, trackVisits: st.trackVisits, supabaseUrl: st.supabaseUrl, supabaseKey: st.supabaseKey } };
}

/** A visitor who opens a custom domain: find the website it points to. */
export async function getPublicSiteByHost(rawHost: string) {
  const host = cleanHost(rawHost);
  if (!host) return null;
  const d = await domains().doc(host).get();
  if (!d.exists) return null;
  return getPublicSite(String(d.data()?.slug || ""));
}

/* ---------------- custom domains (Pro plan) ---------------- */

export const DOMAIN_CNAME = (process.env.CUSTOM_DOMAIN_CNAME || "cname.vercel-dns.com").toLowerCase();
export const DOMAIN_A = process.env.CUSTOM_DOMAIN_A || "76.76.21.21";

/** www.mybrand.com from https://WWW.MyBrand.com/path:443, or "" when it cannot be a public domain. */
export function cleanHost(raw: unknown): string {
  const h = String(raw ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[\/?#].*$/, "").replace(/:\d+$/, "").replace(/\.+$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(h)) return "";
  if (h === SITES_DOMAIN || h.endsWith("." + SITES_DOMAIN) || h.endsWith(".vercel.app") || h.endsWith(".local")) return "";
  return h;
}
export const isProUser = async (uid: string): Promise<boolean> => (await accessFor(uid)) === "paid";

export const dnsFor = (host: string) => dnsRecordFor(host, DOMAIN_CNAME, DOMAIN_A);

const vercelOn = () => Boolean(process.env.VERCEL_API_TOKEN && process.env.VERCEL_PROJECT_ID);
const vercelUrl = (path: string) => `https://api.vercel.com${path}${path.includes("?") ? "&" : "?"}${process.env.VERCEL_TEAM_ID ? `teamId=${encodeURIComponent(process.env.VERCEL_TEAM_ID)}` : ""}`;
async function vercelAddDomain(host: string): Promise<{ automatic: boolean; error?: string }> {
  if (!vercelOn()) return { automatic: false };
  try {
    const r = await fetch(vercelUrl(`/v10/projects/${encodeURIComponent(process.env.VERCEL_PROJECT_ID!)}/domains`), { method: "POST", headers: { Authorization: `Bearer ${process.env.VERCEL_API_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ name: host }) });
    if (r.ok || r.status === 409) return { automatic: true };
    const d = await r.json().catch(() => ({}));
    return { automatic: false, error: String(d?.error?.message || `Vercel said ${r.status}`).slice(0, 160) };
  } catch (e) { return { automatic: false, error: e instanceof Error ? e.message.slice(0, 160) : "Vercel could not be reached." }; }
}
async function vercelRemoveDomain(host: string): Promise<void> {
  if (!vercelOn()) return;
  try { await fetch(vercelUrl(`/v9/projects/${encodeURIComponent(process.env.VERCEL_PROJECT_ID!)}/domains/${encodeURIComponent(host)}`), { method: "DELETE", headers: { Authorization: `Bearer ${process.env.VERCEL_API_TOKEN}` } }); } catch { /* best effort */ }
}

export async function addCustomDomain(uid: string, slug: string, rawHost: string) {
  const s = await owned(uid, slug);
  if (!(await isProUser(uid))) throw fail("Custom domains need the Pro plan. Upgrade to connect your own domain.", 402);
  const host = cleanHost(rawHost);
  if (!host) throw fail("Type a domain you own, like www.mybrand.com (not an agenticvnus.xyz address).");
  const taken = await domains().doc(host).get();
  if (taken.exists && taken.data()?.uid !== uid) throw fail("This domain is already connected to another website.", 409);
  const prev = String((s.data()!.settings as Partial<SiteSettings> | undefined)?.customDomain || "");
  if (prev && prev !== host) { await domains().doc(prev).delete().catch(() => undefined); void vercelRemoveDomain(prev); }
  await domains().doc(host).set({ uid, slug: s.id, at: Date.now() });
  await s.ref.update({ "settings.customDomain": host });
  const auto = await vercelAddDomain(host);
  return { site: publicOf(s.id, (await s.ref.get()).data()!), dns: dnsFor(host), automatic: auto.automatic, error: auto.error ?? "" };
}

/** Is the domain pointing at us yet? (DNS can take a few minutes to hours to spread.) */
export async function checkCustomDomain(uid: string, slug: string) {
  const s = await owned(uid, slug);
  const host = String((s.data()!.settings as Partial<SiteSettings> | undefined)?.customDomain || "");
  if (!host) throw fail("No custom domain is connected yet.");
  const norm = (x: string) => x.toLowerCase().replace(/\.+$/, "");
  let pointed = false;
  try { pointed = (await dns.resolveCname(host)).some((c) => norm(c) === DOMAIN_CNAME || norm(c).endsWith("vercel-dns.com")); } catch { /* no CNAME */ }
  if (!pointed) { try { pointed = (await dns.resolve4(host)).includes(DOMAIN_A); } catch { /* no A record */ } }
  return { host, pointed, dns: dnsFor(host) };
}

export async function removeCustomDomain(uid: string, slug: string) {
  const s = await owned(uid, slug);
  const host = String((s.data()!.settings as Partial<SiteSettings> | undefined)?.customDomain || "");
  if (host) { await domains().doc(host).delete().catch(() => undefined); void vercelRemoveDomain(host); }
  await s.ref.update({ "settings.customDomain": "" });
  return { site: publicOf(s.id, (await s.ref.get()).data()!) };
}

/* ---------------- analytics ---------------- */

const dayKey = (t = Date.now()) => { const off = (Number(process.env.SITES_STATS_TZ_MIN) || 0) * 60_000; return new Date(t + off).toISOString().slice(0, 10); };
const mapKey = (s: string) => String(s || "other").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 40) || "other";

export async function trackVisit(slug: string, v: { vid: string; ref: string; device: string; country: string; path: string }) {
  const id = cleanSlug(slug);
  const s = await sites().doc(id).get();
  if (!s.exists || (s.data()?.settings as SiteSettings | undefined)?.trackVisits === false) return;
  const day = dayKey();
  const vid = createHash("sha256").update(id + "|" + String(v.vid).slice(0, 60)).digest("hex").slice(0, 24);
  let fresh = false;
  try { await stats().doc(id).collection("visitors").doc(vid).create({ at: Date.now() }); fresh = true; } catch { /* seen before */ }
  const inc = FieldValue.increment(1);
  await stats().doc(id).set({
    views: inc, ...(fresh ? { uniques: inc } : {}),
    days: { [day]: inc }, ...(fresh ? { udays: { [day]: inc } } : {}),
    refs: { [mapKey(v.ref || "direct")]: inc }, devices: { [mapKey(v.device)]: inc }, countries: { [mapKey(v.country || "unknown")]: inc },
    paths: { [mapKey(v.path || "home")]: inc }, last: Date.now(),
  }, { merge: true });
  await s.ref.update({ views: inc });
}

const top = (o: Record<string, number> | undefined, n = 6) => Object.entries(o ?? {}).map(([name, count]) => ({ name, count: Number(count) || 0 })).sort((a, b) => b.count - a.count).slice(0, n);

export async function analyticsFor(uid: string, slug: string, days = 14) {
  const s = await owned(uid, slug);
  const x = (await stats().doc(s.id).get()).data() ?? {};
  const series: Array<{ day: string; views: number; uniques: number }> = [];
  for (let i = days - 1; i >= 0; i--) { const d = dayKey(Date.now() - i * 86_400_000); series.push({ day: d, views: Number(x.days?.[d]) || 0, uniques: Number(x.udays?.[d]) || 0 }); }
  const sum = (n: number) => series.slice(-n).reduce((t, r) => t + r.views, 0);
  const kv = await data().where("slug", "==", s.id).count().get().then((r) => r.data().count).catch(() => 0);
  return { slug: s.id, url: siteUrl(s.id), totals: { views: Number(x.views) || 0, uniques: Number(x.uniques) || 0, today: sum(1), week: sum(7), month: sum(Math.min(days, 30)), last: Number(x.last) || 0, savedItems: kv }, series, referrers: top(x.refs), devices: top(x.devices), countries: top(x.countries), pages: top(x.paths) };
}

/* ---------------- the site's own data (window.storage on a published site) ---------------- */

const kvId = (slug: string, key: string) => `${slug}__${createHash("sha256").update(key).digest("hex").slice(0, 28)}`;
export async function siteData(slug: string, op: string, args: string[]): Promise<unknown> {
  const id = cleanSlug(slug);
  if (!(await sites().doc(id).get()).exists) throw fail("This website does not exist.", 404);
  const key = String(args[0] ?? "").slice(0, 200);
  if (op !== "list" && !key) throw fail("A key is needed.");
  if (op === "get") { const d = await data().doc(kvId(id, key)).get(); if (!d.exists) throw fail("not found", 404); return { key, value: String(d.data()!.value ?? ""), shared: true }; }
  if (op === "set") {
    const value = String(args[1] ?? "");
    if (value.length > 200_000) throw fail("value too large (200 KB max)");
    const ref = data().doc(kvId(id, key));
    if (!(await ref.get()).exists && (await data().where("slug", "==", id).count().get()).data().count >= 2000) throw fail("too many keys (2000 max)");
    await ref.set({ slug: id, key, value, at: Date.now() });
    return { key, value, shared: true };
  }
  if (op === "delete") { const ref = data().doc(kvId(id, key)); const had = (await ref.get()).exists; await ref.delete(); return { key, deleted: had, shared: true }; }
  if (op === "list") {
    const pre = String(args[0] ?? "");
    const snap = await data().where("slug", "==", id).limit(2000).get();
    return { keys: snap.docs.map((d) => String(d.data().key)).filter((k) => k.startsWith(pre)), prefix: pre, shared: true };
  }
  throw fail("unknown storage operation");
}
