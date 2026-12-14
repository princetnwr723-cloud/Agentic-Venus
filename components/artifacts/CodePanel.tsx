"use client";
// The Code tab (like Lovable's): the file list with "Search code", the open file with line numbers and colours, Copy and Download. Read only.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown, Copy, Download, Search, X } from "lucide-react";
import FileTree from "@/components/artifacts/FileTree";
import { extOf, type Artifact, type ArtifactFile } from "@/lib/artifacts";
import { saveText } from "@/lib/artifacts-client";

export function filesOf(a: Artifact): ArtifactFile[] {
  if (a.files && a.files.length) return a.files;
  const path = a.kind === "html" || a.kind === "deck" ? "index.html" : a.kind === "react" ? "App.jsx" : a.kind === "video" ? "video.json" : a.kind === "svg" ? "image.svg" : a.kind === "mermaid" ? "diagram.mmd" : "document.md";
  return [{ path, content: a.content }];
}

/* ---- a small colour pass (no library): comments, strings, numbers, keywords, tags ---- */
const KW = new Set("import export from default const let var function return if else for while do switch case break continue new class extends async await try catch finally throw typeof instanceof in of this null undefined true false void interface type enum implements public private static def self print lambda elif pass None True False".split(" "));
type Tok = { t: string; c: string };
function tokenize(line: string, ext: string, st: { block: boolean }): Tok[] {
  const out: Tok[] = [];
  const push = (t: string, c = "") => { if (t) out.push({ t, c }); };
  const markup = ext === "html" || ext === "xml" || ext === "svg" || ext === "vue";
  const css = ext === "css" || ext === "scss";
  let i = 0;
  while (i < line.length) {
    if (st.block) {
      const e = line.indexOf("*/", i);
      if (e < 0) { push(line.slice(i), "text-faint"); return out; }
      push(line.slice(i, e + 2), "text-faint"); i = e + 2; st.block = false; continue;
    }
    const rest = line.slice(i);
    if (rest.startsWith("/*") && !markup) { push("/*", "text-faint"); i += 2; st.block = true; continue; }
    if (rest.startsWith("//") && !markup) { push(rest, "text-faint"); return out; }
    if (rest.startsWith("#") && (ext === "py" || ext === "sh" || ext === "yml" || ext === "yaml")) { push(rest, "text-faint"); return out; }
    if (rest.startsWith("<!--")) { const e = rest.indexOf("-->"); if (e < 0) { push(rest, "text-faint"); return out; } push(rest.slice(0, e + 3), "text-faint"); i += e + 3; continue; }
    const m = rest[0];
    if (m === '"' || m === "'" || m === "`") {
      let j = 1; while (j < rest.length && rest[j] !== m) j += rest[j] === "\\" ? 2 : 1;
      push(rest.slice(0, j + 1), "text-avatar-sage"); i += j + 1; continue;
    }
    if (markup && m === "<") {
      const t = /^<\/?[A-Za-z][\w:-]*/.exec(rest);
      if (t) { push(t[0], "text-avatar-sky"); i += t[0].length; continue; }
    }
    if (/[0-9]/.test(m) && !/[\w$]/.test(line[i - 1] ?? "")) { const n = /^[0-9][0-9._a-fx]*/i.exec(rest)![0]; push(n, "text-avatar-amber"); i += n.length; continue; }
    if (/[A-Za-z_$]/.test(m)) {
      const w = /^[A-Za-z_$][\w$-]*/.exec(rest)![0];
      const nextCh = rest[w.length];
      const cls = KW.has(w) ? "text-avatar-violet" : css && nextCh === ":" ? "text-avatar-sky" : markup && nextCh === "=" ? "text-avatar-amber" : /^[A-Z]/.test(w) ? "text-avatar-coral" : nextCh === "(" ? "text-avatar-teal" : "";
      push(w, cls); i += w.length; continue;
    }
    push(m); i += 1;
  }
  return out;
}

function CodeLines({ text, ext, hit }: { text: string; ext: string; hit: string }) {
  const rows = useMemo(() => {
    const st = { block: false };
    return text.split("\n").map((l) => tokenize(l, ext, st));
  }, [text, ext]);
  const q = hit.toLowerCase();
  return (
    <pre className="m-0 min-w-max py-3 font-mono text-[12.5px] leading-[1.6] text-ink">
      {rows.map((toks, i) => {
        const raw = toks.map((t) => t.t).join("");
        const match = q && raw.toLowerCase().includes(q);
        return (
          <div key={i} className={`flex ${match ? "bg-avatar-amber/10" : ""}`}>
            <span className="sticky left-0 mr-4 w-11 shrink-0 select-none bg-bg pr-3 text-right text-faint">{i + 1}</span>
            <span className="whitespace-pre">{toks.length ? toks.map((t, k) => <span key={k} className={t.c}>{t.t}</span>) : " "}</span>
          </div>
        );
      })}
    </pre>
  );
}

export default function CodePanel({ artifact }: { artifact: Artifact }) {
  const files = useMemo(() => filesOf(artifact), [artifact]);
  const [path, setPath] = useState(files[0].path);
  const [q, setQ] = useState("");
  const [tree, setTree] = useState(true);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setPath(files[0].path); setQ(""); }, [artifact.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return n ? files.filter((f) => f.path.toLowerCase().includes(n) || f.content.toLowerCase().includes(n)) : files; }, [files, q]);
  const f = files.find((x) => x.path === path) ?? files[0];
  const lines = f.content.split("\n").length;
  const copy = async () => { try { await navigator.clipboard.writeText(f.content); setCopied(true); setTimeout(() => setCopied(false), 1300); } catch { /* blocked */ } };
  const download = () => saveText(f.path.split("/").pop() || "file.txt", "text/plain", f.content);

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-bg">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2 text-[12px] text-muted">
        <span className="rounded-md bg-panel2 px-2 py-0.5 text-[11px] text-faint">Read only</span>
        <span className="min-w-0 flex-1 truncate text-right text-faint">{files.length} {files.length === 1 ? "file" : "files"} · {lines} lines open</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={`${tree ? "flex" : "hidden"} w-[38%] min-w-[150px] max-w-[260px] shrink-0 flex-col border-r border-line`}>
          <div className="flex shrink-0 items-center gap-1.5 p-2">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-line bg-panel px-2.5 text-muted focus-within:border-avatar-sky"><Search size={13} className="shrink-0" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code" className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-faint" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear"><X size={12} /></button>}</label>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {shown.length ? <FileTree files={shown} active={f.path} onPick={setPath} /> : <div className="px-3 py-4 text-[12px] text-faint">Nothing matches “{q}”.</div>}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1 border-b border-line pl-1 pr-2">
            <button type="button" onClick={() => setTree((t) => !t)} aria-label="Show or hide the file list" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><ChevronsUpDown size={14} className="rotate-90" /></button>
            <div className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-semibold text-ink">{f.path}</div>
            <button type="button" onClick={copy} aria-label="Copy file" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink">{copied ? <Check size={15} /> : <Copy size={15} />}</button>
            <button type="button" onClick={download} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted hover:bg-panel2 hover:text-ink"><Download size={14} /><span className="hidden sm:inline">Download</span></button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto"><CodeLines text={f.content} ext={extOf(f.path)} hit={q.trim()} /></div>
        </div>
      </div>
    </div>
  );
}
