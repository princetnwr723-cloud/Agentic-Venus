"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Square, Trash2 } from "lucide-react";
import { pcPost } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Line = { k: "cmd" | "out" | "err" | "info"; t: string };
type Mem = { lines: Line[]; cwd: string; history: string[]; job?: string | null };
// One terminal memory per computer (so switching tabs or chats keeps what you typed). Lost on a full page reload.
const MEM = new Map<string, Mem>();
const HOME = "/home/user";
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
const nice = (cwd: string) => (cwd === HOME ? "~" : cwd.startsWith(HOME + "/") ? "~" + cwd.slice(HOME.length) : cwd);

/**
 * A real terminal on this chat's computer. The person and the agent can both run commands here.
 * It is NOT connected to the browser: commands that try to drive Chrome are refused by the server.
 */
export default function TerminalTab({ apiKey, sandboxId, onBusyChange }: { apiKey: string; sandboxId: string; onBusyChange?: (busy: boolean) => void }) {
  const start = (): Mem => MEM.get(sandboxId) ?? { lines: [{ k: "info", t: "Terminal of this chat's computer. It has no connection to the browser — browser work happens in the Cloud browser tab." }], cwd: HOME, history: [] };
  const [mem, setMem] = useState<Mem>(start);
  const [cmd, setCmd] = useState("");
  const [live, setLive] = useState("");
  const [job, setJob] = useState<string | null>(() => MEM.get(sandboxId)?.job ?? null);
  const polling = useRef(false);
  const [hi, setHi] = useState(-1);
  const alive = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { MEM.set(sandboxId, { ...mem, job }); }, [mem, job, sandboxId]);
  // Tell the panel a command is running, so Pause is disabled until it finishes.
  useEffect(() => { onBusyChange?.(Boolean(job)); }, [job, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [mem.lines.length, live]);

  const push = (lines: Line[], patch: Partial<Mem> = {}) => setMem((m) => ({ ...m, ...patch, lines: [...m.lines, ...lines].slice(-400) }));

  async function run(raw: string) {
    const c = raw.trim();
    if (!c || job) return;
    setCmd(""); setHi(-1);
    if (c === "clear") { setMem((m) => ({ ...m, lines: [] })); return; }
    const history = [c, ...mem.history.filter((h) => h !== c)].slice(0, 60);
    push([{ k: "cmd", t: `${nice(mem.cwd)} $ ${c}` }], { history });
    // the folder is kept between commands: each one starts where the last one ended
    const wrapped = `cd ${q(mem.cwd)} 2>/dev/null\n${c}\n__c=$?\necho "@@CWD:$(pwd)"\nexit $__c`;
    try {
      // Short first wait so the job id is known (and remembered) quickly: switching tabs
      // or refreshing used to lose it, leaving the command running with no way to see
      // its output or stop it, while a second command could be started on top.
      const r = await pcPost<{ jobId: string; done: boolean; exitCode?: number; output: string }>("/api/e2b/shell", { e2bKey: apiKey, sandboxId, command: wrapped, waitMs: 500 });
      setJob(r.jobId);
      await follow(r);
    } catch (e) {
      setLive("");
      push([{ k: "err", t: friendlyErrorText(e, "The command failed.") }]);
      setJob(null);
    } finally {
      setTimeout(() => field.current?.focus(), 50);
    }
  }

  async function follow(first: { jobId: string; done: boolean; exitCode?: number; output: string }) {
    if (polling.current) return;
    polling.current = true;
    try {
      let r = first;
      while (!r.done && alive.current) {
        setLive(clean(r.output).text);
        r = await pcPost("/api/e2b/shell", { action: "check", e2bKey: apiKey, sandboxId, jobId: r.jobId, waitMs: 2500 });
      }
      if (!alive.current) return; // job id stays in MEM; the next mount resumes following it
      const { text, cwd } = clean(r.output);
      setLive("");
      const blocked = r.jobId === "blocked";
      push([...(text ? [{ k: (blocked || (r.exitCode ?? 0) !== 0 ? "err" : "out") as Line["k"], t: text }] : []), ...((r.exitCode ?? 0) !== 0 && !blocked ? [{ k: "info" as const, t: `exit code ${r.exitCode}` }] : [])], cwd ? { cwd } : {});
      setJob(null);
    } catch (e) {
      if (!alive.current) return;
      setLive("");
      push([{ k: "err", t: friendlyErrorText(e, "The command failed.") }]);
      setJob(null);
    } finally {
      polling.current = false;
    }
  }

  // Resume following a command that was still running when this tab unmounted.
  useEffect(() => {
    const saved = MEM.get(sandboxId)?.job;
    if (saved && saved !== "blocked") {
      void pcPost<{ jobId: string; done: boolean; exitCode?: number; output: string }>("/api/e2b/shell", { action: "check", e2bKey: apiKey, sandboxId, jobId: saved, waitMs: 500 })
        .then((r) => follow(r))
        .catch(() => { if (alive.current) setJob(null); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sandboxId]);

  async function stop() {
    if (!job || job === "blocked") return;
    try { await pcPost("/api/e2b/shell", { action: "stop", e2bKey: apiKey, sandboxId, jobId: job }); } catch { /* the loop ends by itself */ }
  }

  const color = (k: Line["k"]) => (k === "cmd" ? "text-ink" : k === "err" ? "text-red-300" : k === "info" ? "text-faint" : "text-muted");

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg font-mono text-[12px]" onClick={() => field.current?.focus()}>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {mem.lines.map((l, i) => (
          <pre key={i} className={`whitespace-pre-wrap break-words ${color(l.k)}`}>{l.t}</pre>
        ))}
        {live && <pre className="whitespace-pre-wrap break-words text-muted">{live}</pre>}
        {job && (
          <p className="flex items-center gap-1.5 py-1 text-faint"><Loader2 size={12} className="animate-spin" /> running…</p>
        )}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => { e.preventDefault(); void run(cmd); }}
        className="flex items-center gap-2 border-t border-line px-3 py-2"
      >
        <span className="shrink-0 text-avatar-teal">{nice(mem.cwd)} $</span>
        <input
          ref={field}
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" && mem.history.length) { e.preventDefault(); const n = Math.min(hi + 1, mem.history.length - 1); setHi(n); setCmd(mem.history[n]); }
            if (e.key === "ArrowDown") { e.preventDefault(); const n = hi - 1; setHi(n); setCmd(n >= 0 ? mem.history[n] : ""); }
          }}
          disabled={Boolean(job)}
          autoCapitalize="off" autoCorrect="off" spellCheck={false}
          placeholder={job ? "" : "type a command"}
          className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint disabled:opacity-60"
        />
        {job ? (
          <button type="button" onClick={() => void stop()} title="Stop the command" className="rounded-full bg-red-500 p-1.5 text-white hover:opacity-90"><Square size={12} /></button>
        ) : (
          <button type="button" onClick={() => setMem((m) => ({ ...m, lines: [] }))} title="Clear" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Trash2 size={13} /></button>
        )}
      </form>
    </div>
  );
}

/** Takes the folder marker out of the output. */
function clean(out: string): { text: string; cwd?: string } {
  let cwd: string | undefined;
  const text = out.split("\n").filter((l) => {
    const m = /^@@CWD:(.*)$/.exec(l);
    if (m) { cwd = m[1].trim() || undefined; return false; }
    return true;
  }).join("\n").trim();
  return { text, cwd };
}
