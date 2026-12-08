"use client";
// The card drawn in the chat for an ```artifact block. While the agent is still writing it shows a live "creating" card;
// when the block is finished it shows a small live preview, and opens the full viewer on click.
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Cloud, Copy, Download, Loader2, Maximize2, Play } from "lucide-react";
import ArtifactFrame from "@/components/artifacts/ArtifactFrame";
import KindIcon from "@/components/artifacts/KindIcon";
import { KIND_LABEL, deckCount, downloadable, makeArtifact, previewMode, sandboxPlan, parseInfo, parseVideoSpec, videoSeconds, type Artifact } from "@/lib/artifacts";
import { registerArtifact, saveText, useVersions } from "@/lib/artifacts-client";
import { getActiveChat } from "@/lib/avatar-activity";
import { openArtifactDock } from "@/lib/artifact-dock";
import { useCloudRun } from "@/lib/artifact-run-client";

const W = "34rem";

function Thumb({ a, ns }: { a: Artifact; ns: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const [seen, setSeen] = useState(false);
  const portrait = a.kind === "video" && (parseVideoSpec(a.content)?.height ?? 0) > (parseVideoSpec(a.content)?.width ?? 1);
  useEffect(() => {
    const e = wrap.current; if (!e) return;
    const ro = new ResizeObserver(() => setScale(e.clientWidth / (portrait ? 720 : 1280)));
    ro.observe(e);
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(e);
    return () => { ro.disconnect(); io.disconnect(); };
  }, [portrait]);
  const w = portrait ? 720 : 1280, h = portrait ? 1280 : 720;
  return (
    <div ref={wrap} className="relative w-full overflow-hidden bg-white" style={{ height: `${Math.min(h * scale, 340)}px`, maxHeight: 340 }}>
      {seen && (
        <div style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <ArtifactFrame artifact={a} ns={ns} title={a.title} inert className="block h-full w-full" />
        </div>
      )}
      {!seen && <div className="absolute inset-0 flex items-center justify-center text-xs text-faint">Preview</div>}
    </div>
  );
}

function MarkdownTeaser({ text }: { text: string }) {
  const lines = text.split("\n").filter((l) => l.trim()).slice(0, 6).map((l) => l.replace(/^#+\s*/, "").replace(/[*_`>]/g, ""));
  return <div className="space-y-1 px-4 py-3 text-[12.5px] leading-snug text-muted">{lines.map((l, i) => <div key={i} className={i === 0 ? "font-semibold text-ink" : "truncate"}>{l}</div>)}</div>;
}

/** Called by the chat's Markdown for every ```artifact block. `closed` is false while the model is still writing it. */
function ArtifactCardInner({ info, body, closed }: { info: string; body: string; closed: boolean }) {
  const attrs = useMemo(() => parseInfo(info), [info]);
  const [salvage, setSalvage] = useState(false);
  const a = useMemo(() => (closed || salvage ? makeArtifact(attrs, body) : null), [closed, salvage, attrs, body]);
  // The fence never closed and nothing new arrives: the model's answer was cut off (it ran out of space). Say so instead of spinning forever.
  const lastLen = useRef(body.length);
  const lastAt = useRef(Date.now());
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (closed) return;
    if (body.length !== lastLen.current) { lastLen.current = body.length; lastAt.current = Date.now(); setStalled(false); }
    const t = setInterval(() => { if (Date.now() - lastAt.current > 12000) setStalled(true); }, 2000);
    return () => clearInterval(t);
  }, [closed, body.length]);
  const chat = getActiveChat() ?? "chat";
  const [copied, setCopied] = useState(false);
  // Next.js / Node / Python projects: the real site runs on the cloud computer and shows right here in the chat
  const cloudRun = useCloudRun();
  const wasLive = useRef(false);
  if (!closed) wasLive.current = true;
  const livePlan = a ? sandboxPlan(a) : null;
  const liveWeb = livePlan && livePlan.mode === "web";
  useEffect(() => {
    if (a && livePlan && wasLive.current && cloudRun.state.status === "idle") cloudRun.start({ id: a.id, files: a.files ?? [], force: false });
  }, [a?.id, a?.content]); // eslint-disable-line react-hooks/exhaustive-deps

  // register finished artifacts so later blocks with the same id show up as versions
  useEffect(() => { if (a) registerArtifact(chat, a); }, [a, chat]);
  const versions = useVersions(chat, a?.id ?? "");

  /* ---------- still being written ---------- */
  if (!a) {
    const lines = body.split("\n");
    const tail = lines.slice(-3).map((l) => l.slice(0, 90));
    const kindGuess = makeArtifact(attrs, "").kind;
    const title = attrs.title || "Creating…";
    return (
      <div className="my-2 overflow-hidden rounded-xl border border-line bg-panel" style={{ width: W, maxWidth: "100%" }}>
        <div className="flex items-center gap-3 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel2"><KindIcon kind={kindGuess} size={18} /></div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-ink">{title}</div>
            <div className="text-[11.5px] text-faint">{KIND_LABEL[kindGuess]} · writing… {body.length.toLocaleString()} characters</div>
          </div>
          {stalled ? <AlertTriangle size={16} className="text-avatar-coral" /> : <Loader2 size={16} className="animate-spin text-avatar-teal" />}
        </div>
        {stalled ? (
          <div className="border-t border-line bg-avatar-coral/10 px-4 py-3 text-[12.5px] text-ink">
            <div className="mb-2">The answer was cut off after {body.length.toLocaleString()} characters (the model ran out of space), so this is not finished.</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: getActiveChat() ?? undefined, text: `Your last artifact "${title}" was cut off at ${body.length} characters because the answer was too long. Write it again COMPLETE with the same id "${attrs.id || ""}", but compact: under 28,000 characters in total (short code, no long comments, fewer sample items, short copy). Build the core pages first.` } }))} className="rounded-md bg-avatar-teal px-3 py-1.5 text-xs font-semibold text-black hover:opacity-90">Finish it (shorter)</button>
              <button type="button" onClick={() => setSalvage(true)} className="rounded-md bg-panel2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-line">Show what is there</button>
            </div>
          </div>
        ) : (
        <div className="h-0.5 overflow-hidden bg-line"><div className="h-full w-1/3 animate-pulse rounded bg-avatar-teal" /></div>
        )}
        <pre className="m-0 max-h-[4.6rem] overflow-hidden px-4 py-2 font-mono text-[11px] leading-snug text-faint">{tail.join("\n")}</pre>
      </div>
    );
  }

  /* ---------- finished ---------- */
  const at = versions.findIndex((v) => v.content === a.content && v.title === a.title && v.kind === a.kind);
  const vn = at >= 0 ? at + 1 : versions.length || 1;
  const latest = versions.length <= 1 || at === versions.length - 1;
  const ns = `${chat}:${a.id}`;
  const sub = a.kind === "deck" ? `${deckCount(a.content)} slides` : a.kind === "video" ? (() => { const s = parseVideoSpec(a.content); return s ? `${Math.round(videoSeconds(s))} s · ${s.scenes.length} scenes` : "video"; })() : a.kind === "code" ? `${a.files?.length ?? 1} file${(a.files?.length ?? 1) > 1 ? "s" : ""}` : KIND_LABEL[a.kind];
  const pm = previewMode(a);
  const visual = pm === "frame";
  const cloud = pm === "sandbox" ? sandboxPlan(a) : null;
  const copy = async (e: React.MouseEvent) => { e.stopPropagation(); try { await navigator.clipboard.writeText(a.files && a.files.length === 1 ? a.files[0].content : a.content); setCopied(true); setTimeout(() => setCopied(false), 1300); } catch { /* blocked */ } };
  const dl = (e: React.MouseEvent) => { e.stopPropagation(); const d = downloadable(a); saveText(d.name, d.mime, d.text); };
  const openIt = (autorun = false) => openArtifactDock({ versions: versions.length ? versions : [a], start: at >= 0 ? at : Math.max(0, versions.length - 1), chatId: getActiveChat(), ns, autorun });
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-panel2 hover:text-ink";

  return (
    <>
      <div className="my-2 overflow-hidden rounded-xl border border-line bg-panel" style={{ width: W, maxWidth: "100%" }}>
        <button type="button" onClick={() => openIt()} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-panel2/50">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel2"><KindIcon kind={a.kind} size={18} /></div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-ink">{a.title}</div>
            <div className="text-[11.5px] text-faint">{sub}{versions.length > 1 ? ` · v${vn}${latest ? "" : " (earlier)"}` : ""} · tap to open</div>
          </div>
          <Maximize2 size={15} className="shrink-0 text-faint" />
        </button>
        {latest && visual && <div className="cursor-pointer border-t border-line" onClick={() => openIt()}><Thumb a={a} ns={ns} /></div>}
        {latest && a.env && a.env.length > 0 && <div className="border-t border-line bg-avatar-amber/10 px-4 py-2 text-[12px] text-ink">Add in Preview &gt; Env: <span className="font-mono">{a.env.join(", ")}</span> <span className="text-faint">(only the values, the names are ready)</span></div>}
        {latest && a.kind === "markdown" && <div className="cursor-pointer border-t border-line" onClick={() => openIt()}><MarkdownTeaser text={a.content} /></div>}
        {latest && cloud && (
          <div className="border-t border-line">
            {liveWeb && cloudRun.state.status === "ready" && cloudRun.state.url ? (
              <iframe src={cloudRun.state.url} title={a.title} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" referrerPolicy="no-referrer" className="block h-[340px] w-full border-0 bg-white" />
            ) : null}
            <div className="flex items-center gap-3 bg-panel2/40 px-4 py-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-panel">{cloudRun.state.status === "running" ? <Loader2 size={18} className="animate-spin text-avatar-teal" /> : <Cloud size={18} className="text-avatar-teal" />}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-ink">{cloud.label} · {cloudRun.state.status === "running" ? "starting in the sandbox…" : cloudRun.state.status === "ready" ? "live in the sandbox" : cloudRun.state.status === "failed" ? "could not start" : "runs in the sandbox"}</div>
                <div className="truncate text-[11.5px] text-faint">{cloudRun.state.status === "failed" ? cloudRun.state.error || "Open it to see the log." : "The real website, not a zip. Open it on the right for the full view."}</div>
              </div>
              <button type="button" onClick={(e) => { e.stopPropagation(); openIt(true); }} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-avatar-teal px-3 text-xs font-semibold text-black hover:opacity-90"><Play size={12} /> {cloudRun.state.status === "ready" ? "Open" : "Run &amp; preview"}</button>
            </div>
          </div>
        )}
        {latest && a.kind === "code" && !visual && !cloud && <pre className="m-0 max-h-24 cursor-pointer overflow-hidden border-t border-line px-4 py-2 font-mono text-[11px] leading-snug text-faint" onClick={() => openIt()}>{(a.files?.[0]?.content ?? a.content).split("\n").slice(0, 5).join("\n")}</pre>}
        {!visual && !cloud && a.kind !== "markdown" && a.kind !== "code" && (
          <div className="flex items-center gap-2 border-t border-line bg-avatar-coral/10 px-4 py-2 text-[12px] text-ink">
            <span className="min-w-0 flex-1">The preview could not be built from this {KIND_LABEL[a.kind].toLowerCase()}.</span>
            <button type="button" onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: getActiveChat() ?? undefined, text: `The ${a.kind} artifact "${a.title}" could not be previewed (its content is not valid). Rewrite it completely, correctly, and send it again as an artifact with the same id "${a.id}".` } })); }} className="shrink-0 rounded-md bg-avatar-coral/20 px-2.5 py-1 font-medium text-avatar-coral hover:bg-avatar-coral/30">Fix it</button>
          </div>
        )}
        <div className="flex items-center gap-0.5 border-t border-line px-2 py-1">
          <button type="button" onClick={() => openIt()} className={btn}>Open</button>
          <button type="button" onClick={copy} className={btn}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy"}</button>
          <button type="button" onClick={dl} className={btn}><Download size={13} />Download</button>
        </div>
      </div>
    </>
  );
}

/** One broken card must never take the whole chat down: show the raw text instead and let the rest of the chat keep working. */
class CardBoundary extends Component<{ children: ReactNode; body: string }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.error("artifact card failed", e); }
  componentDidUpdate(prev: { body: string }) { if (this.state.bad && prev.body !== this.props.body) this.setState({ bad: false }); }
  render() {
    if (!this.state.bad) return this.props.children;
    return <details className="my-2 rounded-xl border border-line bg-panel px-4 py-3 text-[12.5px] text-muted"><summary className="cursor-pointer text-ink">This artifact could not be drawn. Show the code</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-faint">{this.props.body.slice(0, 20000)}</pre></details>;
  }
}

export default function ArtifactCard(props: { info: string; body: string; closed: boolean }) {
  return <CardBoundary body={props.body}><ArtifactCardInner {...props} /></CardBoundary>;
}
