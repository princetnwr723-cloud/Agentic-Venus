"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Download, File as FileIcon, Folder, FolderPlus, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { ago, downloadBase64, fileToBase64, kb, pcPost } from "./api";

type Item = { dir: boolean; name: string; size: number; at: number };
const join = (a: string, b: string) => (a ? a + "/" + b : b);

/** The files of THIS chat's computer (its home folder). Other chats have their own files. */
export default function FilesTab({ apiKey, sandboxId }: { apiKey: string; sandboxId: string }) {
  const [path, setPath] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<{ name: string; kind: string; text: string; size: number } | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = useCallback((action: string, extra: Record<string, unknown> = {}) => pcPost<any>("/api/e2b/fs", { action, apiKey, sandboxId, ...extra }), [apiKey, sandboxId]);

  const load = useCallback(async (p: string) => {
    setLoading(true); setMsg("");
    try {
      const d = await call("list", { path: p });
      setItems(d.items ?? []); setPath(p); setPreview(null);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not open the folder."); }
    finally { setLoading(false); }
  }, [call]);

  useEffect(() => { void load(""); }, [load]);

  const guard = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); } catch (e) { setMsg(e instanceof Error ? e.message : "Failed."); } };

  const open = (it: Item) => {
    const p = join(path, it.name);
    if (it.dir) { void load(p); return; }
    void guard(async () => { const d = await call("read", { path: p }); setPreview({ name: it.name, kind: d.kind, text: d.text ?? "", size: d.size ?? it.size }); });
  };
  const download = (it: Item) => guard(async () => { const d = await call("get", { path: join(path, it.name) }); await downloadBase64(it.name, d.data); });
  const remove = (it: Item) => {
    if (!window.confirm(`Delete “${it.name}”${it.dir ? " and everything in it" : ""}?`)) return;
    void guard(async () => { await call("delete", { path: join(path, it.name) }); await load(path); });
  };
  const upload = (f: File) => guard(async () => {
    if (f.size > 3 * 1024 * 1024) throw new Error("Files up to 3 MB can be uploaded here.");
    await call("put", { path, name: f.name, data: await fileToBase64(f) });
    await load(path);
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
        <button onClick={() => pick.current?.click()} title="Upload a file" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Upload size={14} /></button>
        <button onClick={() => void load(path)} title="Refresh" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
        <input ref={pick} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
      </div>

      {folder !== null && (
        <form onSubmit={(e) => { e.preventDefault(); void makeFolder(); }} className="flex gap-2 border-b border-line px-3 py-2">
          <input autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Folder name" className="min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink outline-none focus:border-gold" />
          <button type="submit" disabled={!folder.trim()} className="rounded-md bg-white px-3 text-xs font-medium text-bg disabled:opacity-40">Create</button>
        </form>
      )}
      {msg && <p className="px-3 py-2 text-[11px] text-red-300">{msg}</p>}

      {preview ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-ink">{preview.name}</span>
            <span className="text-faint">{kb(preview.size)}</span>
            <button onClick={() => void download({ dir: false, name: preview.name, size: preview.size, at: 0 })} title="Download" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Download size={14} /></button>
            <button onClick={() => setPreview(null)} title="Close" className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={14} /></button>
          </div>
          {preview.kind === "text" ? (
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-bg p-3 font-mono text-[11px] text-ink">{preview.text || "(empty file)"}</pre>
          ) : (
            <p className="p-4 text-xs text-muted">This file cannot be shown as text. Use the download button.</p>
          )}
        </div>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!loading && items.length === 0 && !msg && <li className="px-2 py-6 text-center text-xs text-muted">This folder is empty. Files the agent or the terminal makes show up here.</li>}
          {items.map((it) => (
            <li key={it.name} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-panel2">
              <button onClick={() => open(it)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {it.dir ? <Folder size={15} className="shrink-0 text-gold" /> : <FileIcon size={15} className="shrink-0 text-muted" />}
                <span className="min-w-0 flex-1 truncate text-ink">{it.name}</span>
                <span className="shrink-0 text-faint">{it.dir ? ago(it.at) : kb(it.size)}</span>
              </button>
              {!it.dir && <button onClick={() => void download(it)} title="Download" className="shrink-0 rounded p-1 text-muted hover:text-ink"><Download size={13} /></button>}
              <button onClick={() => remove(it)} title="Delete" className="shrink-0 rounded p-1 text-muted hover:text-red-400"><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
