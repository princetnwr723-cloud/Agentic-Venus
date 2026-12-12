// Server-only. The ONE place that talks to Composio (https://composio.dev): the app catalog, the tools of each app,
// the sign-in links and the execution of a tool. The key lives in the environment: COMPOSIO_API_KEY (Vercel -> Settings -> Environment Variables).
// Composio's "user_id" is the AgenticVenus uid, so one sign-in per app is shared by every chat of the owner;
// WHICH chats may use it is decided by lib/composio-store.ts (this chat only, or all chats = universal).

const BASE = (process.env.COMPOSIO_BASE_URL || "https://backend.composio.dev/api/v3").replace(/\/+$/, "");
const TOOL_VERSION = process.env.COMPOSIO_TOOL_VERSION || "latest";

export const composioConfigured = () => Boolean((process.env.COMPOSIO_API_KEY || "").trim());

export class ComposioError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
    this.name = "ComposioError";
  }
}

export const isSlug = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s);

type Q = Record<string, string | number | boolean | string[] | undefined>;

async function cx<T = any>(path: string, o: { method?: string; query?: Q; body?: unknown; timeout?: number } = {}): Promise<T> {
  const key = (process.env.COMPOSIO_API_KEY || "").trim();
  if (!key) throw new ComposioError("Composio is not set up yet: add COMPOSIO_API_KEY to the environment variables and redeploy.", 503);
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(o.query ?? {})) {
    if (v === undefined || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else url.searchParams.set(k, String(v));
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeout ?? 20_000);
  try {
    const res = await fetch(url, {
      method: o.method ?? "GET",
      headers: { "x-api-key": key, Accept: "application/json", ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      signal: ctl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = String(json?.error?.message ?? json?.message ?? json?.error ?? text ?? "").slice(0, 300);
      if (res.status === 401 || res.status === 403) throw new ComposioError("Composio rejected the API key. Check COMPOSIO_API_KEY.", 502);
      throw new ComposioError(`Composio: ${msg || "HTTP " + res.status}`, res.status === 404 ? 404 : 502);
    }
    return json as T;
  } catch (e) {
    if (e instanceof ComposioError) throw e;
    if (e instanceof Error && e.name === "AbortError") throw new ComposioError("Composio took too long to answer.", 504);
    throw new ComposioError(e instanceof Error ? e.message : "Composio request failed.");
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ tiny cache */

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await load();
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 400) cache.delete(cache.keys().next().value as string);
  return v;
}
export const dropCache = (prefix: string) => { for (const k of Array.from(cache.keys())) if (k.startsWith(prefix)) cache.delete(k); };

/* ------------------------------------------------------------------ apps (toolkits) */

export type Toolkit = {
  slug: string; name: string; logo: string; description: string;
  toolsCount: number; categories: string[]; managed: boolean; noAuth: boolean; auth: string[];
};

const catName = (c: unknown): string => (typeof c === "string" ? c : String((c as { name?: string; slug?: string })?.name ?? (c as { slug?: string })?.slug ?? ""));

function toToolkit(t: any): Toolkit | null {
  const slug = String(t?.slug ?? "").toLowerCase();
  if (!isSlug(slug)) return null;
  const managedList = Array.isArray(t?.composio_managed_auth_schemes) ? t.composio_managed_auth_schemes : [];
  return {
    slug,
    name: String(t?.name ?? slug),
    logo: String(t?.meta?.logo ?? ""),
    description: String(t?.meta?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
    toolsCount: Number(t?.meta?.tools_count ?? 0) || 0,
    categories: (Array.isArray(t?.meta?.categories) ? t.meta.categories : []).map(catName).filter(Boolean),
    managed: managedList.length > 0 || Boolean(t?.no_auth),
    noAuth: Boolean(t?.no_auth),
    auth: (Array.isArray(t?.auth_schemes) ? t.auth_schemes : []).map(String),
  };
}

/** The whole catalog (about a thousand apps) is fetched once an hour; search, categories and paging then happen here, in memory. */
export async function allToolkits(): Promise<Toolkit[]> {
  return cached("tk:all", 60 * 60_000, async () => {
    const out: Toolkit[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 6; page++) {
      const r = await cx<{ items?: unknown[]; next_cursor?: string | null }>("/toolkits", { query: { limit: 1000, sort_by: "usage", cursor }, timeout: 30_000 });
      for (const it of r.items ?? []) { const t = toToolkit(it); if (t) out.push(t); }
      cursor = r.next_cursor || undefined;
      if (!cursor) break;
    }
    return out;
  });
}

export async function toolkitBySlug(slug: string): Promise<Toolkit | undefined> {
  return (await allToolkits()).find((t) => t.slug === slug);
}

export type ToolkitPage = { items: Toolkit[]; total: number; page: number; pages: number; categories: Array<{ name: string; count: number }> };

export async function searchToolkits(o: { q?: string; category?: string; only?: string[]; page?: number; size?: number }): Promise<ToolkitPage> {
  const all = await allToolkits();
  const cats = new Map<string, number>();
  for (const t of all) for (const c of t.categories) cats.set(c, (cats.get(c) ?? 0) + 1);
  const needle = (o.q ?? "").trim().toLowerCase();
  const only = o.only ? new Set(o.only) : null;
  const rank = (t: Toolkit) => {
    if (!needle) return 0;
    const n = t.name.toLowerCase(), s = t.slug;
    if (n === needle || s === needle) return 0;
    if (n.startsWith(needle) || s.startsWith(needle)) return 1;
    if (n.includes(needle) || s.includes(needle)) return 2;
    if (t.description.toLowerCase().includes(needle)) return 3;
    return -1;
  };
  let list = all.filter((t) => (!only || only.has(t.slug)) && (!o.category || t.categories.includes(o.category)));
  if (needle) list = list.map((t) => [t, rank(t)] as const).filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).map(([t]) => t);
  const size = Math.min(Math.max(o.size ?? 36, 6), 72);
  const pages = Math.max(1, Math.ceil(list.length / size));
  const page = Math.min(Math.max(o.page ?? 1, 1), pages);
  return {
    items: list.slice((page - 1) * size, page * size), total: list.length, page, pages,
    categories: [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, count]) => ({ name, count })),
  };
}

/* ------------------------------------------------------------------ tools of an app */

export type ComposioTool = { slug: string; name: string; description: string; params: string; risk: "read" | "write"; important: boolean };

const READ_VERB = /^(GET|LIST|FETCH|SEARCH|FIND|READ|RETRIEVE|QUERY|CHECK|COUNT|VIEW|DESCRIBE|LOOKUP|SHOW|DOWNLOAD|EXPORT|PREVIEW|VALIDATE|VERIFY|WHOAMI)(_|$)/;
const WRITE_WORD = /(^|_)(SEND|CREATE|DELETE|REMOVE|UPDATE|EDIT|WRITE|POST|PUBLISH|PAY|TRANSFER|MERGE|PUSH|COMMIT|SHARE|CANCEL|DROP|ADD|INSERT|UPLOAD|APPROVE|REJECT|REPLY|FORWARD|ARCHIVE|MOVE|RUN|EXECUTE|SUBMIT|INVITE|ASSIGN|CLOSE|REVOKE)(_|$)/;

/** A tool runs without asking only when Composio marks it read-only, or when its name is clearly a read and nothing in it writes. Everything else asks the owner first. */
export function riskOf(slug: string, toolkit: string, tags: string[]): "read" | "write" {
  if (tags.includes("destructiveHint")) return "write";
  if (tags.includes("readOnlyHint")) return "read";
  const action = slug.toUpperCase().replace(new RegExp("^" + toolkit.toUpperCase().replace(/[^A-Z0-9]/g, "_") + "_"), "");
  return READ_VERB.test(action) && !WRITE_WORD.test(action.replace(READ_VERB, "")) ? "read" : "write";
}

function paramLine(schema: any): string {
  const props = schema?.properties && typeof schema.properties === "object" ? Object.entries<any>(schema.properties) : [];
  if (!props.length) return "";
  const req = new Set<string>(Array.isArray(schema?.required) ? schema.required : []);
  const parts = props
    .sort((a, b) => Number(req.has(b[0])) - Number(req.has(a[0])))
    .slice(0, 9)
    .map(([k, v]) => `${k}${req.has(k) ? "" : "?"}:${Array.isArray(v?.type) ? v.type[0] : v?.type ?? "any"}`);
  return parts.join(", ") + (props.length > 9 ? ", …" : "");
}

function toTool(t: any, toolkit: string): ComposioTool | null {
  const slug = String(t?.slug ?? "");
  if (!/^[A-Za-z0-9_]{2,120}$/.test(slug)) return null;
  const tags: string[] = Array.isArray(t?.tags) ? t.tags.map(String) : [];
  return {
    slug,
    name: String(t?.name ?? slug),
    description: String(t?.human_description || t?.description || "").replace(/\s+/g, " ").trim().slice(0, 240),
    params: paramLine(t?.input_parameters),
    risk: riskOf(slug, toolkit, tags),
    important: tags.includes("important"),
  };
}

export async function toolsOf(toolkit: string): Promise<ComposioTool[]> {
  if (!isSlug(toolkit)) return [];
  return cached(`tools:${toolkit}`, 15 * 60_000, async () => {
    const out: ComposioTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 4; page++) {
      const r = await cx<{ items?: unknown[]; next_cursor?: string | null }>("/tools", { query: { toolkit_slug: toolkit, limit: 1000, toolkit_versions: TOOL_VERSION, cursor }, timeout: 25_000 });
      for (const it of r.items ?? []) { const t = toTool(it, toolkit); if (t) out.push(t); }
      cursor = r.next_cursor || undefined;
      if (!cursor) break;
    }
    return out.sort((a, b) => Number(b.important) - Number(a.important));
  });
}

/* ------------------------------------------------------------------ sign-in and accounts */

export type Account = { id: string; toolkit: string; status: string };

export async function accountsOf(uid: string, fresh = false): Promise<Account[]> {
  const load = async () => {
    const out: Account[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await cx<{ items?: any[]; next_cursor?: string | null }>("/connected_accounts", { query: { user_ids: [uid], limit: 100, cursor }, timeout: 15_000 });
      for (const a of r.items ?? []) {
        const slug = String(a?.toolkit?.slug ?? "").toLowerCase();
        if (a?.id && isSlug(slug)) out.push({ id: String(a.id), toolkit: slug, status: String(a?.status ?? "").toUpperCase() });
      }
      cursor = r.next_cursor || undefined;
      if (!cursor) break;
    }
    return out;
  };
  if (fresh) { dropCache(`acc:${uid}`); }
  return cached(`acc:${uid}`, 8_000, load);
}

export const activeAccount = async (uid: string, toolkit: string, fresh = false) =>
  (await accountsOf(uid, fresh)).find((a) => a.toolkit === toolkit && a.status === "ACTIVE");

/** Apps like Hacker News need no sign-in at all: Composio refuses to create an auth config for them, so they are "ready" the moment they are switched on. */
export async function noAuthApps(): Promise<Set<string>> {
  try { return new Set((await allToolkits()).filter((t) => t.noAuth).map((t) => t.slug)); } catch { return new Set(); }
}
export async function isNoAuth(slug: string): Promise<boolean> { return (await noAuthApps()).has(slug); }

/** Apps that can run right now: signed-in accounts plus every no-auth app. */
export async function readyApps(uid: string, fresh = false): Promise<Set<string>> {
  const [acc, na] = await Promise.all([accountsOf(uid, fresh), noAuthApps()]);
  return new Set([...acc.filter((a) => a.status === "ACTIVE").map((a) => a.toolkit), ...na]);
}

async function authConfigFor(toolkit: string): Promise<string> {
  return cached(`ac:${toolkit}`, 6 * 60 * 60_000, async () => {
    try {
      const r = await cx<{ items?: any[] }>("/auth_configs", { query: { toolkit_slug: toolkit, limit: 50 } });
      const mine = (r.items ?? []).filter((x) => String(x?.toolkit?.slug ?? toolkit).toLowerCase() === toolkit);
      const pick = mine.find((x) => x?.is_composio_managed && x?.status !== "DISABLED") ?? mine.find((x) => x?.status !== "DISABLED") ?? mine[0];
      if (pick?.id) return String(pick.id);
    } catch { /* fall through and create one */ }
    const make = async (body: unknown) => {
      const c = await cx<{ auth_config?: { id?: string } }>("/auth_configs", { method: "POST", body });
      const id = c?.auth_config?.id;
      if (!id) throw new ComposioError("Composio could not prepare the sign-in for this app.");
      return String(id);
    };
    // 1) Composio's own managed sign-in (most apps)  2) apps that ask for an API key / token: the hosted page collects it, so a custom config with no stored secret is enough
    try { return await make({ toolkit: { slug: toolkit } }); } catch (first) {
      const kit = (await allToolkits().catch(() => [])).find((t) => t.slug === toolkit);
      const scheme = (kit?.auth ?? []).map((a) => String(a).toUpperCase()).find((a) => ["API_KEY", "BEARER_TOKEN", "BASIC", "BASIC_WITH_JWT"].includes(a));
      if (scheme) {
        try { return await make({ toolkit: { slug: toolkit }, auth_config: { type: "use_custom_auth", authScheme: scheme, credentials: {} } }); } catch { /* fall to the clear message below */ }
      }
      const why = first instanceof Error ? first.message : "";
      if (/does not require authentication/i.test(why)) throw new ComposioError("This app needs no sign-in. Just switch it on.", 400);
      if (kit && !kit.managed) throw new ComposioError(`${kit.name} has no ready-made sign-in. Create an auth config for it once in your Composio dashboard (your own ${kit.name} API key or OAuth app), then press Connect again: it is picked up automatically.`, 400);
      throw first;
    }
  });
}

/** A one-time Composio sign-in page for this app. The owner signs in there; AgenticVenus never sees a password. */
export async function connectLink(uid: string, toolkit: string, callbackUrl: string): Promise<{ url: string; accountId: string }> {
  if (!isSlug(toolkit)) throw new ComposioError("Unknown app.", 400);
  if (await isNoAuth(toolkit)) throw new ComposioError("This app needs no sign-in. Just switch it on.", 400);
  let authConfigId = await authConfigFor(toolkit);
  const make = (id: string) => cx<{ redirect_url?: string; connected_account_id?: string }>("/connected_accounts/link", { method: "POST", body: { auth_config_id: id, user_id: uid, callback_url: callbackUrl } });
  let r;
  try { r = await make(authConfigId); }
  catch (e) {
    // a stale cached auth config: look it up again once
    dropCache(`ac:${toolkit}`);
    authConfigId = await authConfigFor(toolkit);
    try { r = await make(authConfigId); } catch { throw e; }
  }
  if (!r?.redirect_url) throw new ComposioError("Composio did not return a sign-in link.");
  dropCache(`acc:${uid}`);
  return { url: r.redirect_url, accountId: String(r.connected_account_id ?? "") };
}

export async function disconnectApp(uid: string, toolkit: string): Promise<number> {
  const mine = (await accountsOf(uid, true)).filter((a) => a.toolkit === toolkit);
  for (const a of mine) await cx(`/connected_accounts/${encodeURIComponent(a.id)}`, { method: "DELETE" });
  dropCache(`acc:${uid}`);
  return mine.length;
}

/* ------------------------------------------------------------------ run a tool */

export async function executeTool(uid: string, toolkit: string, tool: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  if (!/^[A-Za-z0-9_]{2,120}$/.test(tool)) return { ok: false, text: "Invalid tool name." };
  const noAuth = await isNoAuth(toolkit);
  const acc = noAuth ? undefined : await activeAccount(uid, toolkit);
  if (!noAuth && !acc) return { ok: false, text: `${toolkit} is not connected. Call composio.connect {"app":"${toolkit}"} to show the owner a Connect button.` };
  try {
    const r = await cx<{ data?: unknown; successful?: boolean; error?: string | null }>(`/tools/execute/${encodeURIComponent(tool)}`, {
      method: "POST", timeout: 55_000,
      body: { user_id: uid, ...(acc ? { connected_account_id: acc.id } : {}), arguments: args, version: TOOL_VERSION },
    });
    const ok = r?.successful !== false && !r?.error;
    const body = r?.error ? String(r.error) : JSON.stringify(r?.data ?? null);
    return { ok, text: ok ? body : `Failed: ${body}` };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : "Composio call failed." };
  }
}
