"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { LIBRARY, LIBRARY_DOMAINS, skillMarkdown, type LibrarySkill } from "@/lib/skill-library";
import { makeZip } from "@/lib/zip";

function download(list: LibrarySkill[], file: string) {
  const zip = makeZip(list.map((s) => ({ path: `${s.id}/SKILL.md`, text: skillMarkdown(s) })));
  const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url; a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const box = "rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink";

export default function SkillGallery() {
  const [q, setQ] = useState("");
  const [field, setField] = useState("");
  const [count, setCount] = useState(30);
  const [open, setOpen] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = LIBRARY.filter((s) => (!field || s.category === field) && words.every((w) => `${s.name} ${s.description}`.toLowerCase().includes(w)));

  return (
    <section id="gallery" className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">Built-in skill gallery ({LIBRARY.length})</h2>
        <button onClick={() => download(LIBRARY, "venus-skills-all.zip")} className={`${box} flex items-center gap-1.5`}><Download size={14} /> Download all</button>
      </div>
      <p className="mt-1 text-xs text-muted">Your agent uses these automatically when a request names the field and the job. Nothing to install.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setCount(30); }} placeholder="Search skills" className={`${box} min-w-0 flex-1`} />
        <select value={field} onChange={(e) => { setField(e.target.value); setCount(30); }} className={box}>
          <option value="">All fields</option>
          {LIBRARY_DOMAINS.map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
        {list.slice(0, count).map((s) => (
          <li key={s.id} className="p-3">
            <div className="flex items-start justify-between gap-3">
              <button onClick={() => setOpen(open === s.id ? "" : s.id)} className="min-w-0 text-left" aria-expanded={open === s.id}>
                <span className="block text-sm text-ink">{s.name}</span>
                <span className="block text-xs text-muted">{s.description}</span>
              </button>
              <button onClick={() => download([s], `${s.id}.zip`)} aria-label={`Download ${s.name} as zip`} className="text-muted hover:text-ink"><Download size={15} /></button>
            </div>
            {open === s.id && <pre className="mt-2 whitespace-pre-wrap text-xs text-muted">{s.instructions}</pre>}
          </li>
        ))}
        {!list.length && <li className="p-3 text-xs text-muted">No skill matches. Try another word.</li>}
      </ul>
      {list.length > count && <button onClick={() => setCount(count + 60)} className={`${box} mt-3`}>Show more ({list.length - count} left)</button>}
    </section>
  );
}
