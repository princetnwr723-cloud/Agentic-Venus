"use client";
// The full artifact window (like Claude's artifact panel): Preview / Code, versions, copy, download, publish, fullscreen, "fix it".
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Check, ChevronDown, Code2, Copy, Download, Eye, Link2, Maximize2, Printer, RefreshCw, Terminal, Upload, X } from "lucide-react";
import ArtifactFrame, { type FrameHandle } from "@/components/artifacts/ArtifactFrame";
import { KIND_LABEL, buildSrcDoc, codePreview, deckCount, downloadable, type Artifact } from "@/lib/artifacts";
import { saveText, saveBlob, zipFiles } from "@/lib/artifacts-client";
import KindIcon from "@/components/artifacts/KindIcon";

const Markdown = dynamic(() => import("@/components/Markdown"), { ssr: false });

const iconBtn = "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-panel2 hover:text-ink disabled:opacity-40";

function CodeView({ artifact }: { artifact: Artifact }) {
  const files = useMemo(() => artifact.files && artifact.files.length ? artifact.files : [{ path: artifact.kind === "html" || artifact.kind === "deck" ? "index.html" : artifact.kind === "react" ? "App.jsx" : artifact.kind === "video" ? "video.json" : artifact.kind === "svg" ? "image.svg" : artifact.kind === "mermaid" ? "diagram.mmd" : "document.md", content: artifact.content }], [artifact]);
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [artifact.id, artifact.content]);
  const f = files[Math.min(at, files.length - 1)];
  const lines = f.content.split("\n");
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {files.length > 1 && (
        <div className="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
          {files.map((x, i) => (
            <button key={x.path} type="button" onClick={() => setAt(i)} className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[11.5px] ${i === at ? "bg-panel2 text-ink" : "text-muted hover:text-ink"}`}>{x.path}</button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <pre className="m-0 min-w-max p-3 font-mono text-[12.5px] leading-[1.55] text-ink">
          {lines.map((l, i) => (
            <div key={i} className="flex"><span className="mr-4 w-9 shrink-0 select-none text-right text-faint">{i + 1}</span><span className="whitespace-pre">{l || " "}</span></div>
          ))}
        </pre>
      </div>
    </div>
  );
}

export default function ArtifactViewer({ versions, start, chatId, ns, onClose }: { versions: Artifact[]; start: number; chatId: string | null; ns: string; onClose: () => void }) {
  const [vi, setVi] = useState(Math.min(Math.max(0, start), versions.length - 1));
  const a = versions[Math.min(vi, versions.length - 1)];
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [err, setErr] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const [pub, setPub] = useState<{ url: string; busy: boolean; msg: string }>({ url: "", busy: false, msg: "" });
  const [slide, setSlide] = useState<{ i: number; n: number } | null>(null);
  const frame = useRef<FrameHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  const hasView = a.kind === "markdown" || buildSrcDoc(a) !== null;

  useEffect(() => { setErr(""); setLogs([]); setSlide(null); setPub((p) => ({ ...p, url: "", msg: "" })); }, [a.content, a.id]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.fullscreenElement) onClose(); };
    window.addEventListener("keydown", h);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [onClose]);

  const fullscreen = () => { const e = box.current; if (!e) return; if (document.fullscreenElement) void document.exitFullscreen(); else void e.requestFullscreen?.().catch(() => undefined); };
  const copy = async () => { try { await navigator.clipboard.writeText(a.files && a.files.length === 1 ? a.files[0].content : a.content); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* clipboard blocked */ } };
  const download = () => { const d = downloadable(a); saveText(d.name, d.mime, d.text); setMenu(false); };
  const zip = () => { if (a.files) saveBlob(`${a.id || "project"}.zip`, zipFiles(a.files)); setMenu(false); };
  const print = () => { frame.current?.post({ t: "print" }); setMenu(false); };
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
  const canRun = a.kind === "code" && a.files && codePreview(a.files) !== null;
  const heading = a.kind === "deck" ? `${KIND_LABEL.deck}${slide ? ` · ${slide.i + 1}/${slide.n}` : ` · ${deckCount(a.content)} slides`}` : KIND_LABEL[a.kind];

  return (
    <div className="fixed inset-0 z-[90] flex items-stretch justify-center bg-black/70 backdrop-blur-sm md:p-5" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="flex h-full w-full max-w-[1500px] flex-col overflow-hidden bg-bg md:rounded-2xl md:border md:border-line md:shadow-2xl">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-2.5 py-2">
          <button type="button" onClick={onClose} aria-label="Close" className={iconBtn}><X size={17} /></button>
          <KindIcon kind={a.kind} size={16} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold text-ink">{a.title}</div>
            <div className="truncate text-[11px] text-faint">{heading}</div>
          </div>
          {versions.length > 1 && (
            <div className="relative">
              <select value={vi} onChange={(e) => setVi(Number(e.target.value))} aria-label="Version" className="h-8 appearance-none rounded-lg border border-line bg-panel pl-2.5 pr-7 text-xs text-ink outline-none">
                {versions.map((_, i) => <option key={i} value={i}>{`v${i + 1}${i === versions.length - 1 ? " (latest)" : ""}`}</option>)}
              </select>
              <ChevronDown size={12} className="pointer-events-none absolute right-2 top-2.5 text-faint" />
            </div>
          )}
          <div className="hidden rounded-lg bg-panel p-0.5 sm:flex">
            <button type="button" onClick={() => setTab("preview")} className={`${iconBtn} ${tab === "preview" ? "!bg-panel2 !text-ink" : ""}`} disabled={!hasView}><Eye size={14} /> Preview</button>
            <button type="button" onClick={() => setTab("code")} className={`${iconBtn} ${tab === "code" ? "!bg-panel2 !text-ink" : ""}`}><Code2 size={14} /> Code</button>
          </div>
          <button type="button" onClick={() => setTab(tab === "code" ? "preview" : "code")} className={`${iconBtn} sm:hidden`} aria-label="Toggle code">{tab === "code" ? <Eye size={16} /> : <Code2 size={16} />}</button>
          <button type="button" onClick={copy} className={iconBtn} aria-label="Copy">{copied ? <Check size={15} /> : <Copy size={15} />}<span className="hidden lg:inline">{copied ? "Copied" : "Copy"}</span></button>
          <div className="relative">
            <button type="button" onClick={() => setMenu((m) => !m)} className={iconBtn} aria-label="Download"><Download size={15} /><span className="hidden lg:inline">Download</span></button>
            {menu && (
              <div className="absolute right-0 top-9 z-10 w-52 overflow-hidden rounded-xl border border-line bg-panel text-[13px] shadow-xl">
                <button type="button" onClick={download} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">{a.kind === "code" ? "This file" : a.kind === "markdown" ? "Markdown (.md)" : a.kind === "svg" ? "SVG image" : "Standalone .html file"}</button>
                {a.kind === "code" && a.files && a.files.length > 0 && <button type="button" onClick={zip} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">Whole project (.zip)</button>}
                {(isDeck || a.kind === "html" || a.kind === "react") && <button type="button" onClick={print} className="block w-full px-3 py-2 text-left text-ink hover:bg-panel2">{isDeck ? "PDF (print all slides)" : "Print / save as PDF"}</button>}
                {a.kind === "video" && <div className="px-3 py-2 text-[11.5px] text-faint">Video: press “Export” under the player to save the MP4.</div>}
              </div>
            )}
          </div>
          <button type="button" onClick={publish} disabled={pub.busy} className={`${iconBtn} !bg-avatar-teal/15 !text-avatar-teal hover:!bg-avatar-teal/25`}><Upload size={14} /><span className="hidden sm:inline">{pub.busy ? "Publishing…" : "Publish"}</span></button>
          {(isDeck || a.kind === "video" || a.kind === "html" || a.kind === "react") && <button type="button" onClick={fullscreen} className={iconBtn} aria-label="Fullscreen"><Maximize2 size={15} /></button>}
        </div>

        {(pub.url || pub.msg) && (
          <div className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-xs">
            <Link2 size={13} className="shrink-0 text-avatar-teal" />
            {pub.url ? <a href={pub.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-avatar-teal underline">{pub.url}</a> : <span className="min-w-0 flex-1 truncate text-avatar-coral">{pub.msg}</span>}
            {pub.url && pub.msg && <span className="text-faint">{pub.msg}</span>}
            <button type="button" onClick={() => setPub({ url: "", busy: false, msg: "" })} className="text-faint hover:text-ink" aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
        {!hasView && a.kind !== "code" && (
          <div className="flex shrink-0 items-center gap-2 border-b border-avatar-coral/30 bg-avatar-coral/10 px-3 py-1.5 text-xs text-ink">
            <AlertTriangle size={14} className="shrink-0 text-avatar-coral" />
            <span className="min-w-0 flex-1">The preview could not be built from this {KIND_LABEL[a.kind].toLowerCase()}.</span>
            <button type="button" onClick={() => { setErr("the preview could not be built; the content is not valid " + a.kind); window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: chatId ?? undefined, text: `The ${a.kind} artifact "${a.title}" could not be previewed (its content is not valid). Rewrite it completely, correctly, and send it again as an artifact with the same id "${a.id}".` } })); onClose(); }} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
          </div>
        )}
        {err && tab === "preview" && (
          <div className="flex shrink-0 items-center gap-2 border-b border-avatar-coral/30 bg-avatar-coral/10 px-3 py-1.5 text-xs text-ink">
            <AlertTriangle size={14} className="shrink-0 text-avatar-coral" />
            <span className="min-w-0 flex-1 truncate">{err}</span>
            <button type="button" onClick={fix} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
          </div>
        )}

        <div className="relative min-h-0 flex-1">
          {tab === "code" || !hasView ? (
            <CodeView artifact={a} />
          ) : a.kind === "markdown" ? (
            <div className="h-full overflow-auto"><div className="mx-auto max-w-3xl px-5 py-6 text-[15px] leading-relaxed text-ink"><Markdown text={a.content} /></div></div>
          ) : (
            <ArtifactFrame
              key={`${a.id}:${vi}`}
              ref={frame}
              artifact={a}
              ns={ns}
              title={a.title}
              className="h-full w-full"
              events={{
                onError: (m) => setErr(m),
                onLog: (l, m) => setLogs((x) => [...x.slice(-80), `${l === "error" ? "✖ " : ""}${m}`]),
                onFullscreen: fullscreen,
                onSlide: (i, n) => setSlide({ i, n }),
              }}
            />
          )}
          {tab === "preview" && hasView && (
            <div className="pointer-events-none absolute bottom-3 right-3 flex gap-2">
              {canRun && <button type="button" onClick={() => frame.current?.reload()} className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs text-white backdrop-blur hover:bg-black/75"><RefreshCw size={13} /> Run again</button>}
              {logs.length > 0 && <button type="button" onClick={() => setShowLogs((s) => !s)} className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs text-white backdrop-blur hover:bg-black/75"><Terminal size={13} /> Console {logs.length}</button>}
            </div>
          )}
          {showLogs && logs.length > 0 && tab === "preview" && (
            <div className="absolute inset-x-0 bottom-0 max-h-[38%] overflow-auto border-t border-line bg-bg/95 p-2 font-mono text-[11.5px] text-ink backdrop-blur">
              {logs.map((l, i) => <div key={i} className={l.startsWith("✖") ? "text-avatar-coral" : ""}>{l}</div>)}
            </div>
          )}
        </div>
        {isDeck && tab === "preview" && (
          <div className="flex shrink-0 items-center justify-between border-t border-line px-3 py-1.5 text-[11px] text-faint">
            <span>← → or swipe to change slides · F for fullscreen</span>
            <button type="button" onClick={print} className="inline-flex items-center gap-1 hover:text-ink"><Printer size={12} /> PDF</button>
          </div>
        )}
      </div>
    </div>
  );
}
