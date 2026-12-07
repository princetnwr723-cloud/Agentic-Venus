"use client";
// The file list of a multi-file project (folders open and close), used by the Code tab.
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, File as FileIcon, Folder } from "lucide-react";
import type { ArtifactFile } from "@/lib/artifacts";

type Node = { name: string; path: string; dir: boolean; kids: Node[] };

function build(files: ArtifactFile[]): Node[] {
  const root: Node = { name: "", path: "", dir: true, kids: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let cur = root;
    parts.forEach((name, i) => {
      const dir = i < parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");
      let n = cur.kids.find((k) => k.name === name && k.dir === dir);
      if (!n) { n = { name, path, dir, kids: [] }; cur.kids.push(n); }
      cur = n;
    });
  }
  const sort = (n: Node) => { n.kids.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1)); n.kids.forEach(sort); };
  sort(root);
  return root.kids;
}

function Row({ n, depth, active, onPick, closed, toggle }: { n: Node; depth: number; active: string; onPick: (p: string) => void; closed: Set<string>; toggle: (p: string) => void }) {
  const open = !closed.has(n.path);
  return (
    <>
      <button
        type="button"
        onClick={() => (n.dir ? toggle(n.path) : onPick(n.path))}
        className={`flex w-full items-center gap-1.5 truncate rounded-md py-1 pr-2 text-left font-mono text-[11.5px] ${!n.dir && n.path === active ? "bg-panel2 text-ink" : "text-muted hover:bg-panel2/60 hover:text-ink"}`}
        style={{ paddingLeft: 8 + depth * 12 }}
      >
        {n.dir ? (open ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />) : <span className="w-3 shrink-0" />}
        {n.dir ? <Folder size={12} className="shrink-0 text-avatar-amber" /> : <FileIcon size={12} className="shrink-0 text-faint" />}
        <span className="truncate">{n.name}</span>
      </button>
      {n.dir && open && n.kids.map((k) => <Row key={k.path} n={k} depth={depth + 1} active={active} onPick={onPick} closed={closed} toggle={toggle} />)}
    </>
  );
}

export default function FileTree({ files, active, onPick }: { files: ArtifactFile[]; active: string; onPick: (path: string) => void }) {
  const tree = useMemo(() => build(files), [files]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (p: string) => setClosed((s) => { const x = new Set(s); if (x.has(p)) x.delete(p); else x.add(p); return x; });
  return (
    <div className="h-full w-52 shrink-0 overflow-auto border-r border-line bg-panel/40 p-1.5">
      {tree.map((n) => <Row key={n.path} n={n} depth={0} active={active} onPick={onPick} closed={closed} toggle={toggle} />)}
    </div>
  );
}
