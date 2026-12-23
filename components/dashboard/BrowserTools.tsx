"use client";

import { useRef, useState } from "react";
import { Download, FolderOpen, Keyboard, Loader2, Upload } from "lucide-react";
import { downloadInChunks, saveBlob, uploadFileInChunks } from "./pc/api";
import { friendlyErrorText } from "@/lib/friendly-error";

type BoxFile = { dir: "Downloads" | "Documents"; name: string; size: number; at: number };

async function call(apiKey: string, sandboxId: string, body: Record<string, unknown>) {
  const res = await fetch("/api/e2b/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey, sandboxId, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Something went wrong.");
  return data;
}

const kb = (n: number) => (n > 1_000_000 ? (n / 1_000_000).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1000)) + " KB");

/**
 * Two small helpers under the browser:
 *  - Files: what the browser downloaded (and what the agent saved), plus an upload button for sending a file into the browser.
 *  - Type: real keyboard typing into the browser, because a phone keyboard often cannot reach the remote view.
 */
export default function BrowserTools({ apiKey, sandboxId }: { apiKey: string; sandboxId: string }) {
  const [open, setOpen] = useState<"" | "files" | "type">("");
  const [files, setFiles] = useState<BoxFile[]>([]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [text, setText] = useState("");
  const [transfer, setTransfer] = useState<{ label: string; percent: number } | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setMsg("");
    try { await fn(); } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); } finally { setBusy(""); setTransfer(null); }
  };
  const refresh = () => run("list", async () => setFiles((await call(apiKey, sandboxId, { action: "list" })).files ?? []));
  const toggle = (k: "files" | "type") => {
    const next = open === k ? "" : k;
    setOpen(next);
    if (next === "files") void refresh();
  };
  const download = (f: BoxFile) =>
    run("get:" + f.name, async () => {
      setTransfer({ label: `Downloading ${f.name}`, percent: 0 });
      const blob = await downloadInChunks(
        f.size,
        async (offset, length) => call(apiKey, sandboxId, { action: "get-chunk", dir: f.dir, name: f.name, offset, length }),
        (percent) => setTransfer({ label: `Downloading ${f.name}`, percent }),
      );
      saveBlob(f.name, blob);
    });
  const upload = (file: File) =>
    run("put", async () => {
      const uploadId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      setTransfer({ label: `Uploading ${file.name}`, percent: 0 });
      await uploadFileInChunks(
        file,
        (chunk) => call(apiKey, sandboxId, { action: "put-chunk", name: file.name, uploadId, ...chunk }),
        (percent) => setTransfer({ label: `Uploading ${file.name}`, percent }),
      );
      await refresh();
      setMsg(`Sent “${file.name}”. In the browser choose it from the Downloads folder.`);
    });
  const send = (enter: boolean) =>
    run("type", async () => {
      await call(apiKey, sandboxId, { action: "type", text, enter });
      setText("");
    });

  const chip = (active: boolean) =>
    `flex items-center gap-1.5 rounded-full px-3 py-1 text-xs ${active ? "bg-ink text-bg" : "bg-panel2 text-muted hover:text-ink"}`;

  return (
    <div className="mt-2 flex flex-col items-center gap-2">
      <div className="flex gap-2">
        <button onClick={() => toggle("files")} className={chip(open === "files")}><FolderOpen size={13} /> Files</button>
        <button onClick={() => toggle("type")} className={chip(open === "type")}><Keyboard size={13} /> Type</button>
      </div>

      {open === "files" && (
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-2 text-xs">
          <div className="mb-1 flex items-center justify-between px-1 text-muted">
            <span>Downloads & documents of this browser</span>
            <button onClick={() => pick.current?.click()} title="Upload a file (up to 25 MB)" className="flex items-center gap-1 rounded-full bg-panel2 px-2 py-0.5 text-ink hover:opacity-80">
              {busy === "put" ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Upload
            </button>
            <input ref={pick} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
          </div>
          {busy === "list" && <p className="px-1 py-2 text-muted">Loading…</p>}
          {busy !== "list" && files.length === 0 && <p className="px-1 py-2 text-muted">Nothing here yet. Files the browser downloads will show up here.</p>}
          <ul className="max-h-40 overflow-y-auto">
            {files.map((f) => (
              <li key={f.dir + f.name} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-panel2">
                <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
                <span className="shrink-0 text-faint">{kb(f.size)}</span>
                <button onClick={() => download(f)} title="Download to this device" className="shrink-0 text-muted hover:text-ink">
                  {busy === "get:" + f.name ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open === "type" && (
        <div className="flex w-full max-w-md items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && text) { e.preventDefault(); void send(true); } }}
            placeholder="Type here, it goes into the browser…"
            className="min-w-0 flex-1 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-ink outline-none"
          />
          <button onClick={() => void send(false)} disabled={!text || busy === "type"} className="rounded-full bg-panel2 px-3 py-1.5 text-xs text-ink disabled:opacity-40">Type</button>
          <button onClick={() => void send(true)} disabled={!text || busy === "type"} className="rounded-full bg-ink px-3 py-1.5 text-xs text-bg disabled:opacity-40">Type + Enter</button>
        </div>
      )}
      {transfer && (
        <div className="w-full max-w-md">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
            <span className="min-w-0 truncate">{transfer.label}</span>
            <span className="shrink-0 pl-2">{transfer.percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-panel2">
            <div className="h-full rounded-full bg-gold transition-all" style={{ width: `${transfer.percent}%` }} />
          </div>
        </div>
      )}
      {msg && <p className="max-w-md text-center text-[11px] text-muted">{msg}</p>}
    </div>
  );
}
