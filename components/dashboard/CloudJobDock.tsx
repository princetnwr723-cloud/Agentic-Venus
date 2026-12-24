"use client";

// The cloud job inside the chat (bridge + E2B sandbox). It watches this
// chat's cloud jobs so a reply is never "silent":
//   - while the job runs: the small dark dots pill + one short calm progress
//     line from the job document (live, survives closing/reopening the app)
//   - waiting_approval: the approval card (Approve / Decline / type an answer)
//   - failed/cancelled: one calm English line, dismissible
// The finished result itself arrives in the chat (the agent appends it).
// The composer square button stops the job through onWorkingChange, exactly
// like the server-run dock. Rendered only when the bridge is configured.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Send, X } from "lucide-react";
import { DotsPill } from "@/components/dashboard/RunBar";
import { beginActivity } from "@/lib/avatar-activity";
import {
  approveJob, stopJob, subscribeChatJobs, type LiveJob,
} from "@/lib/cloud-agent/client";
import { jobUiState } from "@/lib/cloud-agent/job-core";
import { friendlyErrorText } from "@/lib/friendly-error";

const FAILED_SHOWN_MS = 15 * 60_000;

const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50";
const btnMain = `${btn} bg-gold text-black hover:opacity-90`;
const btnSoft = `${btn} border border-line bg-panel2 text-ink hover:border-gold/50`;
const field = "min-h-[48px] w-full rounded-lg border border-line bg-bg px-3 py-2 text-base text-ink outline-none focus:border-gold/60";

export default function CloudJobDock({ uid, chatId, knownJobId, onWorkingChange, onTerminal }: {
  uid: string;
  chatId: string;
  /** The job this screen just enqueued (the subscription also finds it, this is instant). */
  knownJobId?: string | null;
  onWorkingChange?: (working: boolean, stop: (() => void) | null) => void;
  /** The focused job finished: the dashboard forgets it as this chat's stop target. */
  onTerminal?: (jobId: string) => void;
}) {
  const [jobs, setJobs] = useState<LiveJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [answer, setAnswer] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [stoppedIds, setStoppedIds] = useState<string[]>([]);
  const busyRef = useRef(false);

  useEffect(() => {
    setJobs([]); setDismissed([]); setStoppedIds([]); setErr(""); setAnswer("");
    return subscribeChatJobs(uid, chatId, setJobs);
  }, [uid, chatId]);

  // What to show: a job waiting for the owner first, then the newest running
  // job, then a job that just failed. A known just-enqueued job wins ties.
  const focus: LiveJob | null = useMemo(() => {
    const live = jobs.filter((j) => !jobUiState(j).terminal);
    const waiting = live.find((j) => j.state === "waiting_approval");
    if (waiting) return waiting;
    if (live.length) return live.find((j) => j.id === knownJobId) ?? live[0];
    const newest = jobs[0];
    if (
      newest && (newest.state === "failed" || newest.state === "cancelled") &&
      !dismissed.includes(newest.id) &&
      Date.now() - Number(newest.updatedAt ?? newest.createdAt ?? 0) < FAILED_SHOWN_MS
    ) return newest;
    return null;
  }, [jobs, knownJobId, dismissed]);

  const ui = focus ? jobUiState(focus) : null;
  const fid = focus?.id ?? "";
  const stoppedNow = Boolean(focus && stoppedIds.includes(focus.id));
  const canStop = Boolean(focus && ui && !ui.terminal && !stoppedNow);

  useEffect(() => { setErr(""); setAnswer(""); }, [fid, focus?.state]);

  // avatars show the working look while a cloud job runs
  useEffect(() => {
    if (!ui?.working) return;
    return beginActivity();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui?.working]);

  const act = useCallback(async (fn: () => Promise<void>) => {
    if (busyRef.current) return; // a double-tap must not answer the same card twice
    busyRef.current = true;
    setBusy(true); setErr("");
    try { await fn(); }
    catch (e) { setErr(friendlyErrorText(e, "That did not work. Please try again.")); }
    finally { busyRef.current = false; setBusy(false); }
  }, []);

  // the square button in the message box stops this job; the pill hides at
  // once, the sandbox winds down behind it (agent polls stopRequested)
  useEffect(() => {
    if (!onWorkingChange) return;
    if (!canStop || !fid) { onWorkingChange(false, null); return; }
    onWorkingChange(true, () => {
      setStoppedIds((prev) => (prev.includes(fid) ? prev : [...prev, fid]));
      void act(() => stopJob(fid));
    });
  }, [canStop, fid, act, onWorkingChange]);
  useEffect(() => () => onWorkingChange?.(false, null), [onWorkingChange]);

  const terminalId = focus && ui?.terminal ? focus.id : "";
  useEffect(() => { if (terminalId) onTerminal?.(terminalId); }, [terminalId, onTerminal]);

  if (!focus || !ui) return null;

  if (ui.terminal) {
    return (
      <div className="rb-in scroll-mb-6 pt-4" role="status" aria-live="polite">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 break-words text-xs text-muted">{ui.finalText}</p>
          <button
            className="shrink-0 rounded-md p-1 text-muted hover:bg-panel2 hover:text-ink"
            onClick={() => setDismissed((d) => [...d, focus.id])}
            aria-label="Close"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
        {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
      </div>
    );
  }

  const sendAnswer = () => {
    const text = answer.trim();
    if (text) void act(() => approveJob(focus.id, text));
  };

  return (
    <div className="rb-in scroll-mb-6 pt-4" role="status" aria-live="polite">
      {!stoppedNow && (
        <div className="flex items-center gap-3">
          <DotsPill />
          <p className="min-w-0 truncate text-xs text-muted">{ui.waiting ? "Waiting for you" : ui.label}</p>
        </div>
      )}

      {ui.waiting && (
        <div className="mt-2 rounded-2xl border border-line bg-panel px-3.5 py-3">
          <p className="whitespace-pre-wrap break-words text-sm text-ink">{ui.question}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btnMain} disabled={busy} onClick={() => void act(() => approveJob(focus.id, "yes"))}>
              <Check size={13} aria-hidden="true" />Approve
            </button>
            <button className={btnSoft} disabled={busy} onClick={() => void act(() => approveJob(focus.id, "no"))}>
              <X size={13} aria-hidden="true" />Decline
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              className={field}
              placeholder="Or type your answer…"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendAnswer(); }}
              aria-label="Your answer"
            />
            <button className={btnMain} disabled={busy || !answer.trim()} onClick={sendAnswer} aria-label="Send answer">
              <Send size={13} aria-hidden="true" />Send
            </button>
          </div>
          <p className="mt-2 text-[11px] text-muted">Nothing runs until you answer. You can close the app — this card will be here when you return.</p>
        </div>
      )}
      {err && <p className="mt-1.5 text-xs text-red-400">{err}</p>}
    </div>
  );
}
