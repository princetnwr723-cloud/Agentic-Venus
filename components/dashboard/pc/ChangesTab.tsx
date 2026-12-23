"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch, Loader2, RefreshCw, Undo2, X } from "lucide-react";
import { ago, kb, pcPost } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Repo = { repo: string; items: Array<{ code: string; path: string }> };
type Recent = { path: string; size: number; at: number };

const badge = (c: string) =>
  c.includes("?") || c === "A" ? "bg-avatar-teal/20 text-avatar-teal" : c.includes("D") ? "bg-red-500/20 text-red-300" : "bg-gold/20 text-gold";

/** What changed on this chat's computer: git changes of any project in it, and the files touched in the last day. */
export default function ChangesTab({ apiKey, sandboxId }: { apiKey: string; sandboxId: string }) {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [view, setView] = useState<{ path: string; kind: string; text: string } | null>(null);
  const [reverting, setReverting] = useState("");

  const call = useCallback((action: string, extra: Record<string, unknown> = {}) => pcPost<any>("/api/e2b/fs", { action, apiKey, sandboxId, ...extra }), [apiKey, sandboxId]);

  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true); setMsg("");
    try {
      const d = await call("changes");
      if (mine !== seq.current) return;
      setRepos(d.repos ?? []); setRecent(d.files ?? []);
    } catch (e) { if (mine === seq.current) setMsg(friendlyErrorText(e, "Could not read the changes.")); }
    finally { if (mine === seq.current) setLoading(false); }
  }, [call]);

  useEffect(() => { void load(); }, [load]);

  const show = async (path: string) => {
    const mine = ++seq.current;
    setMsg("");
    try { const d = await call("diff", { path }); if (mine === seq.current) setView({ path, kind: d.kind, text: d.text ?? "" }); }
    catch (e) { if (mine === seq.current) setMsg(friendlyErrorText(e, "Could not open it.")); }
  };

  // Repo items only (recent files are not necessarily in git). A new file has nothing to revert
  // to, so reverting it means deleting it — the confirm says so, and the route needs the flag.
  const revert = async (repo: string, it: { code: string; path: string }) => {
    const path = repo === "." ? it.path : `${repo}/${it.path}`;
    const isNew = it.code.includes("?") || it.code === "A";
    const ok = window.confirm(
      isNew
        ? `Delete new file “${it.path}”? It is not in git yet, so reverting removes it.`
        : `Revert “${it.path}” to the last committed version? Your changes to it will be lost.`,
    );
    if (!ok) return;
    setMsg(""); setReverting(path);
    try {
      await call("revert", { path, deleteUntracked: isNew });
      if (view?.path === path) setView(null);
      await load();
    } catch (e) { setMsg(friendlyErrorText(e, "Could not revert it.")); }
    finally { setReverting(""); }
  };

  if (view) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate text-ink">{view.path}</span>
          <span className="text-faint">{view.kind === "diff" ? "changes" : view.kind === "text" ? "file" : ""}</span>
          <button onClick={() => setView(null)} className="rounded p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={14} /></button>
        </div>
        {view.kind === "binary" ? (
          <p className="p-4 text-xs text-muted">This file cannot be shown as text.</p>
        ) : (
          <pre className="min-h-0 flex-1 overflow-auto bg-bg p-3 font-mono text-[11px] leading-relaxed">
            {view.text.split("\n").map((l, i) => (
              <span key={i} className={`block whitespace-pre-wrap break-words ${view.kind === "diff" ? (l.startsWith("+") && !l.startsWith("+++") ? "bg-avatar-teal/10 text-avatar-teal" : l.startsWith("-") && !l.startsWith("---") ? "bg-red-500/10 text-red-300" : l.startsWith("@@") ? "text-gold" : "text-muted") : "text-ink"}`}>{l || " "}</span>
            ))}
          </pre>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs text-muted">
        <span>Changes on this computer</span>
        <button onClick={() => void load()} title="Refresh" className="rounded p-1.5 hover:bg-panel2 hover:text-ink">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
      </div>
      {msg && <p className="px-3 py-2 text-[11px] text-red-300">{msg}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {repos.map((r) => (
          <div key={r.repo} className="mb-3">
            <p className="flex items-center gap-1.5 px-2 pb-1 text-[11px] text-muted"><GitBranch size={12} /> {r.repo} · {r.items.length ? `${r.items.length} changed` : "clean"}</p>
            {r.items.map((it) => {
              const full = r.repo === "." ? it.path : `${r.repo}/${it.path}`;
              return (
                <div key={it.path} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-panel2">
                  <button onClick={() => void show(full)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <span className={`w-6 shrink-0 rounded px-1 text-center font-mono text-[10px] ${badge(it.code)}`}>{it.code}</span>
                    <span className="min-w-0 flex-1 truncate text-ink">{it.path}</span>
                  </button>
                  <button
                    onClick={() => void revert(r.repo, it)}
                    disabled={reverting === full}
                    title={it.code.includes("?") || it.code === "A" ? "Delete this new file" : "Revert to the last committed version"}
                    className="shrink-0 rounded p-1 text-muted hover:text-ink disabled:opacity-40"
                  >
                    {reverting === full ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
        <p className="px-2 pb-1 text-[11px] text-muted">Touched in the last 24 hours</p>
        {!loading && recent.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted">Nothing changed yet. When the agent or the terminal writes files, they show up here.</p>}
        {recent.map((f) => (
          <button key={f.path} onClick={() => void show(f.path)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-panel2">
            <span className="min-w-0 flex-1 truncate text-ink">{f.path}</span>
            <span className="shrink-0 text-faint">{kb(f.size)} · {ago(f.at)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
