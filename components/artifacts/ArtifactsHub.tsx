"use client";
// More → Artifacts: every website, app, presentation, video and document made in ANY chat, in one gallery.
// Tap a card to open it in the side window (the chat it came from opens with it). Published websites are listed on top.
import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, Globe, MessageSquare, Search, Sparkles, X } from "lucide-react";
import KindIcon from "@/components/artifacts/KindIcon";
import { siteApi, type Site } from "@/components/artifacts/useSite";
import { openArtifactDock } from "@/lib/artifact-dock";
import { collectArtifacts, type ChatArtifact } from "@/lib/all-artifacts";
import { KIND_LABEL, type ArtifactKind } from "@/lib/artifacts";
import type { Chat } from "@/lib/chats";

type Filter = "all" | "sites" | "slides" | "video" | "docs" | "code";
const FILTERS: Array<[Filter, string, ArtifactKind[]]> = [
  ["all", "All", []],
  ["sites", "Websites & apps", ["html", "react"]],
  ["slides", "Slides", ["deck"]],
  ["video", "Videos", ["video"]],
  ["docs", "Documents", ["markdown", "mermaid", "svg"]],
  ["code", "Code", ["code"]],
];

function ago(at: number): string {
  if (!at) return "";
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  if (m < 60 * 24 * 14) return `${Math.floor(m / 1440)} d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A still picture of a web page: the page runs in a sandbox with no scripts, scaled down to the card. */
function Thumb({ item }: { item: ChatArtifact }) {
  const a = item.artifact;
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const canShow = a.kind === "html" && a.content.length < 250_000;
  return (
    <div ref={box} className="vw-thumb">
      {canShow && seen ? (
        <iframe title={a.title} sandbox="" loading="lazy" srcDoc={a.content} tabIndex={-1} aria-hidden="true" />
      ) : (
        <div className="vw-thumb-icon"><KindIcon kind={a.kind} size={34} /></div>
      )}
    </div>
  );
}

export default function ArtifactsHub({ open, onClose, chats, onOpenChat }: {
  open: boolean;
  onClose: () => void;
  chats: Chat[];
  /** switch to this chat (the side window opens on top of it) */
  onOpenChat: (chatId: string) => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sites, setSites] = useState<Site[]>([]);
  const [domain, setDomain] = useState("");

  const all = useMemo(() => (open ? collectArtifacts(chats) : []), [open, chats]);

  // published websites of this account (all chats)
  useEffect(() => {
    if (!open) return;
    let live = true;
    siteApi<{ items: Site[]; domain: string }>({ action: "list" })
      .then((d) => { if (live) { setSites(Array.isArray(d.items) ? d.items : []); setDomain(d.domain || ""); } })
      .catch(() => { if (live) setSites([]); });
    return () => { live = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const needle = q.trim().toLowerCase();
  const kinds = FILTERS.find((f) => f[0] === filter)?.[2] ?? [];
  const shown = all.filter((x) =>
    (kinds.length === 0 || kinds.includes(x.artifact.kind)) &&
    (!needle || x.artifact.title.toLowerCase().includes(needle) || x.agentName.toLowerCase().includes(needle)));
  const count = (f: Filter) => { const k = FILTERS.find((x) => x[0] === f)![2]; return k.length ? all.filter((x) => k.includes(x.artifact.kind)).length : all.length; };

  if (!open) return null;

  const pick = (x: ChatArtifact) => {
    onOpenChat(x.chatId);
    onClose();
    // the chat has to be on screen first, then the side window opens on it
    window.setTimeout(() => openArtifactDock({ versions: x.versions, start: x.versions.length - 1, chatId: x.chatId, ns: `${x.chatId}:${x.artifact.id}` }), 120);
  };

  return (
    <div className="vw vw-hub fixed inset-0 z-[80] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Artifacts">
      <div className="vw-glow" aria-hidden="true" />
      <div className="relative mx-auto w-full max-w-[1180px] px-5 pb-16 pt-6 sm:px-8">
        <div className="flex items-center justify-between">
          <span className="vw-badge"><b>New</b>Everything your coworkers built</span>
          <button type="button" onClick={onClose} aria-label="Close" className="vw-round press"><X size={18} /></button>
        </div>

        <h1 className="vw-h1 mt-7">Artifacts</h1>
        <p className="vw-sub mt-3 max-w-xl">Websites, apps, slides, videos and documents from all your chats. Open one to keep working on it.</p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="vw-search">
            <Search size={17} className="shrink-0 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or coworker" aria-label="Search artifacts" />
          </label>
          <div className="vw-pills" role="tablist" aria-label="Filter by type">
            {FILTERS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={`vw-pill ${filter === k ? "on" : ""}`}>
                {label}<span>{count(k)}</span>
              </button>
            ))}
          </div>
        </div>

        {sites.length > 0 && !needle && (filter === "all" || filter === "sites") && (
          <section className="mt-10" aria-label="Live websites">
            <h2 className="vw-h2">Live websites</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {sites.map((s) => (
                <a key={s.slug} href={s.url} target="_blank" rel="noreferrer" className="vw-live press">
                  <span className="vw-live-ic"><Globe size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-ink">{s.title || s.slug}</span>
                    <span className="block truncate text-[12.5px] text-muted">{s.url.replace("https://", "")}</span>
                  </span>
                  <span className="shrink-0 text-right text-[12px] text-muted">{s.views.toLocaleString()} visits<ExternalLink size={12} className="ml-auto mt-1" /></span>
                </a>
              ))}
            </div>
            {domain && <p className="mt-2 text-[12px] text-faint">Free addresses end in {domain}. Custom domains are in each artifact’s More tab.</p>}
          </section>
        )}

        <section className="mt-10" aria-label="Made in your chats">
          <h2 className="vw-h2">Made in your chats</h2>
          {shown.length === 0 ? (
            <div className="vw-empty mt-4">
              <Sparkles size={22} className="text-gold" />
              <div className="mt-3 text-[16px] font-semibold text-ink">{all.length === 0 ? "Nothing built yet" : "No match"}</div>
              <p className="mt-1 max-w-sm text-[13.5px] text-muted">
                {all.length === 0 ? "Ask any coworker for a website, an app, a presentation, a video or a document. It shows up here." : "Try another word or pick All."}
              </p>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((x) => (
                <button key={x.key} type="button" onClick={() => pick(x)} className="vw-card press text-left">
                  <Thumb item={x} />
                  <div className="px-4 pb-4 pt-3">
                    <div className="flex items-center gap-2">
                      <KindIcon kind={x.artifact.kind} size={15} />
                      <span className="truncate text-[15px] font-semibold text-ink">{x.artifact.title}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-muted">
                      <span>{KIND_LABEL[x.artifact.kind]}</span>
                      {x.versions.length > 1 && <span>· {x.versions.length} versions</span>}
                      <span className="ml-auto shrink-0">{ago(x.at)}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-[12.5px] text-faint"><MessageSquare size={12} /><span className="truncate">{x.agentName}</span></div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
