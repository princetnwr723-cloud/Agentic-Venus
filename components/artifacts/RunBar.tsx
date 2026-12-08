"use client";
// The run bar under an artifact's preview (like Claude's): what is running now, how far it is, and the buttons for it.
//  CloudBar   - a project or a video render in the cloud computer: the steps (Starting the computer, Installing packages, Starting the server, Running ...)
//  BrowserBar - a page, app or script that runs right in the browser: live state, file count, errors, console, "Run in sandbox"
import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Cloud, ExternalLink, Loader2, Monitor, Play, RefreshCw, Smartphone, Square, Tablet, Terminal } from "lucide-react";
import { stepIndex, type RunStep } from "@/lib/artifact-run";
import { parseProgress, type CloudState } from "@/lib/artifact-run-client";

export type Device = "desktop" | "tablet" | "phone";
const pill = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium text-muted transition hover:bg-panel2 hover:text-ink disabled:opacity-40";

function useElapsed(since: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!on) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [on]);
  return since ? Math.max(0, Math.round((now - since) / 1000)) : 0;
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function CloudBar({ state, steps, device, onDevice, url, onRun, onStop, onRestart, logOpen, onLog, runLabel, wide }: {
  wide?: boolean; state: CloudState; steps: RunStep[]; device?: Device; onDevice?: (d: Device) => void; url?: string;
  onRun?: () => void; onStop: () => void; onRestart: () => void; logOpen: boolean; onLog: () => void; runLabel?: string;
}) {
  const busy = state.status === "running";
  const secs = useElapsed(state.startedAt, busy);
  const at = stepIndex(steps, state.phase);
  const prog = parseProgress(state.progress);
  const failed = state.status === "failed";
  const idle = state.status === "idle" || state.status === "stopped";
  const doneAll = state.status === "ready" || state.status === "done";
  return (
    <div className="shrink-0 border-t border-line bg-panel text-[11.5px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-panel2">
          {busy ? <Loader2 size={13} className="animate-spin text-avatar-teal" /> : failed ? <AlertTriangle size={13} className="text-avatar-coral" /> : doneAll ? <Check size={13} className="text-avatar-teal" /> : <Cloud size={13} className="text-faint" />}
        </span>
        <div className="min-w-[8rem] flex-1">
          <div className="truncate font-medium text-ink">
            {idle ? (state.status === "stopped" ? "Stopped" : "Runs in the cloud computer") : failed ? "Stopped with an error" : doneAll ? (state.mode === "cli" ? `Finished${state.exit && state.exit !== "0" ? ` (exit ${state.exit})` : ""}` : state.mode === "video" ? "Video ready" : `Running${state.label ? " · " + state.label : ""}`) : steps[at]?.label}
            {busy && prog && state.phase === "render" ? ` · frame ${prog.n} of ${prog.of}` : ""}
            {busy ? <span className="ml-2 font-normal text-faint">{clock(secs)}</span> : null}
          </div>
          <div className="hidden truncate font-mono text-[10.5px] text-faint sm:block">{state.command ? `$ ${state.command}` : idle ? "Next.js, Vite, Node, Python, Go, Rust, Java ... any project" : ""}</div>
        </div>
        <div className={`${wide ? "flex" : "hidden"} shrink-0 items-center gap-1`} aria-label="Steps">
          {steps.map((s, i) => {
            const done = doneAll || (busy && i < at);
            const now = busy && i === at;
            return (
              <span key={s.id} title={s.label} className={`flex h-5 items-center gap-1 rounded-full px-2 text-[10.5px] ${done ? "bg-avatar-teal/15 text-avatar-teal" : now ? "bg-panel2 text-ink" : "text-faint"}`}>
                {done ? <Check size={10} /> : now ? <Loader2 size={10} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-line" />}
                <span className="hidden xl:inline">{s.label.replace(/^(Getting|Starting|Installing|Waiting for|Drawing)\s+(the\s+)?/i, "")}</span>
              </span>
            );
          })}
        </div>
        {state.mode === "web" && onDevice && (
          <div className="flex shrink-0 items-center rounded-md bg-panel2 p-0.5">
            {([["desktop", Monitor], ["tablet", Tablet], ["phone", Smartphone]] as const).map(([d, Icon]) => (
              <button key={d} type="button" onClick={() => onDevice(d)} aria-label={d} className={`flex h-6 w-6 items-center justify-center rounded ${device === d ? "bg-bg text-ink" : "text-faint hover:text-ink"}`}><Icon size={13} /></button>
            ))}
          </div>
        )}
        {url && <a href={url} target="_blank" rel="noreferrer" className={pill}><ExternalLink size={12} /><span className={wide ? "inline" : "hidden"}>Open</span></a>}
        <button type="button" onClick={onLog} className={pill} aria-pressed={logOpen}><Terminal size={12} /><span className={wide ? "inline" : "hidden"}>Log</span><ChevronDown size={11} className={logOpen ? "rotate-180" : ""} /></button>
        {busy ? <button type="button" onClick={onStop} className={pill}><Square size={11} /> Stop</button>
          : idle && onRun ? <button type="button" onClick={onRun} className={`${pill} !bg-avatar-teal/15 !text-avatar-teal hover:!bg-avatar-teal/25`}><Play size={11} /> {runLabel ?? "Run"}</button>
          : <button type="button" onClick={onRestart} className={pill}><RefreshCw size={11} /> {failed ? "Try again" : "Restart"}</button>}
      </div>
      {busy && prog && state.phase === "render" && <div className="h-0.5 bg-line"><div className="h-full bg-avatar-teal transition-all" style={{ width: `${Math.min(100, (prog.n / prog.of) * 100)}%` }} /></div>}
      {busy && !(prog && state.phase === "render") && <div className="h-0.5 overflow-hidden bg-line"><div className="h-full w-1/3 animate-pulse bg-avatar-teal" /></div>}
      {failed && state.error && !logOpen && <pre className="m-0 max-h-20 overflow-auto border-t border-line px-3 py-1.5 font-mono text-[11px] text-avatar-coral">{state.error}</pre>}
      {logOpen && (
        <pre className="m-0 max-h-[34vh] overflow-auto border-t border-line bg-bg px-3 py-2 font-mono text-[11px] leading-snug text-ink">{[state.log, state.appLog && "— app —\n" + state.appLog].filter(Boolean).join("\n") || "No output yet."}</pre>
      )}
    </div>
  );
}

export function BrowserBar({ sub, files, errors, logs, onConsole, onReload, onSandbox, pages, page, onPage, device, onDevice, wide }: {
  wide?: boolean; sub: string; files?: number; errors: number; logs: number; onConsole: () => void; onReload?: () => void; onSandbox?: () => void; device?: Device; onDevice?: (d: Device) => void;
  pages?: string[]; page?: string; onPage?: (p: string) => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line bg-panel px-2.5 py-1.5 text-[11.5px]">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-panel2">{errors ? <AlertTriangle size={13} className="text-avatar-coral" /> : <span className="h-2 w-2 rounded-full bg-avatar-teal" />}</span>
      <div className="min-w-[6rem] flex-1 truncate">
        <span className="font-medium text-ink">{errors ? `${errors} error${errors > 1 ? "s" : ""}` : "Live"}</span>
        <span className="ml-2 text-faint">{sub}{files && files > 1 ? ` · ${files} files` : ""}</span>
      </div>
      {pages && pages.length > 1 && onPage && (
        <div className="relative shrink-0">
          <select value={page} onChange={(e) => onPage(e.target.value)} aria-label="Page" className="h-7 max-w-[11rem] appearance-none truncate rounded-md border border-line bg-bg pl-2 pr-6 font-mono text-[11px] text-ink outline-none">
            {pages.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <ChevronDown size={11} className="pointer-events-none absolute right-1.5 top-2 text-faint" />
        </div>
      )}
      {onDevice && (
        <div className="flex shrink-0 items-center rounded-md bg-panel2 p-0.5">
          {([["desktop", Monitor], ["tablet", Tablet], ["phone", Smartphone]] as const).map(([d, Icon]) => (
            <button key={d} type="button" onClick={() => onDevice(d)} aria-label={d} className={`flex h-6 w-6 items-center justify-center rounded ${device === d ? "bg-bg text-ink" : "text-faint hover:text-ink"}`}><Icon size={13} /></button>
          ))}
        </div>
      )}
      {onReload && <button type="button" onClick={onReload} className={pill}><RefreshCw size={12} /><span className={wide ? "inline" : "hidden"}>Reload</span></button>}
      <button type="button" onClick={onConsole} className={pill}><Terminal size={12} /><span className={wide ? "inline" : "hidden"}>Console</span>{logs ? <span className="rounded bg-panel2 px-1 text-[10px]">{logs}</span> : null}</button>
      {onSandbox && <button type="button" onClick={onSandbox} className={`${pill} !bg-avatar-teal/15 !text-avatar-teal hover:!bg-avatar-teal/25`} title="Run it on a real computer in the cloud (npm, a server, any language)"><Cloud size={12} /><span className={wide ? "inline" : "hidden"}>Run in sandbox</span></button>}
    </div>
  );
}
