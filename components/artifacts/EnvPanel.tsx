"use client";
// Preview > Env: the names the website needs are already written (the agent lists them, and the page code is scanned for window.ENV.NAME);
// the owner only pastes the values. Saved in this browser, given to the preview as window.ENV.
import { useEffect, useMemo, useState } from "react";
import { Check, Eye, EyeOff, KeyRound, Plus, Trash2, X } from "lucide-react";
import { cleanEnvName, type EnvValues } from "@/lib/artifacts";
import { parseDotEnv } from "@/lib/artifact-env-client";

const inp = "h-9 w-full rounded-lg border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-avatar-teal";
const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition disabled:opacity-50";

export default function EnvPanel({ names, values, onSave, onClose, embedded }: { names: string[]; values: EnvValues; onSave: (v: EnvValues) => void; onClose: () => void; embedded?: boolean }) {
  const [draft, setDraft] = useState<EnvValues>(values);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [newName, setNewName] = useState("");
  const [paste, setPaste] = useState(false);
  const [dotenv, setDotenv] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(values), [values]);

  const extra = useMemo(() => Object.keys(draft).filter((k) => !names.includes(k)), [draft, names]);
  const rows = [...names, ...extra];
  const missing = names.filter((n) => !(draft[n] ?? "").trim());
  const dirty = JSON.stringify(Object.entries(draft).filter(([, v]) => v.trim()).sort()) !== JSON.stringify(Object.entries(values).sort());

  const setOne = (k: string, v: string) => { setSaved(false); setDraft((d) => ({ ...d, [k]: v })); };
  const addName = () => { const n = cleanEnvName(newName); if (!n) return; setDraft((d) => (n in d ? d : { ...d, [n]: "" })); setNewName(""); };
  const applyDotenv = () => { const p = parseDotEnv(dotenv); if (Object.keys(p).length) { setSaved(false); setDraft((d) => ({ ...d, ...p })); } setDotenv(""); setPaste(false); };
  const remove = (k: string) => { setSaved(false); setDraft((d) => { const n = { ...d }; delete n[k]; return n; }); };
  const save = () => { onSave(draft); setSaved(true); };

  return (
    <div className={embedded ? "flex h-full w-full flex-col bg-bg" : "absolute inset-y-0 right-0 z-30 flex w-full max-w-[430px] flex-col border-l border-line bg-bg shadow-2xl"}>
      <div className={`flex shrink-0 items-center gap-2 border-b border-line px-3 py-2 ${embedded ? "hidden" : ""}`}>
        <KeyRound size={16} className="text-avatar-teal" />
        <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold text-ink">Env · keys of this website</div><div className="truncate text-[11px] text-faint">{names.length ? (missing.length ? `${missing.length} of ${names.length} still to add` : "all keys added") : "no keys needed yet"}</div></div>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><X size={16} /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px] text-ink">
        <div className="rounded-xl border border-line bg-panel p-3 text-[12px] leading-relaxed text-muted">
          {names.length
            ? "The names are already written. Paste only the value of each key, press Save and the preview reloads with them."
            : "This website does not ask for any key. If you want it to use an API, ask the agent; it will list the names here, or add your own name below."}
          <div className="mt-1.5 text-faint">Keys stay in this browser. They are not sent to AgenticVenus, not published and not in the download. The page can read them, so use public / publishable / restricted keys, never a private server key.</div>
        </div>

        {rows.map((k) => {
          const need = names.includes(k);
          const has = (draft[k] ?? "").trim() !== "";
          return (
            <div key={k}>
              <div className="mb-1 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-semibold text-ink">{k}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10.5px] ${has ? "bg-avatar-teal/15 text-avatar-teal" : need ? "bg-avatar-coral/15 text-avatar-coral" : "bg-panel2 text-faint"}`}>{has ? "added" : need ? "needed" : "empty"}</span>
                {!need && <button type="button" onClick={() => remove(k)} aria-label={`Remove ${k}`} className="text-faint hover:text-avatar-coral"><Trash2 size={13} /></button>}
              </div>
              <div className="flex gap-1.5">
                <input type={shown[k] ? "text" : "password"} value={draft[k] ?? ""} onChange={(e) => setOne(k, e.target.value)} placeholder="paste the key here" autoComplete="off" spellCheck={false} className={inp} />
                <button type="button" onClick={() => setShown((s) => ({ ...s, [k]: !s[k] }))} aria-label={shown[k] ? "Hide" : "Show"} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:text-ink">{shown[k] ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              </div>
              <div className="mt-1 font-mono text-[10.5px] text-faint">window.ENV.{k}</div>
            </div>
          );
        })}

        <div className="rounded-xl border border-line bg-panel p-3">
          <div className="mb-2 text-[12px] font-semibold text-muted">Add another variable</div>
          <div className="flex gap-1.5">
            <input value={newName} onChange={(e) => setNewName(e.target.value.toUpperCase().replace(/[^A-Z0-9_ ]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") addName(); }} placeholder="MY_API_KEY" className={inp} maxLength={60} />
            <button type="button" onClick={addName} disabled={!cleanEnvName(newName)} className={`${btn} shrink-0 bg-panel2 text-ink`}><Plus size={14} /> Add</button>
          </div>
          <button type="button" onClick={() => setPaste((p) => !p)} className="mt-2 text-[12px] text-avatar-teal hover:underline">{paste ? "Cancel" : "Paste a whole .env file instead"}</button>
          {paste && (
            <div className="mt-2">
              <textarea value={dotenv} onChange={(e) => setDotenv(e.target.value)} placeholder={"OPENWEATHER_API_KEY=abc123\nSUPABASE_URL=https://xxxx.supabase.co"} className={`${inp} h-24 resize-none py-2`} spellCheck={false} />
              <button type="button" onClick={applyDotenv} disabled={!dotenv.trim()} className={`${btn} mt-2 w-full bg-panel2 text-ink`}>Fill the values</button>
            </div>
          )}
        </div>

        <button type="button" onClick={save} disabled={!dirty && !saved} className={`${btn} w-full bg-avatar-teal text-black hover:opacity-90`}><Check size={14} /> {saved ? "Saved · preview reloaded" : "Save and reload preview"}</button>
      </div>
    </div>
  );
}
