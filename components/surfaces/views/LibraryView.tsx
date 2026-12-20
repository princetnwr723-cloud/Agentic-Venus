"use client";
import { openWorkspaceChat, setWorkspaceView } from "@/lib/workspace-view";
// Library: the agent's real files in one place —
//  Creations: every artifact made in any chat (lib/all-artifacts, from saved messages)
//  Computer:  the cloud computer's home folder (existing /api/e2b/fs: list/search/read/get-chunk)
// Preview, download, and "Send to chat" (existing attachment pipeline) all work on the real bytes.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronRight, Download, File as FileIcon, FileCode2, FileImage, FileText, Folder, Loader2,
  MonitorSmartphone, Search, Send, Sparkles, X,
} from "lucide-react";
import SurfaceShell, { EmptyState, ErrorState, Loading } from "@/components/surfaces/SurfaceShell";
import { useChats } from "@/components/surfaces/data";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { collectArtifacts, type ChatArtifact } from "@/lib/all-artifacts";
import { KIND_LABEL, extOf } from "@/lib/artifacts";
import { filesOf } from "@/components/artifacts/CodePanel";
import { saveBlob, saveText } from "@/lib/artifacts-client";
import { downloadInChunks } from "@/components/dashboard/pc/api";
import { appendChatMessages, type Chat } from "@/lib/chats";
import { localAttachment, uploadAttachment } from "@/lib/attach-client";
import { attachmentBlock } from "@/lib/attachments";
import { humanBytes } from "@/lib/surfaces-core";

type Tab = "creations" | "computer";
type FsItem = { dir: boolean; name: string; path: string; size: number; at: number };
type Preview = { title: string; kind: "text" | "image" | "pdf" | "binary"; text?: string; dataUrl?: string; note?: string };

const when = (at: number) => (at ? new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
function Icon({ name, dir }: { name: string; dir?: boolean }) {
  if (dir) return <Folder size={18} className="text-gold" />;
  const e = extOf(name);
  const C = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"].includes(e) ? FileImage
    : ["md", "txt", "pdf", "doc", "docx"].includes(e) ? FileText
    : ["html", "css", "js", "jsx", "ts", "tsx", "json", "py"].includes(e) ? FileCode2 : FileIcon;
  return <C size={18} className="text-muted" />;
}

export default function LibraryView() {
  const router = useRouter();
  const { user } = useAuth();
  const { e2bKey, pcSandboxId } = useKeys();
  const chats = useChats();
  const [tab, setTab] = useState<Tab>("creations");
  const [q, setQ] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sendFile, setSendFile] = useState<{ name: string; get: () => Promise<Blob> } | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const creations = useMemo(() => (chats.data ? collectArtifacts(chats.data) : []), [chats.data]);
  const shownCreations = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? creations.filter((c) => `${c.artifact.title} ${c.agentName} ${KIND_LABEL[c.artifact.kind]}`.toLowerCase().includes(s)) : creations;
  }, [creations, q]);

  // ---- computer files (existing fs API) ----
  const [path, setPath] = useState("");
  const [items, setItems] = useState<FsItem[] | null>(null);
  const [fsError, setFsError] = useState("");
  const fsCall = useCallback(async (body: Record<string, unknown>) => {
    const res = await fetch("/api/e2b/fs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: e2bKey ?? "", sandboxId: pcSandboxId, ...body }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error || `Request failed (HTTP ${res.status}).`);
    return d;
  }, [e2bKey, pcSandboxId]);

  const loadFs = useCallback(async (p: string, query: string) => {
    if (!pcSandboxId) return;
    setFsError(""); setItems(null);
    try {
      if (query.trim().length >= 2) {
        const d = await fsCall({ action: "search", query: query.trim() });
        setItems((d.items ?? []) as FsItem[]);
      } else {
        const d = await fsCall({ action: "list", path: p });
        setItems(((d.items ?? []) as Array<Omit<FsItem, "path">>).map((i) => ({ ...i, path: p ? `${p}/${i.name}` : i.name })));
      }
    } catch (e) { setFsError(e instanceof Error ? e.message : "Could not read the computer."); setItems([]); }
  }, [fsCall, pcSandboxId]);

  const searchTimer = useRef<number>();
  useEffect(() => {
    if (tab !== "computer") return;
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => void loadFs(path, q), q.trim() ? 350 : 0);
  }, [tab, path, q, loadFs]);

  const downloadFs = async (f: FsItem) => {
    setBusy("dl:" + f.path); setMsg("");
    try {
      const blob = await downloadInChunks(f.size, (offset, length) => fsCall({ action: "get-chunk", path: f.path, offset, length }));
      saveBlob(f.name, blob);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Download failed."); }
    finally { setBusy(""); }
  };
  const fsBlob = (f: FsItem) => downloadInChunks(f.size, (offset, length) => fsCall({ action: "get-chunk", path: f.path, offset, length }));

  const previewFs = async (f: FsItem) => {
    setBusy("pv:" + f.path); setMsg("");
    try {
      const d = await fsCall({ action: "read", path: f.path });
      if (d.kind === "image" || d.kind === "pdf") setPreview({ title: f.path, kind: d.kind, dataUrl: `data:${d.mime};base64,${d.data}` });
      else if (d.kind === "text") setPreview({ title: f.path, kind: "text", text: String(d.text ?? ""), note: d.size > String(d.text ?? "").length ? "Showing the first part of the file." : undefined });
      else setPreview({ title: f.path, kind: "binary", note: d.previewTooBig ? "Too big to preview here — download it instead." : "No preview for this kind of file — download it instead." });
    } catch (e) { setMsg(e instanceof Error ? e.message : "Preview failed."); }
    finally { setBusy(""); }
  };

  const creationFiles = (c: ChatArtifact) => filesOf(c.artifact);
  const downloadCreation = (c: ChatArtifact) => {
    const files = creationFiles(c);
    if (files.length === 1) saveText(files[0].path.split("/").pop() || "file.txt", "text/plain", files[0].content);
    else import("@/lib/artifacts-client").then((m) => saveBlob(`${c.artifact.title || "creation"}.zip`, m.zipFiles(files)));
  };

  return (
    <SurfaceShell title="Library" sub="Everything your coworkers made, and the files on their computer. Preview, download, or send a file straight into a chat.">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line bg-panel p-1">
          {([["creations", "Creations", Sparkles], ["computer", "Computer files", MonitorSmartphone]] as const).map(([k, label, I]) => (
            <button key={k} onClick={() => setTab(k)} className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm ${tab === k ? "bg-white font-medium text-bg" : "text-muted hover:text-ink"}`}>
              <I size={14} /> {label}{k === "creations" && chats.data ? ` · ${creations.length}` : ""}
            </button>
          ))}
        </div>
        <div className="relative min-w-[200px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === "creations" ? "Search creations…" : "Search the whole computer (2+ letters)…"}
            className="w-full rounded-full border border-line bg-panel py-2.5 pl-10 pr-4 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none" />
        </div>
      </div>
      {msg && <p className="mb-4 rounded-2xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-sm text-red-200">{msg}</p>}

      {tab === "creations" ? (
        chats.error ? <ErrorState message={chats.error} onRetry={chats.reload} />
        : !chats.data ? <Loading />
        : shownCreations.length === 0 ? (
          <EmptyState title={q ? "Nothing matches that search" : "No creations yet"}
            body={q ? "Try another word, or clear the search." : "When a coworker builds a page, document, deck or app in chat, it lands here automatically."}
            action={<button onClick={() => setWorkspaceView("chat")} className="rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Open chat</button>} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shownCreations.map((c) => {
              const files = creationFiles(c);
              const bytes = files.reduce((n, f) => n + new Blob([f.content]).size, 0);
              return (
                <article key={c.key} className="flex flex-col rounded-3xl border border-line bg-panel p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-panel2"><Icon name={files[0]?.path ?? ""} /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-sm font-semibold text-ink">{c.artifact.title || "Untitled"}</h2>
                      <p className="mt-0.5 text-xs text-muted">{KIND_LABEL[c.artifact.kind]} · by {c.agentName} · {when(c.at)}</p>
                      <p className="text-xs text-faint">{files.length} file{files.length === 1 ? "" : "s"} · {humanBytes(bytes)}{c.versions.length > 1 ? ` · ${c.versions.length} versions` : ""}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex gap-2">
                    <button onClick={() => setPreview({ title: c.artifact.title || files[0].path, kind: "text", text: files.map((f) => (files.length > 1 ? `— ${f.path} —\n` : "") + f.content).join("\n\n").slice(0, 60000) })}
                      className="flex-1 rounded-full border border-line px-3 py-2 text-[13px] text-ink hover:bg-panel2">Preview</button>
                    <button onClick={() => downloadCreation(c)} aria-label="Download" className="flex items-center gap-1.5 rounded-full border border-line px-3 py-2 text-[13px] text-ink hover:bg-panel2"><Download size={14} /></button>
                    <button onClick={() => setSendFile({ name: files.length === 1 ? (files[0].path.split("/").pop() || "file.txt") : `${c.artifact.title || "creation"}.txt`, get: async () => new Blob([files.map((f) => f.content).join("\n\n")], { type: "text/plain" }) })}
                      className="flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-[13px] font-medium text-bg hover:opacity-90"><Send size={14} /> Send to chat</button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : !pcSandboxId ? (
        <EmptyState title="No computer yet"
          body="Your coworkers get a cloud computer when they first browse or run a task. Files they download or save will show up here."
          action={<button onClick={() => setWorkspaceView("chat")} className="rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Give a coworker a task</button>} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1 text-sm text-muted">
            <button onClick={() => { setPath(""); setQ(""); }} className="rounded-full px-2 py-1 hover:bg-panel2 hover:text-ink">Home</button>
            {path.split("/").filter(Boolean).map((part, i, arr) => (
              <span key={i} className="flex items-center gap-1">
                <ChevronRight size={13} className="text-faint" />
                <button onClick={() => setPath(arr.slice(0, i + 1).join("/"))} className="rounded-full px-2 py-1 hover:bg-panel2 hover:text-ink">{part}</button>
              </span>
            ))}
            {q.trim().length >= 2 && <span className="ml-2 text-xs text-faint">search results across the computer</span>}
          </div>
          {fsError ? <ErrorState message={fsError} onRetry={() => void loadFs(path, q)} />
          : items === null ? <Loading />
          : items.length === 0 ? (
            <EmptyState title={q.trim().length >= 2 ? "No file matches that search" : "This folder is empty"}
              body={q.trim().length >= 2 ? "Try a shorter word." : "Files the browser downloads and files your coworkers save will appear here."} />
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-panel">
              {items.map((f) => (
                <div key={f.path} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-panel2"><Icon name={f.name} dir={f.dir} /></span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => (f.dir ? (setPath(f.path), setQ("")) : void previewFs(f))}>
                    <span className="block truncate text-sm text-ink">{q.trim().length >= 2 ? f.path : f.name}</span>
                    <span className="block text-xs text-faint">{f.dir ? "Folder" : humanBytes(f.size)}{f.at ? ` · ${when(f.at)}` : ""}</span>
                  </button>
                  {busy.endsWith(":" + f.path) && <Loader2 size={15} className="animate-spin text-muted" />}
                  {!f.dir && (
                    <>
                      <button onClick={() => void downloadFs(f)} aria-label={`Download ${f.name}`} className="rounded-full p-2 text-muted hover:bg-panel2 hover:text-ink"><Download size={16} /></button>
                      <button onClick={() => setSendFile({ name: f.name, get: () => fsBlob(f) })}
                        className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90"><Send size={13} /> Send to chat</button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onClick={() => setPreview(null)}>
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-t-3xl border border-line bg-panel p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="min-w-0 truncate text-sm font-semibold text-ink">{preview.title}</h2>
              <button onClick={() => setPreview(null)} aria-label="Close preview" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
            </div>
            {preview.note && <p className="mt-2 text-xs text-muted">{preview.note}</p>}
            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-2xl border border-line bg-bg">
              {/* eslint-disable-next-line @next/next/no-img-element -- preview is a data URL from the computer */}
              {preview.kind === "image" && preview.dataUrl && <img src={preview.dataUrl} alt={preview.title} className="mx-auto max-h-[70vh] object-contain" />}
              {preview.kind === "pdf" && preview.dataUrl && <iframe title={preview.title} src={preview.dataUrl} className="h-[70vh] w-full" />}
              {preview.kind === "text" && <pre className="whitespace-pre-wrap break-words p-4 font-mono text-xs leading-relaxed text-ink/90">{preview.text}</pre>}
              {preview.kind === "binary" && <p className="p-8 text-center text-sm text-muted">Download the file to open it.</p>}
            </div>
          </div>
        </div>
      )}

      {sendFile && user && (
        <SendToChat file={sendFile} chats={chats.data ?? []} uid={user.uid}
          onClose={() => setSendFile(null)}
          onDone={(chatId) => openWorkspaceChat(chatId)} />
      )}
    </SurfaceShell>
  );
}

function SendToChat({ file, chats, uid, onClose, onDone }: {
  file: { name: string; get: () => Promise<Blob> }; chats: Chat[]; uid: string;
  onClose: () => void; onDone: (chatId: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const send = async (chat: Chat) => {
    setBusy(chat.id); setErr("");
    try {
      const blob = await file.get();
      const f = new File([blob], file.name, { type: blob.type || "application/octet-stream" });
      let att = await localAttachment(f);
      if (att.status === "error") throw new Error(att.error || "This file cannot be attached.");
      if (att.status !== "ready") {
        const id = await uploadAttachment(f, chat.id, () => {});
        att = { ...att, id, status: "ready", progress: 1 };
      }
      await appendChatMessages(uid, chat.id, [{
        role: "user", at: Date.now(),
        content: `Here is a file from my Library: ${file.name}. Please use it for my next task.${attachmentBlock([att])}`,
      }]);
      onDone(chat.id);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not send the file."); setBusy(""); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-panel p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Send to chat</h2>
            <p className="mt-0.5 truncate text-xs text-muted">{file.name} lands in the chat as a real attachment. Then tell your coworker what to do with it.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
        </div>
        {err && <p className="mt-3 rounded-xl border border-red-900/50 bg-red-950/30 px-3 py-2 text-xs text-red-200">{err}</p>}
        <div className="mt-4 space-y-2">
          {chats.length === 0 && <p className="py-6 text-center text-sm text-muted">No coworkers yet. Create one in chat first.</p>}
          {chats.filter((c) => !c.archived).map((c) => (
            <button key={c.id} disabled={!!busy} onClick={() => void send(c)}
              className="flex w-full items-center gap-3 rounded-2xl border border-line px-3 py-2.5 text-left hover:bg-panel2 disabled:opacity-50">
              <BotAvatar color={c.agentColor} size={34} />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{c.agentName || "Agent"}</span>
              {busy === c.id ? <Loader2 size={15} className="animate-spin text-muted" /> : <Send size={14} className="text-muted" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
