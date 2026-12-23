"use client";

import { useEffect, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { Loader2, Square, Trash2 } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import type { TermEntry } from "@/lib/terminal-core";
import { pcPost } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

const CLEARED = new Map<string, number>(); // per chat, until a page reload
const nice = (cwd?: string) => (cwd ? cwd.replace(/^\/home\/user/, "~") : "~/repo");

/** The terminal of the agent's computer: the agent's commands appear here live, and the person can type on the same computer. */
export default function AgentTerminal({ chatId }: { chatId: string }) {
  const { user } = useAuth();
  const [all, setAll] = useState<TermEntry[]>([]);
  const [cleared, setCleared] = useState(() => CLEARED.get(chatId) ?? 0);
  const [cmd, setCmd] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [hi, setHi] = useState(-1);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, "users", user.uid, "chats", chatId, "terminal"), orderBy("at", "desc"), limit(50));
    return onSnapshot(q, (s) => setAll(s.docs.map((d) => d.data() as TermEntry).reverse()), () => setError("Could not read the terminal log."));
  }, [user, chatId]);

  const lines = all.filter((e) => e.at > cleared);
  const runningIds = all.filter((e) => e.state === "running").map((e) => e.id);
  const typed = all.filter((e) => e.by === "you");
  const cwd = [...typed].reverse().find((e) => e.cwd)?.cwd;
  const history = [...typed].reverse().map((e) => e.command);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length, lines[lines.length - 1]?.output, sending]);

  // Commands that are still running are asked for their output every few seconds.
  // (Only the latest used to be followed, so an earlier agent+user pair left the older
  // one stuck on "running" forever.)
  const runningKey = runningIds.join(",");
  useEffect(() => {
    if (!runningKey) return;
    let busy = false;
    const t = setInterval(() => {
      if (busy) return;
      busy = true;
      void (async () => {
        for (const id of runningKey.split(",")) await pcPost("/api/terminal", { action: "check", chatId, job: id }).catch(() => {});
      })().finally(() => { busy = false; });
    }, 4000);
    return () => clearInterval(t);
  }, [runningKey, chatId]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const c = cmd.trim();
    if (!c || sending) return;
    setCmd(""); setHi(-1); setError("");
    if (c === "clear") return clear();
    setSending(true);
    try { await pcPost("/api/terminal", { action: "run", chatId, command: c, cwd }); }
    catch (err) { setError(friendlyErrorText(err, "The command failed.")); }
    finally { setSending(false); }
  }
  function clear() {
    const now = Date.now();
    CLEARED.set(chatId, now);
    setCleared(now);
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg font-mono text-[12px]">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2">
        {!lines.length && <p className="text-faint">The agent&apos;s commands show up here as they run. You can type your own below; both use the same computer and files.</p>}
        {lines.map((l) => (
          <div key={l.id}>
            <p className="flex items-start gap-2">
              <span className={`shrink-0 rounded px-1.5 text-[10px] font-semibold ${l.by === "agent" ? "bg-violet-500/20 text-violet-300" : "bg-panel2 text-muted"}`}>{l.by === "agent" ? "AGENT" : "YOU"}</span>
              <span className="min-w-0 whitespace-pre-wrap break-words text-ink">$ {l.command}</span>
            </p>
            {l.output && <pre className={`whitespace-pre-wrap break-words ${l.exit ? "text-red-300" : "text-muted"}`}>{l.output}</pre>}
            {l.state === "running" ? (
              <p className="flex items-center gap-1.5 text-faint">
                <Loader2 size={12} className="animate-spin" /> running…
                <button type="button" onClick={() => void pcPost("/api/terminal", { action: "stop", chatId, job: l.id }).catch(() => {})} className="ml-2 flex items-center gap-1 rounded bg-red-500/80 px-1.5 text-white"><Square size={9} /> stop</button>
              </p>
            ) : l.exit ? <p className="text-faint">exit code {l.exit}</p> : null}
          </div>
        ))}
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => void send(e)} className="flex items-center gap-2 border-t border-line px-3 py-2">
        <span className="shrink-0 text-avatar-teal">{nice(cwd)} $</span>
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" && history.length) { e.preventDefault(); const n = Math.min(hi + 1, history.length - 1); setHi(n); setCmd(history[n]); }
            if (e.key === "ArrowDown") { e.preventDefault(); const n = Math.max(hi - 1, -1); setHi(n); setCmd(n >= 0 ? history[n] : ""); }
          }}
          disabled={sending}
          autoCapitalize="off" autoCorrect="off" spellCheck={false}
          placeholder={sending ? "starting…" : "type a command"}
          aria-label="Command"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-faint disabled:opacity-60 sm:text-[12px]"
        />
        <button type="button" onClick={clear} title="Clear the screen" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><Trash2 size={13} /></button>
      </form>
    </div>
  );
}
