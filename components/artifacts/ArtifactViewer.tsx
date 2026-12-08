"use client";
// The full artifact window (like Claude's artifact panel): Preview / Code, versions, copy, download, publish, fullscreen, "fix it".
//  Preview: pages, apps and multi-file projects run in the sandboxed frame; Next.js / Node / Python / Go ... run on a cloud computer
//  (SandboxPreview); videos play with scene strip and export MP4 (instant in the browser, or HD with the voice-over on the cloud computer).
//  Under every preview a run bar shows what is running and how far it is (components/artifacts/RunBar.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Check, ChevronDown, Code2, Copy, Download, Eye, Film, BarChart3, KeyRound, Link2, Maximize2, MoreHorizontal, Minimize2, Presentation, Printer, Settings, Upload, X } from "lucide-react";
import ArtifactFrame, { type FrameHandle } from "@/components/artifacts/ArtifactFrame";
import SandboxPreview from "@/components/artifacts/SandboxPreview";
import VideoRenderPanel from "@/components/artifacts/VideoRenderPanel";
import FileTree from "@/components/artifacts/FileTree";
import { BrowserBar } from "@/components/artifacts/RunBar";
import { KIND_LABEL, codePreview, deckCount, downloadable, envNames, previewMode, resolvePagePath, sandboxPlan, type Artifact, type EnvValues, type PreviewMode } from "@/lib/artifacts";
import { loadEnv, saveEnv } from "@/lib/artifact-env-client";
import EnvPanel from "@/components/artifacts/EnvPanel";
import { saveText, saveBlob, zipFiles } from "@/lib/artifacts-client";
import { useCloudRun } from "@/lib/artifact-run-client";
import KindIcon from "@/components/artifacts/KindIcon";
import { type Device } from "@/components/artifacts/RunBar";
import SitePanel, { type SiteTab } from "@/components/artifacts/SitePanel";

const Markdown = dynamic(() => import("@/components/Markdown"), { ssr: false });

const iconBtn = "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-panel2 hover:text-ink disabled:opacity-40";

function CodeView({ artifact }: { artifact: Artifact }) {
  const files = useMemo(() => artifact.files && artifact.files.length ? artifact.files : [{ path: artifact.kind === "html" || artifact.kind === "deck" ? "index.html" : artifact.kind === "react" ? "App.jsx" : artifact.kind === "video" ? "video.json" : artifact.kind === "svg" ? "image.svg" : artifact.kind === "mermaid" ? "diagram.mmd" : "document.md", content: artifact.content }], [artifact]);
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [artifact.id, artifact.content]);
  const f = files[Math.min(at, files.length - 1)];
  const lines = f.content.split("\n");
  return (
    <div className="flex h-full min-h-0 bg-bg">
      {files.length > 1 && <div className="hidden sm:block"><FileTree files={files} active={f.path} onPick={(p) => setAt(Math.max(0, files.findIndex((x) => x.path === p)))} /></div>}
      <div className="flex min-w-0 flex-1 flex-col">
        {files.length > 1 && (
          <div className="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5 sm:hidden">
            {files.map((x, i) => (
              <button key={x.path} type="button" onClick={() => setAt(i)} className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[11.5px] ${i === at ? "bg-panel2 text-ink" : "text-muted hover:text-ink"}`}>{x.path}</button>
            ))}
          </div>
        )}
        {files.length > 1 && <div className="hidden shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 font-mono text-[11.5px] text-muted sm:flex"><span className="text-ink">{f.path}</span><span className="text-faint">{lines.length} lines · {files.length} files</span></div>}
        <div className="min-h-0 flex-1 overflow-auto">
          <pre className="m-0 min-w-max p-3 font-mono text-[12.5px] leading-[1.55] text-ink">
            {lines.map((l, i) => (
              <div key={i} className="flex"><span className="mr-4 w-9 shrink-0 select-none text-right text-faint">{i + 1}</span><span className="whitespace-pre">{l || " "}</span></div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}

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
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [err, setErr] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState(false); // fills the whole window (and the browser's own full screen where it exists)
  const [pub, setPub] = useState<{ url: string; busy: boolean; msg: string }>({ url: "", busy: false, msg: "" });
  const [site, setSite] = useState<SiteTab | null>(null);
  const [envOpen, setEnvOpen] = useState(false);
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
  const frame = useRef<FrameHandle>(null);
  const box = useRef<HTMLDivElement>(null);

  const m0 = previewMode(a);
  const plan = useMemo(() => sandboxPlan(a, force), [a, force]);
  const mode: PreviewMode = plan ? "sandbox" : m0 === "sandbox" ? "none" : m0;
  const canForce = a.kind === "code" && m0 === "frame" && !force && sandboxPlan(a, true) !== null;
  const hasView = mode !== "none";
  const info = useMemo(() => (a.kind === "code" && mode === "frame" ? codePreview(a.files ?? [], { entry }) : null), [a, mode, entry]);

  useEffect(() => { setErr(""); setLogs([]); setSlide(null); setTitles([]); setEntry(undefined); setForce(false); setHd(false); cloud.reset(); videoRun.reset(); setPub((p) => ({ ...p, url: "", msg: "" })); }, [a.content, a.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      if (menu || more) { setMenu(false); setMore(false); return; }
      if (expanded) setExpanded(false); else onClose();
    };
    window.addEventListener("keydown", h);
    const prev = document.body.style.overflow; if (!docked || expanded) document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [onClose, docked, expanded, menu, more]);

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
    if (expanded || document.fullscreenElement) { setExpanded(false); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); return; }
    setExpanded(true);
    void e.requestFullscreen?.().catch(() => undefined);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(a.files && a.files.length === 1 ? a.files[0].content : a.content); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* clipboard blocked */ } };
  const download = () => { const d = downloadable(a); saveText(d.name, d.mime, d.text); setMenu(false); };
  const zip = () => { if (a.files) saveBlob(`${a.id || "project"}.zip`, zipFiles(a.files)); setMenu(false); };
  const print = () => { frame.current?.post({ t: "print" }); setMenu(false); };
  const quickMp4 = () => { frame.current?.post({ t: "export" }); setMenu(false); };
  const hdMp4 = () => { setHd(true); setMenu(false); };
  const fix = () => {
    window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: chatId ?? undefined, text: `The artifact "${a.title}" shows this error: ${err}\nFix it and send the complete updated artifact (same id "${a.id}").` } }));
    onClose();
  };
  async function publish() {
    setPub({ url: "", busy: true, msg: "" });
    try {
      const res = await fetch("/api/artifacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "publish", chatId, artifact: a }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || `Publish failed (HTTP ${res.status}).`);
      const url = `${window.location.origin}${d.path}`;
      setPub({ url, busy: false, msg: "" });
      try { await navigator.clipboard.writeText(url); setPub({ url, busy: false, msg: "Link copied" }); } catch { /* shown below */ }
    } catch (e) { setPub({ url: "", busy: false, msg: e instanceof Error ? e.message : "Publish failed." }); }
  }

  const isDeck = a.kind === "deck";
  const isVideo = a.kind === "video";
  const heading = isDeck ? `${KIND_LABEL.deck}${slide ? ` · ${slide.i + 1}/${slide.n}` : ` · ${deckCount(a.content)} slides`}` : mode === "sandbox" && plan ? `${KIND_LABEL[a.kind]} · ${plan.label}` : KIND_LABEL[a.kind];
  const showBar = mode === "frame" && (a.kind === "html" || a.kind === "react" || a.kind === "code");
  const barSub = a.kind === "code" ? (info?.how === "run" ? "Console run in the browser" : `${info?.entry ?? "index.html"} in the browser`) : a.kind === "react" ? "React app in the browser" : "Page in the browser";

  const shell = expanded
    ? "mv-art-full fixed inset-0 z-[120] flex items-stretch bg-bg"
    : docked
      ? "mv-art-dock fixed inset-0 z-[90] flex items-stretch bg-bg md:static md:inset-auto md:z-auto md:h-full md:w-[clamp(420px,48vw,860px)] md:shrink-0 md:border-l md:border-line"
      : "fixed inset-0 z-[90] flex items-stretch justify-center bg-black/70 backdrop-blur-sm md:p-5";
  const inner = docked || expanded
    ? "flex h-full w-full flex-col overflow-hidden bg-bg"
    : "flex h-full w-full max-w-[1500px] flex-col overflow-hidden bg-bg md:rounded-2xl md:border md:border-line md:shadow-2xl";
  const canFull = isDeck || isVideo || a.kind === "html" || a.kind === "react" || (a.kind === "code" && mode === "frame");
  const lbl = expanded ? "inline" : "hidden"; // button words show only when there is room (expanded); otherwise icons only, so nothing is squeezed
  const itemCls = "flex w-full items-center gap-2 px-3 py-2 text-left text-ink hover:bg-panel2";

  return (
    <div className={shell} onMouseDown={docked || expanded ? undefined : (e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={inner}>
        {(menu || more) && <div className="fixed inset-0 z-40" onClick={() => { setMenu(false); setMore(false); }} aria-hidden="true" />}
        {/* the toolbar wraps onto a second line when it is narrow: buttons never sit on top of each other */}
        <div className="relative z-50 flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line px-2.5 py-2">
          <button type="button" onClick={onClose} aria-label="Close" className={iconBtn}><X size={17} /></button>
          <span className="shrink-0"><KindIcon kind={a.kind} size={16} /></span>
          <div className="min-w-[7rem] flex-1 basis-[9rem]">
            <div className="truncate text-[13.5px] font-semibold text-ink">{a.title}</div>
            <div className="truncate text-[11px] text-faint">{heading}</div>
          </div>
          <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
            {versions.length > 1 && (
              <div className="relative shrink-0">
                <select value={vi} onChange={(e) => setVi(Number(e.target.value))} aria-label="Version" className="h-8 appearance-none rounded-lg border border-line bg-panel pl-2.5 pr-7 text-xs text-ink outline-none">
                  {versions.map((_, i) => <option key={i} value={i}>{`v${i + 1}${i === versions.length - 1 ? " (latest)" : ""}`}</option>)}
                </select>
                <ChevronDown size={12} className="pointer-events-none absolute right-2 top-2.5 text-faint" />
              </div>
            )}
            <div className="flex shrink-0 rounded-lg bg-panel p-0.5">
              <button type="button" onClick={() => setTab("preview")} className={`${iconBtn} ${tab === "preview" ? "!bg-panel2 !text-ink" : ""}`} disabled={!hasView} aria-label="Preview"><Eye size={14} /><span className={lbl}>Preview</span></button>
              <button type="button" onClick={() => setTab("code")} className={`${iconBtn} ${tab === "code" ? "!bg-panel2 !text-ink" : ""}`} aria-label="Code"><Code2 size={14} /><span className={lbl}>Code</span>{a.files && a.files.length > 1 ? <span className="rounded bg-bg px-1 text-[10px] text-faint">{a.files.length}</span> : null}</button>
            </div>
            <button type="button" onClick={copy} className={iconBtn} aria-label="Copy">{copied ? <Check size={15} /> : <Copy size={15} />}<span className={lbl}>{copied ? "Copied" : "Copy"}</span></button>
            <div className="relative shrink-0">
              <button type="button" onClick={() => { setMore(false); setMenu((m) => !m); }} className={iconBtn} aria-label="Download" aria-expanded={menu}><Download size={15} /><span className={lbl}>Download</span></button>
              {menu && (
                <div className="absolute right-0 top-9 z-50 w-64 max-w-[85vw] overflow-hidden rounded-xl border border-line bg-panel text-[13px] shadow-xl">
                  {isVideo ? (
                    <>
                      <button type="button" onClick={quickMp4} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">MP4 · quick, in the browser<span className="block text-[11px] text-faint">Frame by frame with the music</span></button>
                      <button type="button" onClick={hdMp4} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">MP4 · HD in the cloud computer<span className="block text-[11px] text-faint">With the narration voice</span></button>
                    </>
                  ) : (
                    <button type="button" onClick={download} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">{a.kind === "code" ? "This file" : a.kind === "markdown" ? "Markdown (.md)" : a.kind === "svg" ? "SVG image" : "Standalone .html file"}</button>
                  )}
                  {a.kind === "code" && a.files && a.files.length > 0 && <button type="button" onClick={zip} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">Whole project (.zip)</button>}
                  {(isDeck || a.kind === "html" || a.kind === "react") && <button type="button" onClick={print} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">{isDeck ? "PDF (print all slides)" : "Print / save as PDF"}</button>}
                </div>
              )}
            </div>
            <div className="relative shrink-0">
              <button type="button" onClick={() => { setMenu(false); setMore((m) => !m); }} className={`${iconBtn} relative`} aria-label="More" aria-expanded={more} title="More: Env keys, analytics, settings"><MoreHorizontal size={16} />{missingEnv > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-avatar-coral px-1 text-[10px] font-bold text-black">{missingEnv}</span>}</button>
              {more && (
                <div className="absolute right-0 top-9 z-50 w-56 max-w-[85vw] overflow-hidden rounded-xl border border-line bg-panel text-[13px] shadow-xl">
                  {(a.kind === "html" || a.kind === "react") && <button type="button" onClick={() => { setMore(false); setSite(null); setEnvOpen((o) => !o); }} className={itemCls}><KeyRound size={14} className="shrink-0" /><span className="flex-1">Env keys</span>{missingEnv > 0 && <span className="rounded-full bg-avatar-coral px-1.5 text-[10px] font-bold text-black">{missingEnv}</span>}</button>}
                  <button type="button" onClick={() => { setMore(false); setEnvOpen(false); setSite("analytics"); }} className={itemCls}><BarChart3 size={14} className="shrink-0" />Website analytics</button>
                  <button type="button" onClick={() => { setMore(false); setEnvOpen(false); setSite("settings"); }} className={itemCls}><Settings size={14} className="shrink-0" />Website settings</button>
                </div>
              )}
            </div>
            <button type="button" onClick={() => { setMenu(false); setMore(false); setEnvOpen(false); setSite("publish"); }} className={`${iconBtn} !bg-avatar-teal/15 !text-avatar-teal hover:!bg-avatar-teal/25`} aria-label="Publish"><Upload size={14} /><span className={lbl}>Publish</span></button>
            {canFull && <button type="button" onClick={fullscreen} className={iconBtn} aria-label={expanded ? "Exit full screen" : "Full screen"} title={expanded ? "Exit full screen (Esc)" : "Full screen"}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}<span className={lbl}>{expanded ? "Exit" : "Full screen"}</span></button>}
          </div>
        </div>

        {(pub.url || pub.msg) && (
          <div className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-xs">
            <Link2 size={13} className="shrink-0 text-avatar-teal" />
            {pub.url ? <a href={pub.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-avatar-teal underline">{pub.url}</a> : <span className="min-w-0 flex-1 truncate text-avatar-coral">{pub.msg}</span>}
            {pub.url && pub.msg && <span className="text-faint">{pub.msg}</span>}
            <button type="button" onClick={() => setPub({ url: "", busy: false, msg: "" })} className="text-faint hover:text-ink" aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
        {missingEnv > 0 && tab === "preview" && !envOpen && (
          <div className="flex shrink-0 items-center gap-2 border-b border-avatar-amber/30 bg-avatar-amber/10 px-3 py-1.5 text-xs text-ink">
            <KeyRound size={14} className="shrink-0 text-avatar-amber" />
            <span className="min-w-0 flex-1 truncate">This website needs {missingEnv === 1 ? "a key" : `${missingEnv} keys`}: <span className="font-mono">{needed.filter((n) => !(env[n] ?? "").trim()).join(", ")}</span></span>
            <button type="button" onClick={() => { setSite(null); setEnvOpen(true); }} className="shrink-0 rounded-md bg-panel2 px-2.5 py-1 font-medium text-ink hover:bg-line">Add in Env</button>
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
        {err && tab === "preview" && mode === "frame" && (
          <div className="flex shrink-0 items-center gap-2 border-b border-avatar-coral/30 bg-avatar-coral/10 px-3 py-1.5 text-xs text-ink">
            <AlertTriangle size={14} className="shrink-0 text-avatar-coral" />
            <span className="min-w-0 flex-1 truncate">{err}</span>
            {canForce && <button type="button" onClick={() => { setForce(true); setErr(""); }} className="shrink-0 rounded-md bg-panel2 px-2.5 py-1 font-medium text-ink hover:bg-line">Try in sandbox</button>}
            <button type="button" onClick={fix} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
          </div>
        )}

        <div className="relative flex min-h-0 flex-1">
          {tab === "code" || !hasView ? (
            <div className="min-h-0 min-w-0 flex-1"><CodeView artifact={a} /></div>
          ) : mode === "markdown" ? (
            <div className="h-full min-w-0 flex-1 overflow-auto"><div className="mx-auto max-w-3xl px-5 py-6 text-[15px] leading-relaxed text-ink"><Markdown text={a.content} /></div></div>
          ) : mode === "sandbox" && plan && (plan.mode === "web" || plan.mode === "cli") ? (
            <div className="min-h-0 min-w-0 flex-1"><SandboxPreview wide={expanded} plan={plan} state={cloud.state} onRun={runCloud} onStop={() => void cloud.stop()} autorun={autorun} /></div>
          ) : (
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
                    onReload={() => { setErr(""); setLogs([]); frame.current?.reload(); }}
                    onSandbox={canForce ? () => setForce(true) : undefined}
                    device={device}
                    onDevice={isDeck || isVideo || mode !== "frame" ? undefined : setDevice}
                    pages={info?.pages}
                    page={entry ?? info?.entry}
                    onPage={(p) => { setErr(""); setLogs([]); setEntry(p); }}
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
          )}
          {envOpen && !site && <EnvPanel names={needed} values={env} onSave={saveKeys} onClose={() => setEnvOpen(false)} />}
          {site && <SitePanel key={a.id} artifact={a} chatId={chatId} tab={site} onClose={() => setSite(null)} />}
          {hd && isVideo && <VideoRenderPanel title={a.title} state={videoRun.state} onRender={renderVideo} onStop={() => void videoRun.stop()} onClose={() => setHd(false)} autorun />}
        </div>
      </div>
    </div>
  );
}
