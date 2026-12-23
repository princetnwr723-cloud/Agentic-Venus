"use client";
// The full artifact window, built like Lovable's: a top bar (Share, Publish), the tabs Preview / Files / Code / More,
// and under Preview the device switch, refresh, page picker and full screen.
//  Preview: pages, apps and multi-file projects run in the sandboxed frame; Next.js / Node / Python / Go ... run on a cloud computer
//           (SandboxPreview); videos play with scene strip and export MP4. A run bar under the preview shows what is running (RunBar.tsx).
//  Files:   the files of the project, downloadable.   Code: file list with search + coloured, read-only code.
//  More:    Analytics, Database (connect Supabase), Domains (custom domain, Pro), Env keys, Security, Settings.
//  Share:   preview link.   Publish: the website on <name>.agenticvnus.xyz with a security check.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Check, ChevronDown, Code2, Copy, Download, FileText, Film, Globe, KeyRound, Layers, Maximize2, Minimize2, Monitor, MoreHorizontal, Presentation, Printer, RefreshCw, Search, Smartphone, Tablet, Upload, UserPlus, X, Zap } from "lucide-react";
import ArtifactFrame, { type FrameHandle } from "@/components/artifacts/ArtifactFrame";
import SandboxPreview from "@/components/artifacts/SandboxPreview";
import VideoRenderPanel from "@/components/artifacts/VideoRenderPanel";
import { BrowserBar, type Device } from "@/components/artifacts/RunBar";
import { KIND_LABEL, codePreview, deckCount, downloadable, envNames, previewMode, resolvePagePath, sandboxPlan, type Artifact, type EnvValues, type PreviewMode } from "@/lib/artifacts";
import { loadEnv, saveEnv } from "@/lib/artifact-env-client";
import { saveText, saveBlob, zipFiles } from "@/lib/artifacts-client";
import { useCloudRun } from "@/lib/artifact-run-client";
import KindIcon from "@/components/artifacts/KindIcon";
import CodePanel from "@/components/artifacts/CodePanel";
import FilesPanel from "@/components/artifacts/FilesPanel";
import MoreHub, { type MoreTab } from "@/components/artifacts/MoreHub";
import { PublishPopover, SharePopover, type ShareLink } from "@/components/artifacts/PublishPanels";
import { useSite } from "@/components/artifacts/useSite";
import { friendlyErrorText } from "@/lib/friendly-error";

const Markdown = dynamic(() => import("@/components/Markdown"), { ssr: false });

type Tab = "preview" | "files" | "code" | "more";
type Pop = null | "device" | "page" | "share" | "publish" | "menu";
const round = "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-panel text-ink transition hover:bg-panel2 disabled:opacity-40";
const tool = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-panel2 hover:text-ink disabled:opacity-40";
const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-ink hover:bg-panel2";
const DEV = { desktop: [Monitor, "Desktop"], tablet: [Tablet, "Tablet"], phone: [Smartphone, "Phone"] } as const;

/** The slide list beside a presentation: one row per slide with its title. */
function SlideList({ titles, at, onPick }: { titles: string[]; at: number; onPick: (i: number) => void }) {
  return (
    <div className="hidden h-full w-48 shrink-0 overflow-auto border-r border-line bg-panel/40 p-1.5 lg:block">
      {titles.map((t, i) => (
        <button key={i} type="button" onClick={() => onPick(i)} className={`mb-1 flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] leading-snug ${i === at ? "bg-panel2 text-ink" : "text-muted hover:bg-panel2/60 hover:text-ink"}`}>
          <span className="mt-px w-4 shrink-0 text-right font-mono text-[10.5px] text-faint">{i + 1}</span>
          <span className="line-clamp-2">{t}</span>
        </button>
      ))}
    </div>
  );
}

export default function ArtifactViewer({ versions, start, chatId, ns, onClose, autorun, docked }: { versions: Artifact[]; start: number; chatId: string | null; ns: string; onClose: () => void; autorun?: boolean; docked?: boolean }) {
  const [vi, setVi] = useState(Math.min(Math.max(0, start), versions.length - 1));
  const a = versions[Math.min(vi, versions.length - 1)];
  const [tab, setTab] = useState<Tab>("preview");
  const [moreTab, setMoreTab] = useState<MoreTab>("analytics");
  const [pop, setPop] = useState<Pop>(null);
  const [pageQ, setPageQ] = useState("");
  const [err, setErr] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false); // fills the whole window (and the browser's own full screen where it exists)
  const [share, setShare] = useState<ShareLink>({ url: "", busy: false, msg: "" });
  const [env, setEnv] = useState<EnvValues>(() => loadEnv(ns));
  useEffect(() => { setEnv(loadEnv(ns)); }, [ns]);
  const needed = useMemo(() => envNames(a.content, a.env ?? []), [a.content, a.env]);
  const missingEnv = needed.filter((n) => !(env[n] ?? "").trim()).length;
  const hasEnv = Object.keys(env).length > 0;
  const saveKeys = useCallback((v: EnvValues) => { setEnv(saveEnv(ns, v)); setErr(""); setLogs([]); }, [ns]);
  const [device, setDevice] = useState<Device>("desktop");
  const [slide, setSlide] = useState<{ i: number; n: number } | null>(null);
  const [titles, setTitles] = useState<string[]>([]);
  const [entry, setEntry] = useState<string | undefined>(undefined);
  const [force, setForce] = useState(false);
  const [hd, setHd] = useState(false);
  const cloud = useCloudRun();
  const videoRun = useCloudRun();
  const site = useSite(a, chatId);
  const frame = useRef<FrameHandle>(null);
  const box = useRef<HTMLDivElement>(null);

  const m0 = previewMode(a);
  const plan = useMemo(() => sandboxPlan(a, force), [a, force]);
  const mode: PreviewMode = plan ? "sandbox" : m0 === "sandbox" ? "none" : m0;
  const canForce = a.kind === "code" && m0 === "frame" && !force && sandboxPlan(a, true) !== null;
  const hasView = mode !== "none";
  const info = useMemo(() => (a.kind === "code" && mode === "frame" ? codePreview(a.files ?? [], { entry }) : null), [a, mode, entry]);

  useEffect(() => { setErr(""); setLogs([]); setSlide(null); setTitles([]); setEntry(undefined); setForce(false); setHd(false); cloud.reset(); videoRun.reset(); setShare((p) => ({ ...p, url: "", msg: "" })); }, [a.content, a.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      if (pop) { setPop(null); return; }
      if (expanded) setExpanded(false); else onClose();
    };
    window.addEventListener("keydown", h);
    const prev = document.body.style.overflow; if (!docked || expanded) document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [onClose, docked, expanded, pop]);

  // the page lets the toasts and other floating things know how wide the docked artifact panel is, so nothing sits on top of it
  useEffect(() => {
    if (!docked || expanded) return;
    document.body.dataset.artDock = "1";
    return () => { delete document.body.dataset.artDock; };
  }, [docked, expanded]);

  // leaving the browser's full screen (Esc) also leaves the expanded view
  useEffect(() => {
    const h = () => { if (!document.fullscreenElement) setExpanded(false); };
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  const runCloud = useCallback(() => { cloud.start({ id: a.id, files: a.files ?? [], force }); }, [cloud, a.id, a.files, force]);
  const renderVideo = useCallback(() => { videoRun.render({ id: a.id, content: a.content }); }, [videoRun, a.id, a.content]);
  const onNavigate = useCallback((path: string) => {
    const target = resolvePagePath(a.files ?? [], entry ?? info?.entry ?? "", path);
    if (target) { setErr(""); setLogs([]); setEntry(target); }
  }, [a.files, entry, info]);

  // Full screen: the artifact fills the whole window (works everywhere) and also asks the browser for its real full screen
  const fullscreen = () => {
    const e = box.current; if (!e) return;
    setPop(null);
    if (expanded || document.fullscreenElement) { setExpanded(false); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); return; }
    setExpanded(true);
    void e.requestFullscreen?.().catch(() => undefined);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(a.files && a.files.length === 1 ? a.files[0].content : a.content); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* clipboard blocked */ } setPop(null); };
  const download = () => { const d = downloadable(a); saveText(d.name, d.mime, d.text); setPop(null); };
  const zip = () => { if (a.files) saveBlob(`${a.id || "project"}.zip`, zipFiles(a.files)); setPop(null); };
  const print = () => { frame.current?.post({ t: "print" }); setPop(null); };
  const quickMp4 = () => { frame.current?.post({ t: "export" }); setPop(null); };
  const hdMp4 = () => { setHd(true); setPop(null); };
  const refresh = () => { setErr(""); setLogs([]); setPop(null); if (mode === "sandbox" && plan) runCloud(); else frame.current?.reload(); };
  const openMore = (t: MoreTab) => { setPop(null); setMoreTab(t); setTab("more"); };
  const upgrade = () => { setPop(null); window.open("/choose-plan", "_blank", "noopener"); };
  const fix = () => {
    window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: chatId ?? undefined, text: `The artifact "${a.title}" shows this error: ${err}\nFix it and send the complete updated artifact (same id "${a.id}").` } }));
    onClose();
  };
  async function createShareLink() {
    setShare({ url: "", busy: true, msg: "" });
    try {
      const res = await fetch("/api/artifacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "publish", chatId, artifact: a }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || `Sharing failed (HTTP ${res.status}).`);
      const url = `${window.location.origin}${d.path}`;
      setShare({ url, busy: false, msg: "" });
      try { await navigator.clipboard.writeText(url); } catch { /* shown in the window */ }
    } catch (e) { setShare({ url: "", busy: false, msg: friendlyErrorText(e, "Sharing failed.") }); }
  }

  const isDeck = a.kind === "deck";
  const isVideo = a.kind === "video";
  const heading = isDeck ? `${KIND_LABEL.deck}${slide ? ` · ${slide.i + 1}/${slide.n}` : ` · ${deckCount(a.content)} slides`}` : mode === "sandbox" && plan ? `${KIND_LABEL[a.kind]} · ${plan.label}` : KIND_LABEL[a.kind];
  const showBar = mode === "frame" && (a.kind === "html" || a.kind === "react" || a.kind === "code");
  const barSub = a.kind === "code" ? (info?.how === "run" ? "Console run in the browser" : `${info?.entry ?? "index.html"} in the browser`) : a.kind === "react" ? "React app in the browser" : "Page in the browser";
  const canFull = isDeck || isVideo || a.kind === "html" || a.kind === "react" || (a.kind === "code" && mode === "frame");
  const canDevice = !(isDeck || isVideo) && mode === "frame";
  const curPage = entry ?? info?.entry ?? "";
  const pageList = useMemo(() => (info?.pages && info.pages.length > 1 ? info.pages.map((p) => ({ value: p, label: p === info.entry ? "Homepage" : p })) : [{ value: "", label: "Homepage" }]), [info]);
  const pageShown = pageList.find((p) => p.value === curPage)?.label ?? (curPage || "Homepage");
  const pagesFiltered = pageList.filter((p) => !pageQ.trim() || p.label.toLowerCase().includes(pageQ.trim().toLowerCase()) || p.value.toLowerCase().includes(pageQ.trim().toLowerCase()));
  const DevIcon = DEV[device][0];

  const shell = expanded
    ? "mv-art-full fixed inset-0 z-[120] flex items-stretch bg-bg"
    : docked
      ? "mv-art-dock fixed inset-0 z-[90] flex items-stretch bg-bg xl:static xl:inset-auto xl:z-auto xl:h-full xl:w-[clamp(420px,42vw,calc(100vw-816px))] xl:shrink-0 xl:border-l xl:border-line"
      : "fixed inset-0 z-[90] flex items-stretch justify-center bg-black/70 backdrop-blur-sm md:p-5";
  const inner = docked || expanded
    ? "flex h-full w-full flex-col overflow-hidden bg-bg"
    : "flex h-full w-full max-w-[1500px] flex-col overflow-hidden bg-bg md:rounded-2xl md:border md:border-line md:shadow-2xl";

  const tabs: Array<[Tab, string, typeof Globe]> = [["preview", "Preview", Globe], ["files", "Files", FileText], ["code", "Code", Code2], ["more", "More", Layers]];

  const previewBody = () => {
    if (!hasView) return <div className="min-h-0 min-w-0 flex-1"><CodePanel artifact={a} /></div>;
    if (mode === "markdown") return <div className="h-full min-w-0 flex-1 overflow-auto"><div className="mx-auto max-w-3xl px-5 py-6 text-[15px] leading-relaxed text-ink"><Markdown text={a.content} /></div></div>;
    if (mode === "sandbox" && plan && (plan.mode === "web" || plan.mode === "cli")) return <div className="min-h-0 min-w-0 flex-1"><SandboxPreview wide={expanded} plan={plan} state={cloud.state} onRun={runCloud} onStop={() => void cloud.stop()} autorun={autorun} /></div>;
    return (
      <>
        {isDeck && titles.length > 1 && <SlideList titles={titles} at={slide?.i ?? 0} onPick={(i) => frame.current?.post({ t: "goto", i })} />}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={`relative min-h-0 flex-1 ${device !== "desktop" ? "flex items-stretch justify-center overflow-auto bg-panel2/40 py-3" : ""}`}>
            <div className={device === "desktop" ? "absolute inset-0" : "relative h-full"} style={{ width: device === "phone" ? "390px" : device === "tablet" ? "820px" : "100%", maxWidth: "100%", boxShadow: device === "desktop" ? undefined : "0 0 0 1px rgba(255,255,255,.08), 0 20px 60px rgba(0,0,0,.45)", borderRadius: device === "desktop" ? 0 : 14, overflow: "hidden" }}>
              <ArtifactFrame
                key={`${a.id}:${vi}:${entry ?? ""}`}
                ref={frame}
                artifact={a}
                env={hasEnv ? env : undefined}
                ns={ns}
                entry={entry}
                title={a.title}
                className="h-full w-full"
                events={{
                  onError: (m) => setErr(m),
                  onLog: (l, m) => setLogs((x) => [...x.slice(-80), `${l === "error" ? "✖ " : ""}${m}`]),
                  onFullscreen: fullscreen,
                  onSlide: (i, n) => setSlide({ i, n }),
                  onSlides: setTitles,
                  onNavigate: onNavigate,
                }}
              />
            </div>
            {showLogs && logs.length > 0 && (
              <div className="absolute inset-x-0 bottom-0 max-h-[38%] overflow-auto border-t border-line bg-bg/95 p-2 font-mono text-[11.5px] text-ink backdrop-blur">
                {logs.map((l, i) => <div key={i} className={l.startsWith("✖") ? "text-avatar-coral" : ""}>{l}</div>)}
              </div>
            )}
          </div>
          {showBar && (
            <BrowserBar
              wide={expanded}
              sub={barSub}
              files={a.files?.length}
              errors={err ? 1 : 0}
              logs={logs.length}
              onConsole={() => setShowLogs((s) => !s)}
              onSandbox={canForce ? () => setForce(true) : undefined}
            />
          )}
          {isDeck && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px] text-faint">
              <span className="inline-flex items-center gap-1.5"><Presentation size={12} /> ← → or swipe to change slides · F for fullscreen</span>
              <button type="button" onClick={print} className="inline-flex items-center gap-1 hover:text-ink"><Printer size={12} /> PDF</button>
            </div>
          )}
          {isVideo && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px] text-faint">
              <span className="inline-flex items-center gap-1.5"><Film size={12} /> Export MP4 under the player is instant. HD adds the narration voice.</span>
              <button type="button" onClick={hdMp4} className="inline-flex items-center gap-1 rounded-md bg-avatar-teal/15 px-2 py-1 font-medium text-avatar-teal hover:bg-avatar-teal/25"><Film size={12} /> HD MP4 in the cloud</button>
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <div className={shell} onMouseDown={docked || expanded ? undefined : (e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={inner}>
        {pop && <div className="fixed inset-0 z-40" onClick={() => setPop(null)} aria-hidden="true" />}

        {/* top bar: name, upgrade, share, publish (above the row below, so its menu is never covered) */}
        <div className="relative z-[60] flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5">
          <button type="button" onClick={onClose} aria-label="Close" className={tool}><X size={18} /></button>
          <span className="shrink-0"><KindIcon kind={a.kind} size={16} /></span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-ink">{a.title}</div>
            <div className="truncate text-[11px] text-faint">{heading}</div>
          </div>
          {versions.length > 1 && (
            <div className="relative shrink-0">
              <select value={vi} onChange={(e) => setVi(Number(e.target.value))} aria-label="Version" className="h-9 appearance-none rounded-full border border-line bg-panel pl-3 pr-7 text-xs text-ink outline-none">
                {versions.map((_, i) => <option key={i} value={i}>{`v${i + 1}${i === versions.length - 1 ? " (latest)" : ""}`}</option>)}
              </select>
              <ChevronDown size={12} className="pointer-events-none absolute right-2.5 top-3 text-faint" />
            </div>
          )}
          {!site.pro && !site.loading && <button type="button" onClick={upgrade} aria-label="Upgrade to Pro" title="Upgrade to Pro: custom domain and more" className={`${round} !border-transparent !bg-[#8b5cf6] !text-white hover:!opacity-90`}><Zap size={18} fill="currentColor" /></button>}
          <button type="button" onClick={() => setPop(pop === "share" ? null : "share")} aria-label="Share project" className={`${round} ${pop === "share" ? "!bg-panel2" : ""}`}><UserPlus size={17} /></button>
          <button type="button" onClick={() => setPop(pop === "publish" ? null : "publish")} aria-label="Publish" title={site.site ? "Live. Update or open the website" : "Publish"} className={`${round} relative !border-transparent !bg-[#2f5bff] !text-white hover:!opacity-90`}><Upload size={17} />{site.site && <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#2f5bff] bg-avatar-sage" />}</button>
          <div className="relative shrink-0">
            <button type="button" onClick={() => setPop(pop === "menu" ? null : "menu")} aria-label="More actions" aria-expanded={pop === "menu"} className={tool}><MoreHorizontal size={18} /></button>
            {pop === "menu" && (
              <div className="absolute right-0 top-10 z-50 w-64 max-w-[85vw] overflow-hidden rounded-2xl border border-line bg-panel py-1 shadow-xl">
                <button type="button" onClick={copy} className={item}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}</button>
                {isVideo ? (
                  <>
                    <button type="button" onClick={quickMp4} className={item}><Download size={15} /><span>MP4 · quick, in the browser<span className="block text-[11px] text-faint">Frame by frame with the music</span></span></button>
                    <button type="button" onClick={hdMp4} className={item}><Download size={15} /><span>MP4 · HD in the cloud computer<span className="block text-[11px] text-faint">With the narration voice</span></span></button>
                  </>
                ) : (
                  <button type="button" onClick={download} className={item}><Download size={15} />{a.kind === "code" ? "Download this file" : a.kind === "markdown" ? "Markdown (.md)" : a.kind === "svg" ? "SVG image" : "Standalone .html file"}</button>
                )}
                {a.kind === "code" && a.files && a.files.length > 0 && <button type="button" onClick={zip} className={item}><Download size={15} />Whole project (.zip)</button>}
                {(isDeck || a.kind === "html" || a.kind === "react") && <button type="button" onClick={print} className={item}><Printer size={15} />{isDeck ? "PDF (print all slides)" : "Print / save as PDF"}</button>}
                {needed.length > 0 && <button type="button" onClick={() => openMore("env")} className={item}><KeyRound size={15} /><span className="flex-1">Env keys</span>{missingEnv > 0 && <span className="rounded-full bg-avatar-coral px-1.5 text-[10px] font-bold text-black">{missingEnv}</span>}</button>}
                {canFull && <button type="button" onClick={fullscreen} className={item}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}{expanded ? "Exit full screen" : "Full screen"}</button>}
              </div>
            )}
          </div>
        </div>

        {/* tabs + preview tools */}
        <div className="relative z-50 flex shrink-0 flex-wrap items-center gap-2 px-2.5 py-2.5">
          <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-panel p-1">
            {tabs.map(([k, label, Icon]) => {
              const on = tab === k;
              return (
                <button key={k} type="button" onClick={() => { setPop(null); setTab(k); }} aria-label={label} aria-pressed={on} className={`relative inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-[13.5px] font-medium transition ${on ? "bg-avatar-sky/15 px-3.5 text-avatar-sky ring-1 ring-avatar-sky/50" : "w-9 text-muted hover:text-ink"}`}>
                  <Icon size={17} />{on && <span>{label}</span>}
                  {k === "more" && !on && missingEnv > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-avatar-coral px-1 text-[10px] font-bold text-black">{missingEnv}</span>}
                  {k === "code" && !on && a.files && a.files.length > 1 && <span className="absolute -right-1 -top-1 rounded-full bg-panel2 px-1 text-[9.5px] text-faint">{a.files.length}</span>}
                </button>
              );
            })}
          </div>
          {tab === "preview" && (
            <div className="relative flex h-11 min-w-0 flex-1 basis-[15rem] items-center gap-0.5 rounded-2xl border border-line bg-panel px-1">
              {canDevice && (
                <button type="button" onClick={() => setPop(pop === "device" ? null : "device")} aria-label="Device size" aria-expanded={pop === "device"} className="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-xl px-2 text-muted hover:bg-panel2 hover:text-ink"><DevIcon size={17} /><ChevronDown size={11} /></button>
              )}
              <button type="button" onClick={refresh} aria-label="Refresh preview" className={tool}><RefreshCw size={16} /></button>
              <button type="button" onClick={() => { setPageQ(""); setPop(pop === "page" ? null : "page"); }} aria-label="Page" aria-expanded={pop === "page"} className="inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-[14px] font-medium text-ink hover:bg-panel2"><span className="truncate">{pageShown}</span><ChevronDown size={13} className="shrink-0 text-muted" /></button>
              {canFull && <button type="button" onClick={fullscreen} aria-label={expanded ? "Exit full screen" : "Full screen"} title={expanded ? "Exit full screen (Esc)" : "Full screen"} className={tool}>{expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>}

              {pop === "device" && (
                <div className="absolute left-0 top-12 z-50 w-44 overflow-hidden rounded-2xl border border-line bg-panel py-1 shadow-xl">
                  {(Object.keys(DEV) as Device[]).map((d) => { const [I, l] = DEV[d]; return <button key={d} type="button" onClick={() => { setDevice(d); setPop(null); }} className={item}><I size={15} /><span className="flex-1">{l}</span>{device === d && <Check size={14} />}</button>; })}
                </div>
              )}
              {pop === "page" && (
                <div className="absolute left-0 right-0 top-12 z-50 overflow-hidden rounded-2xl border border-line bg-panel shadow-xl">
                  <label className="flex items-center gap-2 border-b border-line px-3.5 py-3 text-muted"><Search size={16} /><input autoFocus value={pageQ} onChange={(e) => setPageQ(e.target.value)} placeholder="Search pages" className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint" />{pageQ && <button type="button" onClick={() => setPageQ("")} aria-label="Clear"><X size={14} /></button>}</label>
                  <div className="max-h-64 overflow-auto p-1.5">
                    {pagesFiltered.length ? pagesFiltered.map((p) => (
                      <button key={p.value || "/"} type="button" onClick={() => { setPop(null); if (p.value !== curPage && p.value) { setErr(""); setLogs([]); setEntry(p.value); } }} className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[14px] text-ink hover:bg-panel2 ${p.value === curPage ? "bg-panel2" : ""}`}>
                        {p.value === curPage ? <Check size={15} /> : <span className="w-[15px]" />}<span className="min-w-0 flex-1 truncate">{p.label}</span>
                      </button>
                    )) : <div className="px-3 py-3 text-[13px] text-faint">No page matches.</div>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* the window of the tab */}
        <div className="relative z-0 mx-2.5 mb-2.5 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-bg">
          {tab === "preview" && (
            <>
              {missingEnv > 0 && (
                <div className="flex shrink-0 items-center gap-2 border-b border-avatar-amber/30 bg-avatar-amber/10 px-3 py-1.5 text-xs text-ink">
                  <KeyRound size={14} className="shrink-0 text-avatar-amber" />
                  <span className="min-w-0 flex-1 truncate">This website needs {missingEnv === 1 ? "a key" : `${missingEnv} keys`}: <span className="font-mono">{needed.filter((n) => !(env[n] ?? "").trim()).join(", ")}</span></span>
                  <button type="button" onClick={() => openMore("env")} className="shrink-0 rounded-md bg-panel2 px-2.5 py-1 font-medium text-ink hover:bg-line">Add in Env</button>
                </div>
              )}
              {!hasView && a.kind !== "code" && (
                <div className="flex shrink-0 items-center gap-2 border-b border-avatar-coral/30 bg-avatar-coral/10 px-3 py-1.5 text-xs text-ink">
                  <AlertTriangle size={14} className="shrink-0 text-avatar-coral" />
                  <span className="min-w-0 flex-1">The preview could not be built from this {KIND_LABEL[a.kind].toLowerCase()}.</span>
                  <button type="button" onClick={() => { setErr("the preview could not be built; the content is not valid " + a.kind); window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: chatId ?? undefined, text: `The ${a.kind} artifact "${a.title}" could not be previewed (its content is not valid). Rewrite it completely, correctly, and send it again as an artifact with the same id "${a.id}".` } })); onClose(); }} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
                </div>
              )}
              {!hasView && a.kind === "code" && (
                <div className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-xs text-muted">
                  <Code2 size={14} className="shrink-0" />
                  <span className="min-w-0 flex-1">There is nothing to run in these files. They are shown as code.</span>
                </div>
              )}
              {err && mode === "frame" && (
                <div className="flex shrink-0 items-center gap-2 border-b border-avatar-coral/30 bg-avatar-coral/10 px-3 py-1.5 text-xs text-ink">
                  <AlertTriangle size={14} className="shrink-0 text-avatar-coral" />
                  <span className="min-w-0 flex-1 truncate">{err}</span>
                  {canForce && <button type="button" onClick={() => { setForce(true); setErr(""); }} className="shrink-0 rounded-md bg-panel2 px-2.5 py-1 font-medium text-ink hover:bg-line">Try in sandbox</button>}
                  <button type="button" onClick={fix} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
                </div>
              )}
              <div className="relative flex min-h-0 flex-1">
                {previewBody()}
                {hd && isVideo && <VideoRenderPanel title={a.title} state={videoRun.state} onRender={renderVideo} onStop={() => void videoRun.stop()} onClose={() => setHd(false)} autorun />}
              </div>
            </>
          )}
          {tab === "files" && <FilesPanel artifact={a} onOpen={() => setTab("code")} />}
          {tab === "code" && <CodePanel artifact={a} />}
          {tab === "more" && <MoreHub artifact={a} site={site} tab={moreTab} onTab={setMoreTab} env={env} needed={needed} onEnv={saveKeys} onPublish={() => setPop("publish")} onUpgrade={upgrade} />}

          {pop === "share" && <SharePopover artifact={a} site={site} link={share} onCreate={() => void createShareLink()} onClose={() => setPop(null)} />}
          {pop === "publish" && <PublishPopover artifact={a} site={site} env={env} onOpenMore={openMore} onUpgrade={upgrade} />}
        </div>
      </div>
    </div>
  );
}
