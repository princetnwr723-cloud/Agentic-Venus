"use client";

// The Connectors screen, used twice:
//   mode "page"  -> /connectors: apps are switched on for ALL chats (universal).
//   mode "chat"  -> the window inside a chat: apps can be limited to this chat, or shared with every chat.
// Every app comes from Composio (about a thousand). Signing in happens on Composio's own page; AgenticVenus never sees a password.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ExternalLink, Eye, LoaderCircle, Pencil, Plug, Search, Unlink, X } from "lucide-react";
import AppLogo from "./AppLogo";

export type Toolkit = { slug: string; name: string; logo: string; description: string; toolsCount: number; categories: string[]; managed: boolean; noAuth: boolean };
type Tool = { slug: string; name: string; description: string; params: string; risk: "read" | "write" };
type State = { configured: boolean; connected: string[]; waiting: string[]; universal: string[]; chat: string[]; auto: string[]; apps: Toolkit[] };
type Page = { items: Toolkit[]; total: number; page: number; pages: number; categories: Array<{ name: string; count: number }> };
type Filter = "all" | "connected" | "here";

const EMPTY: State = { configured: true, connected: [], waiting: [], universal: [], chat: [], auto: [], apps: [] };

function Switch({ on, disabled, label, onChange }: { on: boolean; disabled?: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-45 ${on ? "border-avatar-teal bg-avatar-teal/90" : "border-line bg-panel2"}`}>
      <span className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

export default function ComposioHub({
  mode, chatId, chatName, getToken, onChanged, justConnected,
}: {
  mode: "page" | "chat";
  chatId?: string;
  chatName?: string;
  getToken: () => Promise<string>;
  onChanged?: () => void;
  /** the app Composio just sent the owner back from (page mode) */
  justConnected?: string;
}) {
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  const [st, setSt] = useState<State>(EMPTY);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [list, setList] = useState<Page>({ items: [], total: 0, page: 1, pages: 1, categories: [] });
  const [cats, setCats] = useState<Page["categories"]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Toolkit | null>(null);
  const [tools, setTools] = useState<Tool[] | null>(null);
  const [toolQ, setToolQ] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  const [watch, setWatch] = useState<string[]>([]);
  const seq = useRef(0);

  const call = useCallback(async <T,>(body: Record<string, unknown>): Promise<T> => {
    const token = await tokenRef.current();
    const res = await fetch("/api/composio", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...body, chatId }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong. Try again.");
    return d as T;
  }, [chatId]);

  const refresh = useCallback(async (fresh = false) => {
    try { setSt(await call<State>({ action: "state", fresh })); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load your apps."); }
  }, [call]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Back from the sign-in tab: look again at once.
  useEffect(() => {
    const on = () => { if (document.visibilityState === "visible") void refresh(true); };
    document.addEventListener("visibilitychange", on);
    window.addEventListener("focus", on);
    return () => { document.removeEventListener("visibilitychange", on); window.removeEventListener("focus", on); };
  }, [refresh]);

  // While a sign-in is open, check every 3 seconds (up to 6 minutes) until it is done.
  useEffect(() => {
    if (!watch.length) return;
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      void refresh(true);
      if (n >= 120) setWatch([]);
    }, 3000);
    return () => clearInterval(t);
  }, [watch.length, refresh]);

  useEffect(() => {
    if (!watch.length) return;
    const done = watch.filter((s) => st.connected.includes(s));
    if (!done.length) return;
    setWatch((w) => w.filter((s) => !done.includes(s)));
    const name = st.apps.find((a) => a.slug === done[0])?.name ?? done[0];
    setNote(`${name} is connected.`);
    changedRef.current?.();
  }, [st.connected, st.apps, watch]);

  useEffect(() => {
    if (justConnected) { setNote("Sign-in finished. Checking the connection…"); void refresh(true); }
  }, [justConnected, refresh]);

  const load = useCallback(async (page: number, append: boolean) => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const r = await call<Page>({ action: "toolkits", q: q.trim(), category, page, size: 36, filter: filter === "here" ? (mode === "page" ? "universal" : "chat") : filter === "connected" ? "connected" : "all" });
      if (my !== seq.current) return;
      setList((cur) => ({ ...r, items: append ? [...cur.items, ...r.items.filter((x) => !cur.items.some((y) => y.slug === x.slug))] : r.items }));
      if (!cats.length && r.categories.length) setCats(r.categories);
      setErr("");
    } catch (e) {
      if (my === seq.current) setErr(e instanceof Error ? e.message : "Could not load apps.");
    } finally { if (my === seq.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call, q, category, filter, mode]);

  useEffect(() => {
    if (!st.configured) { setLoading(false); return; }
    const h = setTimeout(() => void load(1, false), q ? 260 : 0);
    return () => clearTimeout(h);
  }, [load, q, st.configured, st.universal.length, st.chat.length, st.connected.length]);

  // drawer: the tools of the open app
  useEffect(() => {
    if (!open) { setTools(null); setToolQ(""); setConfirmOff(false); return; }
    let live = true;
    setTools(null);
    call<{ tools: Tool[] }>({ action: "tools", app: open.slug }).then((r) => { if (live) setTools(r.tools); }).catch((e) => { if (live) { setTools([]); setErr(e instanceof Error ? e.message : "Could not load the tools."); } });
    return () => { live = false; };
  }, [open, call]);

  const connected = useMemo(() => new Set(st.connected), [st.connected]);
  const universal = useMemo(() => new Set(st.universal), [st.universal]);
  const chat = useMemo(() => new Set(st.chat), [st.chat]);
  const autoSet = useMemo(() => new Set(st.auto), [st.auto]);
  const onHere = (s: string) => universal.has(s) || (mode === "chat" && chat.has(s));
  const bySlug = useMemo(() => new Map([...st.apps, ...list.items].map((a) => [a.slug, a] as const)), [st.apps, list.items]);
  const shelf = st.connected.map((s) => bySlug.get(s)).filter((a): a is Toolkit => Boolean(a));

  async function connect(app: Toolkit) {
    setBusy(app.slug); setErr(""); setNote("");
    const w = app.noAuth ? null : window.open("", "_blank"); // opened first so the browser does not block it (no-auth apps have no sign-in page)
    try {
      const r = await call<{ url?: string; noAuth?: boolean }>({ action: "connect", app: app.slug, scope: mode === "chat" ? "chat" : "universal" });
      if (r.noAuth || !r.url) {
        setNote(`${app.name} is on. It needs no sign-in.`);
        changedRef.current?.();
        await refresh(true);
        setBusy("");
        return;
      }
      if (w) w.location.href = r.url; else window.location.assign(r.url);
      setWatch((x) => (x.includes(app.slug) ? x : [...x, app.slug]));
      setNote(`Finish signing in to ${app.name} in the new tab. This page updates by itself.`);
      void refresh(true);
    } catch (e) { w?.close(); setErr(e instanceof Error ? e.message : "Could not start the sign-in."); }
    setBusy("");
  }

  async function toggle(app: Toolkit, scope: "chat" | "universal", on: boolean) {
    setSt((s) => scope === "universal"
      ? { ...s, universal: on ? [...new Set([...s.universal, app.slug])] : s.universal.filter((x) => x !== app.slug) }
      : { ...s, chat: on ? [...new Set([...s.chat, app.slug])] : s.chat.filter((x) => x !== app.slug) });
    try { await call({ action: "toggle", app: app.slug, scope, on }); changedRef.current?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change that."); }
    void refresh();
  }

  async function askFirst(app: Toolkit, ask: boolean) {
    setSt((s) => ({ ...s, auto: ask ? s.auto.filter((x) => x !== app.slug) : [...new Set([...s.auto, app.slug])] }));
    try { await call({ action: "auto", app: app.slug, on: !ask }); changedRef.current?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change that."); void refresh(); }
  }

  async function disconnect(app: Toolkit) {
    setBusy(app.slug); setConfirmOff(false);
    try { await call({ action: "disconnect", app: app.slug }); setNote(`${app.name} is disconnected.`); changedRef.current?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not disconnect."); }
    await refresh(true); setBusy("");
  }

  const filters: Array<[Filter, string]> = [["all", "All apps"], ["connected", `Connected${st.connected.length ? ` · ${st.connected.length}` : ""}`], ["here", mode === "page" ? "In all chats" : "On in this chat"]];
  const shownTools = (tools ?? []).filter((t) => !toolQ.trim() || `${t.slug} ${t.name} ${t.description}`.toLowerCase().includes(toolQ.trim().toLowerCase()));
  const reads = (tools ?? []).filter((t) => t.risk === "read").length;

  return (
    <div className="w-full">
      {!st.configured && (
        <div className="mb-5 rounded-2xl border border-gold/40 bg-goldSoft p-4 text-sm text-ink">
          <p className="font-medium">Composio is not set up yet</p>
          <p className="mt-1 text-muted">Add <code className="rounded bg-panel2 px-1.5 py-0.5 text-xs text-ink">COMPOSIO_API_KEY</code> in your environment variables (Vercel → Settings → Environment Variables) and redeploy. Then every app below can be connected.</p>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="flex flex-1 items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3 focus-within:border-ink/40">
          <Search size={18} className="shrink-0 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a thousand apps: Gmail, Notion, Shopify…" aria-label="Search apps" className="w-full bg-transparent text-[15px] text-ink placeholder:text-faint focus:outline-none" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="text-muted hover:text-ink"><X size={16} /></button>}
        </label>
        <div role="tablist" aria-label="Show" className="flex shrink-0 rounded-full border border-line bg-panel p-1 text-xs">
          {filters.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 transition-colors ${filter === k ? "bg-ink font-medium text-bg" : "text-muted hover:text-ink"}`}>{l}</button>
          ))}
        </div>
      </div>

      {(err || note) && (
        <p role="status" className={`mt-3 rounded-xl border px-3.5 py-2.5 text-sm ${err ? "border-red-900/60 bg-red-950/30 text-red-200" : "border-avatar-teal/40 bg-avatar-teal/10 text-ink"}`}>{err || note}</p>
      )}

      {shelf.length > 0 && filter === "all" && !q && !category && (
        <section className="mt-6" aria-label="Connected apps">
          <h2 className="text-sm font-medium text-ink">{mode === "page" ? "Your coworkers can use" : `${chatName || "This coworker"} can use`}</h2>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
            {shelf.map((a) => {
              const here = onHere(a.slug);
              return (
                <button key={a.slug} type="button" onClick={() => setOpen(a)} className="press group flex w-[104px] shrink-0 flex-col items-center gap-2 rounded-2xl border border-line bg-panel px-2 py-3.5 text-center transition-colors hover:border-ink/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
                  <span className="relative">
                    <AppLogo src={a.logo} slug={a.slug} name={a.name} size={44} />
                    <span className={`absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-panel ${here ? "av-lit bg-avatar-teal" : "bg-faint"}`} />
                  </span>
                  <span className="w-full truncate text-xs font-medium text-ink">{a.name}</span>
                  <span className="text-[11px] text-muted">{here ? "On" : "Off here"}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className={`mt-6 ${mode === "page" ? "lg:grid lg:grid-cols-[210px_1fr] lg:gap-8" : ""}`}>
        {/* categories: a rail on a wide page, a scrolling row everywhere else */}
        <nav aria-label="Categories" className={mode === "page" ? "mb-4 lg:sticky lg:top-6 lg:mb-0 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto" : "mb-4"}>
          <div className={`flex gap-1.5 overflow-x-auto pb-1 ${mode === "page" ? "lg:flex-col lg:gap-0.5 lg:overflow-visible" : ""}`}>
            {[{ name: "", count: 0 }, ...cats].map((c) => {
              const active = category === c.name;
              return (
                <button key={c.name || "all"} type="button" onClick={() => setCategory(c.name)} aria-pressed={active}
                  className={`flex shrink-0 items-center justify-between gap-3 rounded-full border px-3.5 py-1.5 text-left text-[13px] transition-colors lg:rounded-lg lg:border-0 lg:px-3 ${mode === "page" ? "" : "lg:rounded-full"} ${active ? "border-ink bg-ink text-bg lg:bg-panel2 lg:text-ink lg:shadow-[inset_2px_0_0_rgb(var(--c-gold))]" : "border-line text-muted hover:text-ink lg:hover:bg-panel2/60"}`}>
                  <span className="whitespace-nowrap">{c.name || "Everything"}</span>
                  {c.name && mode === "page" && <span className="hidden text-[11px] text-faint lg:inline">{c.count}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        <div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.items.map((a) => {
              const isConn = connected.has(a.slug);
              const here = onHere(a.slug);
              const waiting = watch.includes(a.slug) || st.waiting.includes(a.slug);
              return (
                <button key={a.slug} type="button" onClick={() => setOpen(a)}
                  className="press flex min-h-[112px] flex-col rounded-2xl border border-line bg-panel p-4 text-left transition-colors hover:border-ink/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
                  <span className="flex items-center gap-3">
                    <AppLogo src={a.logo} slug={a.slug} name={a.name} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium leading-tight text-ink">{a.name}</span>
                      <span className="mt-0.5 block text-xs text-muted">{a.toolsCount ? `${a.toolsCount} tools` : "Tools by Composio"}</span>
                    </span>
                    {isConn
                      ? <span className={`flex shrink-0 items-center gap-1.5 text-xs ${here ? "text-avatar-teal" : "text-muted"}`}><span className={`h-2 w-2 rounded-full ${here ? "bg-avatar-teal" : "bg-faint"}`} />{here ? "On" : "Off here"}</span>
                      : waiting ? <LoaderCircle size={15} className="shrink-0 animate-spin text-muted" aria-label="Waiting for sign-in" /> : null}
                  </span>
                  <span className="mt-3 line-clamp-2 text-[13px] leading-snug text-muted">{a.description || "Connect it to let your coworkers work in this app."}</span>
                </button>
              );
            })}
          </div>

          {loading && list.items.length === 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
              {Array.from({ length: 9 }).map((_, i) => <div key={i} className="h-[112px] animate-pulse rounded-2xl border border-line bg-panel" />)}
            </div>
          )}

          {!loading && st.configured && list.items.length === 0 && !err && (
            <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
              <Plug size={22} className="mx-auto text-faint" />
              <p className="mt-3 text-sm text-ink">{filter === "connected" ? "No app is connected yet" : filter === "here" ? (mode === "page" ? "No app is shared with all chats yet" : "No app is on in this chat yet") : q ? `No app called “${q}”` : "Nothing here"}</p>
              <p className="mt-1 text-xs text-muted">{filter !== "all" ? "Open “All apps”, pick one and press Connect." : "Try the service's usual name, for example Google Sheets or HubSpot."}</p>
            </div>
          )}

          {list.items.length < list.total && (
            <div className="mt-5 flex justify-center">
              <button type="button" disabled={loading} onClick={() => void load(list.page + 1, true)} className="press rounded-full border border-line px-5 py-2 text-sm text-ink hover:bg-panel2 disabled:opacity-50">
                {loading ? "Loading…" : `Show more (${list.total - list.items.length} left)`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* one app: connect, where it is on, and every tool it brings */}
      {open && (
        <div className="fixed inset-0 z-[70] flex justify-end bg-black/55" onClick={() => setOpen(null)}>
          <aside role="dialog" aria-modal="true" aria-label={open.name} onClick={(e) => e.stopPropagation()} className="av-slide-in flex h-full w-full max-w-[440px] flex-col border-l border-line bg-panel">
            <div className="flex items-start gap-3.5 border-b border-line p-5">
              <AppLogo src={open.logo} slug={open.slug} name={open.name} size={52} />
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-lg font-semibold leading-tight text-ink">{open.name}</h3>
                <p className="mt-0.5 truncate text-xs text-muted">{open.categories.slice(0, 3).join(", ") || "App"}{open.toolsCount ? ` · ${open.toolsCount} tools` : ""}</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
            </div>

            <div className="flex-1 overflow-y-auto">
              <div className="space-y-4 p-5">
                {open.description && <p className="text-sm leading-relaxed text-muted">{open.description}</p>}

                {!connected.has(open.slug) ? (
                  <div className="rounded-2xl border border-line bg-bg p-4">
                    <button type="button" disabled={busy === open.slug || !st.configured} onClick={() => void connect(open)} className="press flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
                      {busy === open.slug || watch.includes(open.slug) ? <LoaderCircle size={16} className="animate-spin" /> : <ExternalLink size={16} />}
                      {watch.includes(open.slug) ? "Waiting for sign-in…" : open.noAuth ? `Turn on ${open.name}` : `Connect ${open.name}`}
                    </button>
                    <p className="mt-3 text-xs leading-relaxed text-muted">
                      {open.noAuth ? `${open.name} needs no sign-in or password.` : open.managed ? `You sign in on ${open.name}'s own page in a new tab. Your password never reaches AgenticVenus.` : `${open.name} may ask for your own app credentials on the sign-in page.`}
                      {" "}{mode === "chat" ? `It will be on for ${chatName || "this chat"} right away.` : "It will be on for all your chats right away."}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-line bg-bg">
                    <div className="flex items-center gap-2 border-b border-line px-4 py-3 text-sm text-avatar-teal"><Check size={16} /> {open.noAuth ? "No sign-in needed" : "Signed in"}</div>
                    <div className="divide-y divide-line">
                      {mode === "chat" && (
                        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                          <div className="min-w-0"><p className="text-sm text-ink">Use in {chatName || "this chat"}</p><p className="text-xs text-muted">{universal.has(open.slug) ? "Already on because it is shared with all chats." : "Only this coworker gets the tools."}</p></div>
                          <Switch on={onHere(open.slug)} disabled={universal.has(open.slug)} label={`Use ${open.name} in this chat`} onChange={(v) => void toggle(open, "chat", v)} />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div className="min-w-0"><p className="text-sm text-ink">Use in all chats</p><p className="text-xs text-muted">Every coworker, including new ones, gets the tools.</p></div>
                        <Switch on={universal.has(open.slug)} label={`Use ${open.name} in all chats`} onChange={(v) => void toggle(open, "universal", v)} />
                      </div>
                      {mode === "chat" && (
                        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                          <div className="min-w-0"><p className="text-sm text-ink">Ask me before changes</p><p className="text-xs text-muted">Sending, creating and deleting wait for your approval.</p></div>
                          <Switch on={!autoSet.has(open.slug)} label="Ask before changes" onChange={(v) => void askFirst(open, v)} />
                        </div>
                      )}
                    </div>
                    <div className="px-4 py-3">
                      {confirmOff ? (
                        <div className="flex items-center gap-3 text-xs">
                          <span className="text-muted">Remove {open.name} from every chat?</span>
                          <button type="button" onClick={() => void disconnect(open)} className="font-medium text-red-400 hover:underline">Disconnect</button>
                          <button type="button" onClick={() => setConfirmOff(false)} className="text-muted hover:text-ink">Keep</button>
                        </div>
                      ) : (
                        <button type="button" disabled={busy === open.slug} onClick={() => setConfirmOff(true)} className="flex items-center gap-1.5 text-xs text-muted hover:text-red-400"><Unlink size={13} /> Disconnect {open.name}</button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-line p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h4 className="text-sm font-medium text-ink">What {open.name} can do</h4>
                  {tools && tools.length > 0 && <span className="text-xs text-muted">{reads} read-only · {tools.length - reads} change things</span>}
                </div>
                {tools && tools.length > 8 && (
                  <input value={toolQ} onChange={(e) => setToolQ(e.target.value)} placeholder={`Search ${tools.length} tools`} aria-label="Search tools" className="mt-3 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-ink/40 focus:outline-none" />
                )}
                {tools === null && <div className="mt-4 space-y-2" aria-hidden="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-panel2" />)}</div>}
                {tools && tools.length === 0 && <p className="mt-4 text-sm text-muted">No tools were listed for this app.</p>}
                <ul className="mt-3 space-y-0.5">
                  {shownTools.slice(0, 120).map((t) => (
                    <li key={t.slug} className="flex gap-3 rounded-xl px-2 py-2.5 hover:bg-panel2/60">
                      <span className="relative mt-0.5 shrink-0">
                        <AppLogo src={open.logo} slug={open.slug} name={open.name} size={30} />
                        <span className={`absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-line bg-panel ${t.risk === "write" ? "text-gold" : "text-muted"}`} title={t.risk === "write" ? "Changes something: asks you first" : "Only reads"}>{t.risk === "write" ? <Pencil size={9} /> : <Eye size={9} />}</span>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium leading-snug text-ink">{t.name}</span>
                        {t.description && <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-muted">{t.description}</span>}
                        <span className="mt-1 block truncate font-mono text-[10.5px] text-faint">{t.slug}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                {shownTools.length > 120 && <p className="mt-3 text-xs text-muted">Showing 120 of {shownTools.length}. Search to narrow it down; your coworker can search all of them.</p>}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
