"use client";

// The "Apps" button of the chat header opens this: every app Venus made for the owner (one per chat) with its details, the public link,
// its numbers (visits, orders, money: as far as the plan goes), the live app itself, and every website published on our address with its visits and data. Full screen sheet on a phone, a centred window on a computer.
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { ArrowLeft, Check, Code2, Copy, ExternalLink, Globe, LayoutDashboard, Loader2, MessageSquare, RefreshCw, X } from "lucide-react";
import VAppCard from "@/components/rich/VAppCard";
import AppWorkspace from "@/components/apps/AppWorkspace";
import { db } from "@/lib/firebase";
import type { AppsTarget } from "@/lib/open-apps";
import AppInsights from "@/components/sites/AppInsights";
import SiteDetail from "@/components/sites/SiteDetail";
import { sitesApi, type SiteView, type TierInfo } from "@/components/sites/api";
import { useAuth } from "@/lib/auth-context";
import { chatOfProject, getActiveProjectId, listAllCodeProjects, watchCodeProject, type CodeProject } from "@/lib/code-store";
import type { AppSummary } from "@/lib/vapp-server";

const ago = (ms: number) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return !ms ? "—" : s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const KIND: Record<string, string> = { restaurant: "Restaurant", salon: "Salon", shop: "Shop", freelancer: "Freelancer", gym: "Gym", personal: "Personal", custom: "Custom" };
const PUB: Record<string, string> = { order: "QR ordering", booking: "Online booking", lead: "Enquiry form" };

export default function VAppsPanel({ open, onClose, currentChatId, target }: { open: boolean; onClose: () => void; currentChatId?: string | null; target?: AppsTarget | null }) {
  const { user } = useAuth();
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [codeApps, setCodeApps] = useState<CodeProject[]>([]), [selCode, setSelCode] = useState<string | null>(null), [selChat, setSelChat] = useState<string | null>(null), [selProj, setSelProj] = useState<CodeProject | null>(null);
  const [sites, setSites] = useState<SiteView[]>([]), [selSite, setSelSite] = useState<string | null>(null), [siteInfo, setSiteInfo] = useState<{ enabled: boolean; domain: string; tier: TierInfo | null }>({ enabled: false, domain: "", tier: null });
  const [err, setErr] = useState(""), [sel, setSel] = useState<string | null>(null), [copied, setCopied] = useState(""), [spin, setSpin] = useState(false);

  const load = useCallback(async () => {
    setErr(""); setSpin(true);
    if (user) listAllCodeProjects(user.uid).then(setCodeApps).catch(() => setCodeApps([]));
    sitesApi<{ sites: SiteView[]; enabled: boolean; domain: string; tier: TierInfo }>({ action: "list" })
      .then((r) => { setSites(r.sites); setSiteInfo({ enabled: r.enabled, domain: r.domain, tier: r.tier }); })
      .catch(() => setSites([]));
    try {
      const res = await fetch("/api/vapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "list" }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || `Could not load your apps (HTTP ${res.status}).`);
      setApps(Array.isArray(d.apps) ? d.apps : []);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load your apps."); }
    finally { setTimeout(() => setSpin(false), 300); }
  }, [user]);

  useEffect(() => { if (open) { setSel(null); setSelCode(null); setSelChat(null); setSelSite(null); setApps(null); void load(); } }, [open, load]);

  // Asked to open one app (a build just started, or the owner tapped "Open in Apps"): go straight to its studio.
  useEffect(() => {
    if (!open || !target?.chatId || !user) return;
    let off = false;
    (async () => {
      const pid = target.projectId || (await getActiveProjectId(user.uid, target.chatId as string).catch(() => null)) || (target.chatId as string);
      if (off) return;
      setSel(null); setSelSite(null); setSelChat(target.chatId as string); setSelCode(pid);
    })();
    return () => { off = true; };
  }, [open, target, user]);

  // the agent may start or switch to another app of this chat while it works: follow it
  useEffect(() => {
    if (!open || !user || !selChat) return;
    return onSnapshot(doc(db, "users", user.uid, "chats", selChat), (s) => {
      const v = (s.data() as { codeWs?: string | null } | undefined)?.codeWs;
      if (v) setSelCode((cur) => (cur && chatOfProject(cur) === selChat ? String(v) : cur));
    }, () => {});
  }, [open, user, selChat]);

  // the open app: its name and whether it is building right now
  useEffect(() => {
    setSelProj(null);
    if (!open || !user || !selCode) return;
    return watchCodeProject(user.uid, selCode, setSelProj);
  }, [open, user, selCode]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { if (selSite) setSelSite(null); else if (selCode) { setSelCode(null); setSelChat(null); void load(); } else if (sel) setSel(null); else onClose(); } };
    window.addEventListener("keydown", k);
    const o = document.body.style.overflow; if (!selCode) document.body.style.overflow = "hidden"; // an open app is docked beside the chat: the chat stays scrollable
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = o; };
  }, [open, sel, selCode, selSite, onClose, load]);

  if (!open || typeof document === "undefined") return null;
  const picked = apps?.find((a) => a.appId === sel) ?? null;
  const pickedCode: CodeProject | null = selCode ? (selProj ?? codeApps.find((p) => p.id === selCode) ?? ({ id: selCode, chatId: chatOfProject(selCode), name: "Your app", createdAt: 0, updatedAt: 0, ctx: "", log: [] } as CodeProject)) : null;
  const pickedSite = sites.find((x) => x.slug === selSite) ?? null;
  const docked = Boolean(pickedCode); // an app that is open sits beside the chat on desktop (like an artifact); lists stay a centred card
  const link = (a: AppSummary) => `${window.location.origin}/a/${a.slug}`;
  const copy = async (t: string, k: string) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 1500); } catch { /* clipboard blocked: the link is shown anyway */ } };
  const goChat = (a: AppSummary) => { if (!a.chatId || a.chatId === currentChatId) { onClose(); return; } window.location.assign(`/dashboard?chat=${encodeURIComponent(a.chatId)}`); };
  const btn = "inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-line bg-panel2 px-3.5 text-[13px] font-medium text-ink transition hover:bg-panel active:opacity-70";

  return createPortal(
    <div className={`fixed inset-0 z-[80] ${docked ? "md:pointer-events-none" : ""}`} role="dialog" aria-modal={!docked} aria-label="Your apps">
      <div className={`absolute inset-0 bg-black/55 backdrop-blur-[2px] ${docked ? "md:hidden" : ""}`} onClick={onClose} />
      <div className={`absolute inset-x-0 bottom-0 top-[max(2rem,var(--sat))] flex flex-col overflow-hidden rounded-t-3xl border border-line bg-bg shadow-2xl ${docked
        ? "md:pointer-events-auto md:inset-y-0 md:left-auto md:right-0 md:top-0 md:w-[min(56vw,860px)] md:rounded-none md:rounded-l-3xl md:border-r-0"
        : "md:inset-auto md:left-1/2 md:top-1/2 md:h-[min(86dvh,760px)] md:w-[min(900px,94vw)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-3xl"}`}>
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-3 sm:px-4">
          {picked || pickedCode || pickedSite ? (
            <button type="button" onClick={() => { const wasCode = Boolean(selCode); setSel(null); setSelCode(null); setSelChat(null); setSelSite(null); if (wasCode) void load(); }} aria-label="Back to all apps" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink hover:bg-panel2"><ArrowLeft size={20} /></button>
          ) : <span className="flex h-10 w-10 shrink-0 items-center justify-center text-muted"><LayoutDashboard size={20} /></span>}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold text-ink">{pickedSite ? pickedSite.title : pickedCode ? pickedCode.name : picked ? picked.title : "Your apps"}</div>
            <div className="truncate text-[11px] text-faint">{pickedSite ? `Website · ${pickedSite.url.replace(/^https?:\/\//, "")}` : pickedCode ? (pickedCode.running ? "Building… live" : `App · updated ${ago(pickedCode.updatedAt)}`) : picked ? `${KIND[picked.kind] ?? "App"} · ${picked.records} records` : apps ? `${apps.length} app${apps.length === 1 ? "" : "s"} · one per chat` : "Everything Venus built for you: apps, websites, dashboards"}</div>
          </div>
          {!picked && !pickedCode && !pickedSite && <button type="button" onClick={() => void load()} aria-label="Refresh" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2"><RefreshCw size={17} className={spin ? "animate-spin" : ""} /></button>}
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink"><X size={20} /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-4">
          {err && <div className="rounded-xl border border-line bg-panel p-4 text-sm text-avatar-coral">{err}</div>}
          {!err && apps === null && <div className="flex h-48 items-center justify-center text-sm text-faint"><span className="animate-pulse">Loading your apps…</span></div>}

          {!err && !pickedCode && !pickedSite && apps && apps.length === 0 && codeApps.length === 0 && sites.length === 0 && (
            <div className="mx-auto mt-8 max-w-sm rounded-2xl border border-line bg-panel p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-panel2 text-muted"><LayoutDashboard size={22} /></div>
              <div className="mt-3 text-[15px] font-semibold text-ink">No app yet</div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">Open a chat and say what you want, for example “ek landing page bana do” or “mera restaurant hai, dashboard bana do”. It is built right here and opens when it is finished.</p>
            </div>
          )}

          {/* a website published on our own address: its visits, its data, its backend */}
          {pickedSite && <SiteDetail key={pickedSite.slug} site={pickedSite} onChanged={() => void load()} onGone={() => { setSelSite(null); void load(); }} />}

          {/* an app Venus builds in chat: watch it being built, then it opens and runs here */}
          {pickedCode && (
            <div className="space-y-2">
              {pickedCode.running && <div className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-[12px] text-muted"><Loader2 size={14} className="animate-spin" />Venus is building this app. It opens here by itself when it is finished.</div>}
              <AppWorkspace key={pickedCode.id} chatId={pickedCode.chatId || chatOfProject(pickedCode.id)} projectId={pickedCode.id} />
            </div>
          )}

          {/* one app: details + the live app */}
          {picked && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-line bg-panel p-3.5">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px] sm:grid-cols-4">
                  {[["Records", String(picked.records)], ["Version", `v${picked.version}`], ["Updated", ago(picked.updatedAt)], ["Created", day(picked.createdAt)]].map(([k, v]) => (
                    <div key={k} className="min-w-0"><div className="text-faint">{k}</div><div className="truncate text-[14px] font-semibold tabular-nums text-ink">{v}</div></div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {picked.collections.map((c) => <span key={c.key} className="rounded-full bg-panel2 px-2.5 py-1 text-[11px] text-muted">{c.label} · {c.fields} fields</span>)}
                </div>
                <div className="mt-2 text-[12px] text-faint">Pages: {picked.pages.join(" · ") || "—"}</div>
                {picked.publicKind && picked.slug && (
                  <div className="mt-3 rounded-xl border border-line bg-bg p-3">
                    <div className="text-[12px] font-semibold text-ink">{PUB[picked.publicKind]} is live{picked.tables ? ` · ${picked.tables} tables` : ""}{picked.upi ? " · UPI payment on" : ""}</div>
                    <div className="mt-1 break-all text-[12px] text-muted">{link(picked)}</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className={btn} onClick={() => copy(link(picked), picked.appId)}>{copied === picked.appId ? <Check size={14} /> : <Copy size={14} />}{copied === picked.appId ? "Copied" : "Copy link"}</button>
                      <a className={btn} href={link(picked)} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />Open page</a>
                    </div>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btn} onClick={() => goChat(picked)}><MessageSquare size={14} />{picked.chatId && picked.chatId === currentChatId ? "Back to this chat" : "Go to its chat"}</button>
                </div>
              </div>
              <AppInsights appId={picked.appId} rev={picked.updatedAt} />
              <VAppCard code={JSON.stringify({ app: picked.appId })} fallback={<div className="p-4 text-sm text-muted">This app could not be drawn.</div>} />
            </div>
          )}

          {/* websites on our own address */}
          {!picked && !pickedCode && !pickedSite && sites.length > 0 && (
            <div className="mb-4">
              <div className="mb-2 flex items-center gap-1.5 px-1 text-[12px] font-semibold text-muted"><Globe size={14} />Websites <span className="font-normal text-faint">· {sites.length}{siteInfo.tier ? ` of ${siteInfo.tier.sites} on your plan` : ""}</span></div>
              <ul className="grid gap-3 md:grid-cols-2">
                {sites.map((x) => (
                  <li key={x.slug}>
                    <div className="flex h-full flex-col rounded-2xl border border-line bg-panel p-3.5">
                      <button type="button" onClick={() => setSelSite(x.slug)} className="flex items-center gap-3 text-left">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-panel2 text-muted"><Globe size={20} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold text-ink">{x.title}</span>
                          <span className="block truncate text-[12px] text-faint">{x.url.replace(/^https?:\/\//, "")}</span>
                        </span>
                      </button>
                      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                        <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">{x.files} files</span>
                        <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">v{x.version}</span>
                        <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">{x.backend.mode === "supabase" ? "Own Supabase" : `${x.rows} message${x.rows === 1 ? "" : "s"}`}</span>
                        {x.suspended && <span className="rounded-full bg-red-950/50 px-2.5 py-1 font-medium text-red-300">Suspended</span>}
                      </div>
                      <div className="mt-3 flex gap-2">
                        <button type="button" className={btn + " flex-1"} onClick={() => setSelSite(x.slug)}>Visits &amp; data</button>
                        <a className={btn} href={x.url} target="_blank" rel="noopener noreferrer" aria-label="Open the website"><ExternalLink size={14} /></a>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* apps built in chat: one tap on Open and they run */}
          {!picked && !pickedCode && !pickedSite && codeApps.length > 0 && (
            <div className="mb-4">
              <div className="mb-2 flex items-center gap-1.5 px-1 text-[12px] font-semibold text-muted"><Code2 size={14} />Apps &amp; websites built in chat</div>
              <ul className="grid gap-3 md:grid-cols-2">
                {codeApps.map((p) => (
                  <li key={p.id}>
                    <div className="flex h-full items-center gap-3 rounded-2xl border border-line bg-panel p-3.5">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-panel2 text-muted"><Code2 size={20} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{p.name}</span>
                        <span className="block truncate text-[12px] text-faint">{p.running ? "Building… · " : ""}Updated {ago(p.updatedAt)}{chatOfProject(p.id) === currentChatId ? " · This chat" : ""}</span>
                      </span>
                      <button type="button" className={btn} onClick={() => { setSelChat(p.chatId || chatOfProject(p.id)); setSelCode(p.id); }}>Open</button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* all apps */}
          {!picked && !pickedCode && !pickedSite && apps && apps.length > 0 && (
            <ul className="grid gap-3 md:grid-cols-2">
              {apps.map((a) => (
                <li key={a.appId}>
                  <div className="flex h-full flex-col rounded-2xl border border-line bg-panel p-3.5">
                    <button type="button" onClick={() => setSel(a.appId)} className="flex items-center gap-3 text-left">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl" style={{ background: a.accent + "26" }}>{a.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{a.title}</span>
                        <span className="block truncate text-[12px] text-faint">{KIND[a.kind] ?? "App"} · updated {ago(a.updatedAt)}</span>
                      </span>
                    </button>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">{a.records} records</span>
                      <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">{a.pages.length} pages</span>
                      <span className="rounded-full bg-panel2 px-2.5 py-1 text-muted">v{a.version}</span>
                      {a.publicKind && a.slug && <span className="rounded-full px-2.5 py-1 font-medium" style={{ background: a.accent + "26", color: a.accent }}>{PUB[a.publicKind]} live</span>}
                      {a.chatId === currentChatId && <span className="rounded-full bg-gold/15 px-2.5 py-1 font-medium text-gold">This chat</span>}
                    </div>
                    <div className="mt-2 truncate text-[12px] text-faint">{a.collections.map((c) => c.label).join(" · ")}</div>
                    <div className="mt-3 flex gap-2">
                      <button type="button" className={btn + " flex-1"} onClick={() => setSel(a.appId)}>Open</button>
                      <button type="button" className={btn} onClick={() => goChat(a)} aria-label="Go to its chat"><MessageSquare size={14} /></button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
