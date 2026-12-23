"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Download, File as FileIcon, Folder, FolderPlus, Loader2, Pencil, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { ago, downloadInChunks, kb, pcPost, saveBlob, uploadFileInChunks } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Item = { dir: boolean; name: string; size: number; at: number };
type Found = Item & { path: string };
type Preview = { name: string; path: string; kind: string; text: string; size: number; data?: string; mime?: string; previewTooBig?: boolean };
const join = (a: string, b: string) => (a ? a + "/" + b : b);
const newUploadId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

/** The files of THIS chat's computer (its home folder). Other chats have their own files. */
export default function FilesTab({ apiKey, sandboxId, onBusyChange }: { apiKey: string; sandboxId: string; onBusyChange?: (busy: boolean) => void }) {
  const [path, setPath] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ name: string; value: string } | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [transfer, setTransfer] = useState<{ label: string; percent: number } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  // Tell the panel a transfer is running, so Pause is disabled until it finishes.
  useEffect(() => { onBusyChange?.(Boolean(transfer)); }, [transfer, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  // Sequence guards: a slow earlier response must never overwrite a newer folder/search/preview.
  const loadSeq = useRef(0);
  const searchSeq = useRef(0);
  const previewSeq = useRef(0);
  const pathRef = useRef("");
  pathRef.current = path;

  const call = useCallback((action: string, extra: Record<string, unknown> = {}) => pcPost<any>("/api/e2b/fs", { action, apiKey, sandboxId, ...extra }), [apiKey, sandboxId]);

  const load = useCallback(async (p: string) => {
    const seq = ++loadSeq.current;
    setLoading(true); setMsg("");
    try {
      const d = await call("list", { path: p });
      if (seq !== loadSeq.current) return;
      setItems(d.items ?? []); setPath(p); setPreview(null); setRenaming(null);
    } catch (e) { if (seq === loadSeq.current) setMsg(friendlyErrorText(e, "Could not open the folder.")); }
    finally { if (seq === loadSeq.current) setLoading(false); }
  }, [call]);

  useEffect(() => { void load(""); }, [load]);

  // Live search across the whole home folder (debounced); clearing the box goes back to the folder.
  useEffect(() => {
    const q = query.trim();
    const seq = ++searchSeq.current;
    if (q.length < 2) { setResults(null); setSearching(false); return; }
    setSearching(true);
    const t = setTimeout(() => {
      void call("search", { query: q })
        .then((d) => { if (seq === searchSeq.current) setResults(d.items ?? []); })
        .catch((e) => { if (seq === searchSeq.current) setMsg(friendlyErrorText(e, "Search failed.")); })
        .finally(() => { if (seq === searchSeq.current) setSearching(false); });
    }, 400);
    return () => clearTimeout(t);
  }, [query, call]);

  const guard = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); } finally { setTransfer(null); } };

  const openPath = (p: string, name: string, size: number) =>
    guard(async () => {
      const seq = ++previewSeq.current;
      const d = await call("read", { path: p });
      if (seq !== previewSeq.current) return;
      setPreview({ name, path: p, kind: d.kind, text: d.text ?? "", size: d.size ?? size, data: d.data, mime: d.mime, previewTooBig: Boolean(d.previewTooBig) });
    });
  const open = (it: Item) => {
    if (it.dir) { void load(join(path, it.name)); return; }
    void openPath(join(path, it.name), it.name, it.size);
  };
  const openFound = (it: Found) => {
    if (it.dir) { setQuery(""); void load(it.path); return; }
    void openPath(it.path, it.name, it.size);
  };
  const downloadPath = (name: string, p: string, size: number) => guard(async () => {
    setTransfer({ label: `Downloading ${name}`, percent: 0 });
    const blob = await downloadInChunks(
      size,
      async (offset, length) => call("get-chunk", { path: p, offset, length }),
      (percent) => setTransfer({ label: `Downloading ${name}`, percent }),
    );
    saveBlob(name, blob);
  });
  const download = (it: Item) => downloadPath(it.name, join(path, it.name), it.size);
  const remove = (it: Item) => {
    if (!window.confirm(`Delete “${it.name}”${it.dir ? " and everything in it" : ""}?`)) return;
    void guard(async () => { await call("delete", { path: join(path, it.name) }); await load(path); });
  };
  const rename = () => guard(async () => {
    if (!renaming) return;
    const value = renaming.value.trim();
    if (!value || value === renaming.name) { setRenaming(null); return; }
    if (/[\\/]/.test(value)) throw new Error("Use a name, not a path.");
    if (value.startsWith(".")) throw new Error("Names starting with a dot are hidden here. Use another name.");
    try {
      await call("rename", { path: join(path, renaming.name), name: value });
    } catch (e) {
      const m = friendlyErrorText(e, "");
      if (!/already exists/.test(m) || !window.confirm(`“${value}” already exists here. Replace it?`)) throw e;
      await call("rename", { path: join(path, renaming.name), name: value, overwrite: true });
    }
    setRenaming(null);
    await load(path);
  });
  const upload = (f: File) => guard(async () => {
    const uploadId = newUploadId();
    const dest = path;
    setTransfer({ label: `Uploading ${f.name}`, percent: 0 });
    await uploadFileInChunks(
      f,
      (chunk) => call("put-chunk", { path: dest, name: f.name, uploadId, ...chunk }),
      (percent) => setTransfer({ label: `Uploading ${f.name}`, percent }),
    );
    if (pathRef.current === dest) await load(dest);
  });
  const makeFolder = () => guard(async () => {
    const n = (folder ?? "").trim();
    if (!n) return;
    await call("mkdir", { path: join(path, n.replace(/[\\/]+/g, "_")) });
    setFolder(null);
    await load(path);
  });

  const crumbs = path ? path.split("/") : [];
  const up = () => void load(crumbs.slice(0, -1).join("/"));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3 py-2 text-xs">
        <button onClick={up} disabled={!path} title="Up" className="rounded p-1.5 text-muted hover:bg-panel2 disabled:opacity-30"><ArrowLeft size={14} /></button>
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap text-muted [scrollbar-width:none]">
          <button onClick={() => void load("")} className="rounded px-1 hover:text-ink">home</button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-0.5">
              <ChevronRight size={11} className="text-faint" />
              <button onClick={() => void load(crumbs.slice(0, i + 1).join("/"))} className="rounded px-1 hover:text-ink">{c}</button>
            </span>
          ))}
        </div>
        <button onClick={() => setFolder(folder === null ? "" : null)} title="New folder" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><FolderPlus size={14} /></button>
        <button onClick={() => pick.current?.click()} title="Upload a file (up to 25 MB)" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Upload size={14} /></button>
        <button onClick={() => void load(path)} title="Refresh" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
        <input ref={pick} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
      </div>

      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Search size={13} className="shrink-0 text-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search files by name…"
          className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-faint"
        />
        {searching && <Loader2 size={13} className="shrink-0 animate-spin text-muted" />}
        {query && (
          <button onClick={() => setQuery("")} title="Clear search" className="shrink-0 rounded p-1 text-muted hover:text-ink"><X size={13} /></button>
        )}
      </div>

      {folder !== null && (
        <form onSubmit={(e) => { e.preventDefault(); void makeFolder(); }} className="flex gap-2 border-b border-line px-3 py-2">
          <input autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Folder name" className="min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink outline-none focus:border-gold" />
          <button type="submit" disabled={!folder.trim()} className="rounded-md bg-white px-3 text-xs font-medium text-bg disabled:opacity-40">Create</button>
        </form>
      )}
      {transfer && (
        <div className="border-b border-line px-3 py-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
            <span className="min-w-0 truncate">{transfer.label}</span>
            <span className="shrink-0 pl-2">{transfer.percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-panel2">
            <div className="h-full rounded-full bg-gold transition-all" style={{ width: `${transfer.percent}%` }} />
          </div>
        </div>
      )}
      {msg && <p className="px-3 py-2 text-[11px] text-red-300">{msg}</p>}

      {preview ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-ink">{preview.name}</span>
            <span className="text-faint">{kb(preview.size)}</span>
            <button onClick={() => void downloadPath(preview.name, preview.path, preview.size)} title="Download" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Download size={14} /></button>
            <button onClick={() => setPreview(null)} title="Close" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={14} /></button>
          </div>
          {preview.kind === "image" && preview.data ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-bg p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`data:${preview.mime || "image/png"};base64,${preview.data}`} alt={preview.name} className="max-h-full max-w-full object-contain" />
            </div>
          ) : preview.kind === "pdf" && preview.data ? (
            <iframe title={preview.name} src={`data:application/pdf;base64,${preview.data}`} className="min-h-0 flex-1 border-0 bg-white" />
          ) : preview.kind === "text" ? (
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-bg p-3 font-mono text-[11px] text-ink">{preview.text || "(empty file)"}</pre>
          ) : (
            <p className="p-4 text-xs text-muted">
              {preview.previewTooBig ? "This file is too big to preview here (over 4 MB). Use the download button." : "This file cannot be shown as text. Use the download button."}
            </p>
          )}
        </div>
      ) : results !== null ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!searching && results.length === 0 && <li className="px-2 py-6 text-center text-xs text-muted">No files match “{query.trim()}”.</li>}
          {results.map((it) => (
            <li key={it.path} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-panel2">
              <button onClick={() => openFound(it)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {it.dir ? <Folder size={15} className="shrink-0 text-gold" /> : <FileIcon size={15} className="shrink-0 text-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{it.name}</span>
                  <span className="block truncate text-[10px] text-faint">{it.path}</span>
                </span>
                <span className="shrink-0 text-faint">{it.dir ? ago(it.at) : kb(it.size)}</span>
              </button>
              {!it.dir && <button onClick={() => void downloadPath(it.name, it.path, it.size)} title="Download" className="shrink-0 rounded p-1 text-muted hover:text-ink"><Download size={13} /></button>}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!loading && items.length === 0 && !msg && <li className="px-2 py-6 text-center text-xs text-muted">This folder is empty. Files the agent or the terminal makes show up here.</li>}
          {items.map((it) =>
            renaming?.name === it.name ? (
              <li key={it.name} className="px-2 py-1.5">
                <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="flex gap-2">
                  <input
                    autoFocus
                    value={renaming.value}
                    onChange={(e) => setRenaming({ name: it.name, value: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); }}
                    aria-label={`Rename ${it.name}`}
                    className="min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink outline-none focus:border-gold"
                  />
                  <button type="submit" disabled={!renaming.value.trim()} className="rounded-md bg-white px-3 text-xs font-medium text-bg disabled:opacity-40">Rename</button>
                  <button type="button" onClick={() => setRenaming(null)} className="rounded-md bg-panel2 px-3 text-xs text-muted hover:text-ink">Cancel</button>
                </form>
              </li>
            ) : (
              <li key={it.name} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-panel2">
                <button onClick={() => open(it)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  {it.dir ? <Folder size={15} className="shrink-0 text-gold" /> : <FileIcon size={15} className="shrink-0 text-muted" />}
                  <span className="min-w-0 flex-1 truncate text-ink">{it.name}</span>
                  <span className="shrink-0 text-faint">{it.dir ? ago(it.at) : kb(it.size)}</span>
                </button>
                {!it.dir && <button onClick={() => void download(it)} title="Download" className="shrink-0 rounded p-1 text-muted hover:text-ink"><Download size={13} /></button>}
                <button onClick={() => setRenaming({ name: it.name, value: it.name })} title="Rename" className="shrink-0 rounded p-1 text-muted hover:text-ink"><Pencil size={13} /></button>
                <button onClick={() => remove(it)} title="Delete" className="shrink-0 rounded p-1 text-muted hover:text-red-400"><Trash2 size={13} /></button>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
