"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Eye, Send, Square } from "lucide-react";
import { agentApi, isActiveRun, usd, watchEvents, watchRuns, type RunEvent, type RunView } from "@/lib/agent/client";
import { ago, btnCls, inputCls } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

const dot: Record<RunView["status"], string> = { queued: "bg-gold", running: "bg-gold", paused: "bg-red-400", done: "bg-avatar-teal", error: "bg-red-400", stopped: "bg-faint", budget: "bg-gold" };
const label: Record<string, string> = { research: "morning research", "research-act": "approved suggestion", chief: "team step", owner: "" };

function RunCard({ uid, r }: { uid: string; r: RunView }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [open, setOpen] = useState(isActiveRun(r));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => (open ? watchEvents(uid, r.id, setEvents, 40) : undefined), [uid, r.id, open]);

  const busyRef = useRef(false);
  const act = async (body: Record<string, unknown>, ok?: string): Promise<boolean> => {
    if (busyRef.current) return false; // a double-tap must not answer/stop/redirect twice
    busyRef.current = true;
    setBusy(true); setMsg("");
    try { const d = await agentApi(uid, { runId: r.id, ...body }); setMsg(ok || (d as { note?: string }).note || ""); return true; }
    catch (e) { setMsg(friendlyErrorText(e, "Failed.")); return false; }
    finally { busyRef.current = false; setBusy(false); }
  };
  const redirect = async () => {
    const t = text.trim();
    if (!t) return;
    if (await act({ action: "steer", text: t })) setText(""); // keep the text when it could not be sent
  };
  const active = isActiveRun(r);
  const src = label[r.source ?? "owner"] ?? r.source;

  return (
    <div className="rounded-lg border border-line bg-panel">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot[r.status]}`} />
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{r.task.split("\n")[0].slice(0, 120)}</span>
        {r.readOnly && <span className="flex items-center gap-1 rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted"><Eye size={10} /> read-only</span>}
        {src && <span className="rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted">{src}</span>}
        <span className="text-[11px] text-faint">{r.status} · step {r.round} · {usd(r.costMicros)} · {ago(r.updatedAt)}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-3.5">
          {r.pending && (r.pending.kind === "approve_tool" || r.pending.kind === "request_approval") && (
            <div className="rounded-md border border-red-400/40 bg-bg p-3">
              <p className="text-xs font-medium text-ink">Waiting for you</p>
              <p className="mt-1 whitespace-pre-wrap text-[12px] text-muted">{r.pending.summary || r.pending.question}</p>
              <div className="mt-2 flex gap-2">
                <button disabled={busy} onClick={() => act({ action: "reply", pendingId: r.pending!.id, reply: "approve" }, "Approved.")} className={btnCls}><Check size={12} className="mr-1 inline" />Approve</button>
                <button disabled={busy} onClick={() => act({ action: "reply", pendingId: r.pending!.id, reply: "deny" }, "Refused.")} className={btnCls}>Refuse</button>
              </div>
            </div>
          )}
          {active && (
            <div className="flex gap-2">
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Redirect: tell it what to do instead…" className={inputCls} maxLength={1500}
                onKeyDown={(e) => { if (e.key === "Enter") void redirect(); }} />
              <button disabled={busy || !text.trim()} onClick={() => void redirect()} className={btnCls}><Send size={12} className="mr-1 inline" />Redirect</button>
              <button disabled={busy} onClick={() => act({ action: "stop" }, "Stopping…")} className={btnCls}><Square size={12} className="mr-1 inline" />Stop</button>
            </div>
          )}
          {msg && <p className="text-[11px] text-gold">{msg}</p>}
          <div className="space-y-0.5 text-[12px] leading-relaxed">
            {events.length === 0 && <p className="text-faint">No steps recorded yet.</p>}
            {events.map((e) => (
              <p key={e.id} className={e.kind === "review" ? "text-gold" : e.kind === "error" ? "text-red-400" : e.kind === "tool" ? "text-ink" : "text-muted"}>
                <span className="mr-2 font-mono text-faint">{new Date(e.t).toLocaleTimeString()}</span>
                {e.kind === "review" ? "🛡 " : e.kind === "tool" ? "▸ " : ""}{e.text}
              </p>
            ))}
          </div>
          {r.status === "done" && r.result && <p className="whitespace-pre-wrap rounded-md bg-bg p-2.5 text-[12px] text-ink">{r.result.slice(0, 1500)}</p>}
          {r.error && <p className="text-[12px] text-red-400">{r.error.message}</p>}
        </div>
      )}
    </div>
  );
}

export default function ActivityTab({ uid }: { uid: string }) {
  const [runs, setRuns] = useState<RunView[]>([]);
  useEffect(() => watchRuns(uid, setRuns), [uid]);
  const active = runs.filter(isActiveRun), recent = runs.filter((r) => !isActiveRun(r));
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">Running now <span className="rounded-full bg-panel px-2 text-[11px] text-muted">{active.length}</span></h2>
        <div className="space-y-2">
          {active.length === 0 && <p className="text-xs text-faint">Nothing is running. Tasks you start, routines, team steps and the morning research show up here live.</p>}
          {active.map((r) => <RunCard key={r.id} uid={uid} r={r} />)}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold text-ink">Recently finished</h2>
        <div className="space-y-2">{recent.slice(0, 12).map((r) => <RunCard key={r.id} uid={uid} r={r} />)}</div>
      </section>
    </div>
  );
}
