// Hosted sites: pure logic (no network, no Firestore, no React, no imports), so it runs in the Edge middleware, in API routes and in node --test.
// A published site is a folder of static files that lives in our database and is served on  <name>.<SITES_DOMAIN>.
// Everything that decides WHICH site a request is for, WHICH file it gets, what is injected into it and what is counted lives here.

export const SITE_LIMITS = {
  files: 200, fileBytes: 650_000, totalBytes: 6_000_000, sitesPerUser: 10,
  rowsPerSite: 5000, rowsPerDay: 500, body: 16_000, fields: 20, fieldChars: 2000, collections: 12,
};

// Names nobody may take: they look like our own pages or like somebody else's brand.
const RESERVED = new Set([
  "www", "app", "api", "admin", "administrator", "mail", "email", "smtp", "imap", "pop", "ftp", "ns", "ns1", "ns2", "mx", "dashboard",
  "login", "signin", "signup", "register", "auth", "oauth", "account", "accounts", "billing", "pay", "payment", "payments", "checkout",
  "static", "assets", "cdn", "media", "files", "docs", "doc", "status", "support", "help", "blog", "about", "terms", "privacy", "security",
  "abuse", "root", "system", "staging", "dev", "internal", "agenticvenus", "agenticvnus", "agentic", "venus", "official", "newvation",
  "vercel", "firebase", "google", "supabase", "stripe", "razorpay", "paypal", "github", "anthropic", "openai",
]);

export const isReserved = (slug: string) => RESERVED.has(slug);

/** Why a name can not be used, in plain words. null = it is fine. */
export function slugProblem(raw: unknown): string | null {
  const s = String(raw ?? "");
  if (s.length < 3 || s.length > 40) return "The name must be 3 to 40 characters long.";
  if (!/^[a-z0-9-]+$/.test(s)) return "Use only small letters a-z, digits and hyphens.";
  if (s.startsWith("-") || s.endsWith("-")) return "The name can not start or end with a hyphen.";
  if (s.includes("--")) return "The name can not contain two hyphens in a row.";
  if (isReserved(s)) return "This name is reserved. Please choose another one.";
  return null;
}
export const validSlug = (s: unknown) => slugProblem(s) === null;

/** "Priya's Cake Shop!" -> "priyas-cake-shop" (a candidate; slugProblem() still decides). */
export function slugFromName(v: unknown): string {
  return String(v ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-").slice(0, 40).replace(/-+$/g, "");
}

/**
 * Which site is this host for?  "mystore.agenticvnus.xyz" with root "agenticvnus.xyz" -> "mystore".
 * null for the root itself, "www", every reserved name, deeper names (a.b.root), other domains, and when no root is configured
 * (so the whole feature is OFF until SITES_DOMAIN is set).
 */
export function siteSlugFromHost(hostHeader: unknown, root: unknown): string | null {
  const r = String(root ?? "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!r) return null;
  const host = String(hostHeader ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host.endsWith("." + r)) return null;
  const label = host.slice(0, host.length - r.length - 1);
  if (!label || label.includes(".")) return null;
  return validSlug(label) ? label : null;
}

export function siteUrl(slug: string, root: string): string {
  const r = String(root || "").trim().toLowerCase();
  const local = r === "localhost" || r.endsWith(".localhost");
  return `${local ? "http" : "https"}://${slug}.${r}`;
}

// ---------------- paths and files ----------------
/**
 * The URL path -> a safe relative file path ("" = the site's front page). null = refuse (traversal, dotfiles, odd bytes).
 * Dotfiles are refused even though they are never published: a request for /.env must not get as far as the database.
 */
export function normalizePath(rawPath: unknown): string | null {
  let p = String(rawPath ?? "/");
  try { p = decodeURIComponent(p); } catch { return null; }
  if (p.length > 300 || /[\u0000-\u001f\\]/.test(p)) return null;
  const trailing = p.endsWith("/");
  const parts = p.split("/").filter((x) => x !== "");
  for (const x of parts) if (x === "." || x === ".." || x.startsWith(".")) return null;
  const joined = parts.join("/");
  return joined ? (trailing ? joined + "/" : joined) : "";
}

/** The files that can answer a path, best first. */
export function fileCandidates(path: string): string[] {
  if (path === "") return ["index.html"];
  if (path.endsWith("/")) return [path + "index.html"];
  const last = path.split("/").pop() || "";
  if (/\.[A-Za-z0-9]{1,8}$/.test(last)) return [path];
  return [path, path + ".html", path + "/index.html"];
}
export const hasExtension = (path: string) => /\.[A-Za-z0-9]{1,8}$/.test(path.split("/").pop() || "");

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav",
  pdf: "application/pdf", map: "application/json; charset=utf-8", webmanifest: "application/manifest+json; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
};
const extOf = (p: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(p)?.[1] ?? "").toLowerCase();
export const contentType = (p: string) => TYPES[extOf(p)] ?? "application/octet-stream";
export const isHtml = (p: string) => /^(html|htm)$/.test(extOf(p));
export const isTextFile = (p: string) => /^(text\/|application\/(json|xml|manifest)|image\/svg)/.test(contentType(p));

/** Files that never leave the workspace: dotfiles, dependencies, keys, databases, our own notes. */
export function publishable(path: string): boolean {
  const p = String(path || "").replace(/^\.\//, "");
  if (!p || p.length > 300 || /[\u0000-\u001f\\]/.test(p) || p.startsWith("/") || p.split("/").some((x) => x === ".." || x.startsWith("."))) return false;
  if (/(^|\/)node_modules\//.test(p) || /(^|\/)(VENUS\.md|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(p)) return false;
  if (/\.(env|pem|key|p12|pfx|sqlite3?|db|log)$/i.test(p) || /(^|\/)id_(rsa|ed25519)/.test(p)) return false;
  return true;
}

// ---------------- secrets must never be published ----------------
const jwtRole = (jwt: string): string => {
  try {
    const b = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = typeof atob === "function" ? atob(b + "=".repeat((4 - (b.length % 4)) % 4)) : "";
    return String((JSON.parse(json) as { role?: unknown }).role ?? "");
  } catch { return ""; }
};
/** What looks like a private key inside a file that is about to go public. The anon / publishable key is fine; the service key is not. */
export function findSecrets(path: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g)) {
    if (jwtRole(m[0]) === "service_role") { out.push(`${path}: a Supabase service_role key`); break; }
  }
  if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(text)) out.push(`${path}: a Supabase secret key`);
  if (/sk_live_[0-9a-zA-Z]{16,}/.test(text)) out.push(`${path}: a live Stripe secret key`);
  if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(text)) out.push(`${path}: a private key`);
  if (/AKIA[0-9A-Z]{16}/.test(text)) out.push(`${path}: an AWS access key`);
  return out;
}

// ---------------- what is added to every page ----------------
const escJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** "Made by AgenticVenus": a declarative shadow-DOM element, so the site's own CSS can not restyle it, and it needs no JavaScript. */
export function badgeHtml(appUrl: string): string {
  const href = escAttr(`${String(appUrl || "https://agenticvenus.vercel.app").replace(/\/+$/, "")}/?ref=made-by`);
  return `<av-badge style="display:block!important;visibility:visible!important;opacity:1!important;position:static!important;width:100%!important;height:auto!important;clip:auto!important;transform:none!important"><template shadowrootmode="open"><style>:host{display:block}.b{display:flex;justify-content:center;padding:14px 12px;background:#0b0b10;font:500 13px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}a{color:#b9b9c9;text-decoration:none}a:hover{color:#fff}b{color:#fff;font-weight:700}</style><div class="b"><a href="${href}" target="_blank" rel="noopener">Made by <b>AgenticVenus</b></a></div></template></av-badge>`;
}

export type Inject = { badge: boolean; appUrl: string; supabase?: { url: string; anonKey: string } | null };
/** The same page, plus window.AV (where forms are posted, and the Supabase URL + anon key when the owner connected their own) and the badge at the very end. */
export function injectIntoHtml(html: string, o: Inject): string {
  const cfg: Record<string, unknown> = { submit: "/_av/submit/" };
  if (o.supabase) cfg.supabase = { url: o.supabase.url, anonKey: o.supabase.anonKey };
  const script = `<script>window.AV=${escJson(cfg)};</script>`;
  let out = String(html);
  const spot = /<head(?:\s[^>]*)?>/i.exec(out) ?? /<html(?:\s[^>]*)?>/i.exec(out) ?? /<!doctype[^>]*>/i.exec(out);
  out = spot ? out.slice(0, spot.index + spot[0].length) + script + out.slice(spot.index + spot[0].length) : script + out;
  if (o.badge) {
    const b = badgeHtml(o.appUrl), i = out.toLowerCase().lastIndexOf("</body>");
    out = i >= 0 ? out.slice(0, i) + b + out.slice(i) : out + b;
  }
  return out;
}

// ---------------- visits ----------------
const BOT = /bot\b|crawl|spider|slurp|facebookexternalhit|embedly|preview|monitor|uptime|pingdom|lighthouse|headless|curl\/|wget|python-requests|httpclient|axios|node-fetch|go-http|java\/|vercel-|okhttp\/|scrapy|libwww/i;
export const isBot = (ua: unknown) => { const s = String(ua ?? ""); return s.length < 8 || BOT.test(s); };
export const deviceOf = (ua: unknown): "mobile" | "desktop" => (/Mobi|Android|iPhone|iPad|iPod/i.test(String(ua ?? "")) ? "mobile" : "desktop");

export const dayKey = (ms: number, tzMin = 0) => new Date(ms + tzMin * 60_000).toISOString().slice(0, 10);

/** Field names inside the stats maps: no dots, slashes or other characters Firestore treats specially. */
export const mapKey = (s: string) => (String(s || "/").slice(0, 80).replace(/[.\/*~\[\]`%]/g, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")) || "%2f");
export const unMapKey = (k: string) => { try { return decodeURIComponent(k); } catch { return k; } };

/** Where a visitor came from: the host of the Referer, "(direct)" for none, and nothing for the site itself. */
export function refHost(referer: unknown, selfHost: string): string {
  const r = String(referer ?? "").trim();
  if (!r) return "(direct)";
  try {
    const h = new URL(r).hostname.toLowerCase().replace(/^www\./, "");
    if (!h) return "(direct)";
    return h === String(selfHost).toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "") ? "" : h.slice(0, 60);
  } catch { return "(direct)"; }
}

export type DayDoc = { day?: string; views?: number; uniques?: number; p?: Record<string, number>; r?: Record<string, number>; g?: Record<string, number>; d?: Record<string, number> };
export type Stats = {
  today: { views: number; uniques: number }; last7: { views: number; uniques: number }; last30: { views: number; uniques: number };
  series: Array<{ day: string; views: number; uniques: number }>;
  pages: Array<{ name: string; n: number }>; referrers: Array<{ name: string; n: number }>; countries: Array<{ name: string; n: number }>;
  devices: { mobile: number; desktop: number };
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const top = (m: Record<string, number>, n = 8, decode = false) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ name: decode ? unMapKey(k) : k, n: v }));

/** Several shard documents per day (to avoid one hot document) are added up here. `days` = how many days the chart shows. */
export function summarize(docs: DayDoc[], now: number, tzMin = 0, days = 30): Stats {
  const by = new Map<string, { views: number; uniques: number }>();
  const p: Record<string, number> = {}, r: Record<string, number> = {}, g: Record<string, number> = {};
  const dev = { mobile: 0, desktop: 0 };
  for (const d of docs) {
    const k = String(d.day || "");
    if (!k) continue;
    const e = by.get(k) ?? { views: 0, uniques: 0 };
    e.views += num(d.views); e.uniques += num(d.uniques); by.set(k, e);
    for (const [a, v] of Object.entries(d.p ?? {})) p[a] = (p[a] ?? 0) + num(v);
    for (const [a, v] of Object.entries(d.r ?? {})) r[a] = (r[a] ?? 0) + num(v);
    for (const [a, v] of Object.entries(d.g ?? {})) g[a] = (g[a] ?? 0) + num(v);
    dev.mobile += num(d.d?.mobile); dev.desktop += num(d.d?.desktop);
  }
  const series: Stats["series"] = [];
  for (let i = days - 1; i >= 0; i--) { const k = dayKey(now - i * 86_400_000, tzMin); const e = by.get(k); series.push({ day: k, views: e?.views ?? 0, uniques: e?.uniques ?? 0 }); }
  const sum = (n: number) => series.slice(-n).reduce((a, x) => ({ views: a.views + x.views, uniques: a.uniques + x.uniques }), { views: 0, uniques: 0 });
  return { today: sum(1), last7: sum(7), last30: sum(30), series, pages: top(p, 8, true), referrers: top(r, 8), countries: top(g, 8), devices: dev };
}

/** The numbers in one short text, for the agent. */
export function statsText(title: string, url: string, s: Stats): string {
  const line = (a: string, x: { views: number; uniques: number }) => `${a}: ${x.views} page views, ${x.uniques} visitors`;
  const list = (a: Array<{ name: string; n: number }>) => (a.length ? a.map((x) => `${x.name} (${x.n})`).join(", ") : "none yet");
  return `${title} (${url})\n${line("Today", s.today)}\n${line("Last 7 days", s.last7)}\n${line("Last 30 days", s.last30)}\nTop pages: ${list(s.pages)}\nCame from: ${list(s.referrers)}\nCountries: ${list(s.countries)}\nDevices: ${s.devices.mobile} mobile, ${s.devices.desktop} desktop\n(Days are counted in UTC; bots and crawlers are left out; a visitor is counted once per day.)`;
}

// ---------------- form submissions (the managed backend) ----------------
export const safeCollection = (v: unknown): string => { const s = String(v ?? "").toLowerCase(); return /^[a-z0-9_-]{1,40}$/.test(s) ? s : ""; };
const cleanKey = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/** What a visitor's form may store: short text fields only. `_hp` is the hidden spam field: a bot fills it, a person never sees it. */
export function cleanSubmission(raw: unknown): { ok: true; d: Record<string, string> } | { ok: false; error: string; spam?: boolean } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Nothing was sent." };
  const src = raw as Record<string, unknown>;
  if (String(src._hp ?? "").trim() !== "") return { ok: false, error: "Rejected.", spam: true };
  const d: Record<string, string> = {};
  for (const [k0, v] of Object.entries(src)) {
    if (k0.startsWith("_")) continue;
    const k = cleanKey(k0);
    if (!k || k in d) continue;
    let s = "";
    if (typeof v === "string") s = v;
    else if (typeof v === "number" || typeof v === "boolean") s = String(v);
    else if (Array.isArray(v)) s = v.filter((x) => ["string", "number", "boolean"].includes(typeof x)).join(", ");
    else continue;
    s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, SITE_LIMITS.fieldChars);
    if (!s) continue;
    d[k] = s;
    if (Object.keys(d).length >= SITE_LIMITS.fields) break;
  }
  return Object.keys(d).length ? { ok: true, d } : { ok: false, error: "The form was empty." };
}

// ---------------- Supabase (the owner's own backend) ----------------
export type KeyKind = "anon" | "service" | "unknown";
/** Is this key the public one (anon / publishable) or the secret one (service_role / secret)? The secret one must never reach a page. */
export function supabaseKeyKind(key: unknown): KeyKind {
  const k = String(key ?? "").trim();
  if (/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(k)) return "anon";
  if (/^sb_secret_[A-Za-z0-9_-]{8,}$/.test(k)) return "service";
  if (/^eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(k)) { const r = jwtRole(k); return r === "anon" ? "anon" : r === "service_role" ? "service" : "unknown"; }
  return "unknown";
}
/** The project address, reduced to its origin. https only. null = not usable. */
export function supabaseOrigin(raw: unknown): string | null {
  try {
    const u = new URL(String(raw ?? "").trim());
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null;
    return u.origin;
  } catch { return null; }
}
export const safeTable = (v: unknown): string => { const s = String(v ?? "").trim(); return /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s) ? s : ""; };
