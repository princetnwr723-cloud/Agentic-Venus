"use client";
// The Files tab: every file of the project with its size, one-tap download, and the whole project as a .zip.
import { Download, File as FileIcon, FileArchive, FileCode2, FileImage, FileText } from "lucide-react";
import { extOf, type Artifact } from "@/lib/artifacts";
import { saveBlob, saveText, zipFiles } from "@/lib/artifacts-client";
import { filesOf } from "@/components/artifacts/CodePanel";

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
function Icon({ path }: { path: string }) {
  const e = extOf(path);
  const C = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"].includes(e) ? FileImage : ["md", "txt"].includes(e) ? FileText : ["html", "css", "js", "jsx", "ts", "tsx", "json", "py", "go", "rs"].includes(e) ? FileCode2 : FileIcon;
  return <C size={18} className="text-muted" />;
}

export default function FilesPanel({ artifact, onOpen }: { artifact: Artifact; onOpen: () => void }) {
  const files = filesOf(artifact);
  return (
    <div className="h-full w-full overflow-auto p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[22px] font-semibold text-ink">Files</h2>
        {files.length > 1 && <button type="button" onClick={() => saveBlob(`${artifact.id || "project"}.zip`, zipFiles(files))} className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-semibold text-bg hover:opacity-90"><FileArchive size={15} /> Download all (.zip)</button>}
      </div>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
        {files.map((f) => (
          <div key={f.path} className="flex items-center gap-3 px-3.5 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-panel2"><Icon path={f.path} /></span>
            <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left" title="Open in Code">
              <div className="truncate font-mono text-[13px] text-ink">{f.path}</div>
              <div className="text-[11.5px] text-faint">{kb(new Blob([f.content]).size)} · {f.content.split("\n").length} lines</div>
            </button>
            <button type="button" onClick={() => saveText(f.path.split("/").pop() || "file.txt", "text/plain", f.content)} aria-label={`Download ${f.path}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><Download size={16} /></button>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-faint">These are the files of “{artifact.title}”. Tap a name to read it in Code. To change a file, tell the agent in the chat.</p>
    </div>
  );
}
