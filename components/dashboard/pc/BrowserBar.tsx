"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Globe, Loader2, Lock, LogIn, Plus, RotateCw, User, X } from "lucide-react";
import { useKeys } from "@/lib/keys-context";
import { pcPost } from "./api";
import { tabAfterClose } from "@/lib/cloud-browser-core";
import { friendlyErrorText } from "@/lib/friendly-error";

type Tab = { id: string; title: string; url: string };
const NEWTAB = "127.0.0.1:8765";
const isNewTab = (u: string) => u.includes(NEWTAB) || u === "about:blank" || u.startsWith("chrome://newtab");
const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return ""; } };
const shown = (u: string) => (isNewTab(u) ? "" : u);

/**
 * The Cloud browser's own toolbar: a tab strip with a New-tab button, back / forward / reload, an address bar,
 * and a profile button (the agent's own Google account). It drives the Chrome of THIS chat's computer.
 * The profile account is the same in every chat; tabs, cookies and files are separate for each chat.
 */
export default function BrowserBar({
  apiKey, sandboxId, agentName, cleanView, onCleanView, onScreen,
}: {
  apiKey: string; sandboxId: string; agentName?: string;
  cleanView: boolean; onCleanView: (v: boolean) => void; onScreen: (w: number, h: number) => void;
}) {
  const { savePcCredential } = useKeys();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState("");
  const [addr, setAddr] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [profile, setProfile] = useState(false);
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [form, setForm] = useState({ email: "", password: "" });
  const [changing, setChanging] = useState(false);
  const [pBusy, setPBusy] = useState("");
  const [pMsg, setPMsg] = useState("");
  const known = useRef<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const refreshSeq = useRef(0);
  const busyRef = useRef(false);
  const [paused, setPaused] = useState(false);

  const call = useCallback(
    (action: string, extra: Record<string, unknown> = {}) => pcPost<any>("/api/e2b/tabs", { action, apiKey, sandboxId, ...extra }),
    [apiKey, sandboxId],
  );

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const d = await call("list");
      if (seq !== refreshSeq.current) return; // a newer refresh already answered
      if (d.paused) { setPaused(true); return; }
      setPaused(false);
      const list: Tab[] = Array.isArray(d.tabs) ? d.tabs : [];
      const first = known.current.size === 0;
      const fresh = list.filter((t) => !known.current.has(t.id));
      list.forEach((t) => known.current.add(t.id));
      setTabs(list);
      // A tab that appeared by itself (a link that opens a new tab, or the agent opening one) is the one on screen now.
      setActiveId((prev) => (!first && fresh.length ? fresh[fresh.length - 1].id : prev && list.some((t) => t.id === prev) ? prev : list[0]?.id ?? ""));
      setErr("");
    } catch (e) {
      if (seq === refreshSeq.current) setErr(friendlyErrorText(e, "Could not read the tabs."));
    }
  }, [call]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    let alive = true;
    call("screen").then((d) => { if (alive && d?.w > 300 && d?.h > 300) onScreen(d.w, d.h); }).catch(() => {});
    return () => { alive = false; };
  }, [call, onScreen]);

  const active = tabs.find((t) => t.id === activeId);
  useEffect(() => { if (!editing) setAddr(shown(active?.url ?? "")); }, [active?.url, editing]);

  const act = async (fn: () => Promise<unknown>, after = 900) => {
    if (busyRef.current) return; // double-clicks must not open/close two tabs at once
    busyRef.current = true;
    setBusy(true);
    try { await fn(); setErr(""); } catch (e) { setErr(friendlyErrorText(e, "Failed.")); }
    finally { busyRef.current = false; setBusy(false); setTimeout(() => void refresh(), after); }
  };

  const openTab = (url?: string) => act(async () => {
    const d = await call("new", url ? { url } : {});
    known.current.add(d.id);
    setActiveId(d.id);
    if (!url) setTimeout(() => input.current?.focus(), 400);
  });
  const pick = (id: string) => { setActiveId(id); void call("activate", { id }).catch(() => {}); };
  const close = (id: string) => {
    // Show (and activate) the neighbour Chrome moves to, not always the first tab:
    // otherwise the address bar described a different tab than the screen showed.
    const next = tabAfterClose(tabs, id);
    setTabs((t) => t.filter((x) => x.id !== id));
    if (id === activeId && next) { setActiveId(next); void call("activate", { id: next }).catch(() => {}); }
    void act(() => call("close", { id }), 500);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = addr.trim();
    if (!v) return;
    input.current?.blur();
    setEditing(false);
    if (!activeId) { void openTab(v); return; }
    void act(() => call("go", { id: activeId, url: v }), 1500);
  };
  const nav = (what: "back" | "forward" | "reload") => { if (activeId) void act(() => call(what, { id: activeId }), 1200); };

  async function openProfile() {
    const next = !profile;
    setProfile(next);
    setPMsg("");
    if (next && email === undefined) {
      try { setEmail((await call("account")).email ?? null); } catch { setEmail(null); }
    }
  }
  async function saveAccount() {
    const e = form.email.trim();
    if (!e || !form.password) return;
    setPBusy("save"); setPMsg("");
    try {
      await savePcCredential("google", { email: e, password: form.password });
      setEmail(e); setForm({ email: "", password: "" }); setChanging(false);
      setPMsg("Saved. The agent uses this account in every chat.");
    } catch (x) { setPMsg(friendlyErrorText(x, "Could not save.")); }
    finally { setPBusy(""); }
  }
  async function signIn() {
    setPBusy("signin"); setPMsg("");
    try {
      await call("signin");
      setPMsg("Signing in… watch the browser. If Google asks for a code, press Take control and type it.");
      setTimeout(() => void refresh(), 3000);
    } catch (x) { setPMsg(friendlyErrorText(x, "Could not sign in.")); }
    finally { setPBusy(""); }
  }

  const btn = "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40";
  const field = "w-full rounded-md border border-line bg-bg px-3 py-2 text-xs text-ink placeholder:text-faint focus:border-gold focus:outline-none";
  const initial = (agentName?.trim()[0] ?? "A").toUpperCase();

  return (
    <div className="relative shrink-0">
      <div className="flex items-end gap-1 overflow-x-auto pb-1 [scrollbar-width:none]">
        {tabs.map((t) => {
          const on = t.id === activeId;
          const host = hostOf(t.url);
          const label = isNewTab(t.url) ? "New tab" : t.title || host || t.url;
          return (
            <div
              key={t.id}
              onClick={() => pick(t.id)}
              className={`group flex h-8 min-w-[96px] max-w-[170px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg px-2.5 text-xs ${on ? "bg-panel2 text-ink" : "text-muted hover:bg-panel2/60"}`}
              title={label}
            >
              {host && !isNewTab(t.url) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`https://www.google.com/s2/favicons?domain=${host}&sz=32`} alt="" width={14} height={14} className="h-3.5 w-3.5 shrink-0 rounded-sm" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
              ) : (
                <Globe size={13} className="shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <button onClick={(e) => { e.stopPropagation(); close(t.id); }} disabled={busy} title="Close tab" className="shrink-0 rounded p-0.5 opacity-70 hover:bg-bg hover:opacity-100 disabled:opacity-30">
                <X size={12} />
              </button>
            </div>
          );
        })}
        <button onClick={() => void openTab()} disabled={busy} title="New tab" className={btn + " mb-0.5"}>
          <Plus size={16} />
        </button>
      </div>

      <div className="flex items-center gap-1 rounded-xl bg-panel2 px-1.5 py-1">
        <button onClick={() => nav("back")} disabled={!activeId || busy} title="Back" className={btn}><ArrowLeft size={15} /></button>
        <button onClick={() => nav("forward")} disabled={!activeId || busy} title="Forward" className={btn}><ArrowRight size={15} /></button>
        <button onClick={() => nav("reload")} disabled={!activeId || busy} title="Reload" className={btn}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <RotateCw size={15} />}
        </button>
        <form onSubmit={submit} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-bg px-3">
          {active?.url?.startsWith("https://") && !editing ? <Lock size={12} className="shrink-0 text-faint" /> : <Globe size={12} className="shrink-0 text-faint" />}
          <input
            ref={input}
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            onFocus={(e) => { setEditing(true); e.currentTarget.select(); }}
            onBlur={() => setEditing(false)}
            placeholder="Search or enter address"
            autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="url"
            className="h-8 min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-faint"
          />
        </form>
        <button onClick={() => void openProfile()} title={`${agentName ?? "Agent"}'s profile`} className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold text-bg ${profile ? "ring-2 ring-gold" : ""}`}>
          {initial}
        </button>
      </div>
      {paused && <p className="px-2 pt-1 text-[10px] text-muted">Browser paused · saved · no credits used. Open a tab or reload the view to wake it.</p>}
      {err && <p className="px-2 pt-1 text-[10px] text-red-300">{err}</p>}

      {profile && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setProfile(false)} />
          <div className="absolute right-0 top-full z-20 mt-1 w-[min(92vw,320px)] rounded-xl border border-line bg-panel p-3 shadow-2xl">
            <div className="mb-2 flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-sm font-semibold text-bg">{initial}</div>
              <div className="min-w-0">
                <p className="truncate text-sm text-ink">{agentName ?? "Agent"}</p>
                <p className="truncate text-[11px] text-muted">{email === undefined ? "Loading…" : email ?? "No Google account yet"}</p>
              </div>
              <button onClick={() => setProfile(false)} className="ml-auto rounded p-1 text-muted hover:bg-panel2"><X size={14} /></button>
            </div>

            {email && !changing ? (
              <div className="space-y-2">
                <button onClick={() => void signIn()} disabled={pBusy !== ""} className="flex w-full items-center justify-center gap-1.5 rounded-md bg-white py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50">
                  {pBusy === "signin" ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />} Sign in to Google here
                </button>
                <button onClick={() => setChanging(true)} className="w-full rounded-md border border-line py-2 text-xs text-ink hover:bg-panel2">Change account</button>
              </div>
            ) : (
              <div className="space-y-2">
                <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Agent's Gmail address" autoComplete="off" className={field} />
                <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Password" autoComplete="off" className={field} />
                <div className="flex gap-2">
                  {email && <button onClick={() => setChanging(false)} className="flex-1 rounded-md border border-line py-2 text-xs text-ink hover:bg-panel2">Cancel</button>}
                  <button onClick={() => void saveAccount()} disabled={!form.email.trim() || !form.password || pBusy !== ""} className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-white py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-40">
                    {pBusy === "save" && <Loader2 size={13} className="animate-spin" />} Save account
                  </button>
                </div>
                <p className="text-[10px] leading-relaxed text-faint">
                  Make a Google account for your agent once (Google needs a phone check, so it cannot be made automatically). It is saved encrypted and typed in by the server — the AI model never sees the password.
                </p>
              </div>
            )}
            {pMsg && <p className="mt-2 text-[11px] leading-relaxed text-muted">{pMsg}</p>}

            <div className="mt-3 space-y-1.5 border-t border-line pt-2">
              <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-faint"><User size={11} className="mt-0.5 shrink-0" /> Same account in every chat. Each chat keeps its own tabs, logins and files.</p>
              <label className="flex items-center gap-2 text-[11px] text-muted">
                <input type="checkbox" checked={!cleanView} onChange={(e) => onCleanView(!e.target.checked)} />
                Show Chrome&rsquo;s own bar (turn on if the page looks cut)
              </label>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
