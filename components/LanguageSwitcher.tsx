"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Globe, Search } from "lucide-react";
import { LANGS, langByCode, savedLang, setLang } from "@/lib/i18n";

/** Language picker. `variant="icon"` is the small globe for headers, `"row"` is the full-width row for Settings. */
export default function LanguageSwitcher({ variant = "icon", up = false }: { variant?: "icon" | "row"; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [cur, setCur] = useState("en");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { setCur(savedLang()); }, []);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? LANGS.filter((l) => l.name.toLowerCase().includes(s) || l.native.toLowerCase().includes(s) || l.code.toLowerCase() === s) : LANGS;
  }, [q]);

  const now = langByCode(cur);

  return (
    <div ref={box} className={`relative ${variant === "row" ? "w-full" : ""}`} translate="no">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Language"
        className={variant === "row"
          ? "flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-panel2 p-3 text-left hover:border-gold/60"
          : "flex h-10 items-center gap-1.5 rounded-full border border-line px-3 text-sm text-ink hover:bg-panel"}
      >
        <span className="flex items-center gap-2"><Globe size={16} className="text-gold" />{variant === "row" ? <span className="text-sm text-ink">Language</span> : null}</span>
        <span className={variant === "row" ? "text-xs text-muted" : "hidden text-xs sm:inline"}>{now.native}</span>
      </button>

      {open && (
        <div className={`absolute z-[80] w-64 overflow-hidden rounded-xl border border-line bg-panel shadow-panel ${up ? "bottom-full mb-2" : "top-full mt-2"} ${variant === "row" ? "left-0" : "right-0"}`}>
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Search size={14} className="text-faint" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search language" className="w-full bg-transparent text-xs text-ink placeholder:text-faint focus:outline-none" />
          </div>
          <ul className="max-h-72 overflow-y-auto py-1">
            {list.map((l) => (
              <li key={l.code}>
                <button
                  onClick={() => { setOpen(false); if (l.code !== cur) setLang(l.code); }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-ink hover:bg-panel2"
                >
                  <span>{l.native} <span className="ml-1 text-[11px] text-faint">{l.name}</span></span>
                  {l.code === cur && <Check size={14} className="text-gold" />}
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-3 py-3 text-xs text-muted">No language found</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
