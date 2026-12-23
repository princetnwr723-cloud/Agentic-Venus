"use client";

// The "Fix it" experience, mounted ONCE for the whole app (app/layout.tsx):
//   <AutoRepair />        installs the repair layer and shows a small tray with a Fix it button for every failure it caught
//   <FixItButton />       the same button inline (used under a failed message in the chat)
//   <FixBoundary>         a crashed screen repairs itself (retries the render, clears temporary data) instead of a white page
import { Component, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronDown, Loader2, Wrench, X } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { getModelPref } from "@/lib/model-pref";
import type { ProviderId } from "@/lib/providers";
import { friendlyErrorText } from "@/lib/friendly-error";
import {
  approveRepair, dismiss, getFailures, installAutoRepair, metrics, patch, recoverApp, report, requestFix, runClientAction, subscribe,
  type Failure, type ModelCtx,
} from "@/lib/autorepair/client";

type Update = (p: Partial<Failure>) => void;
type Handlers = { onResend?: (text: string) => void };

/** The model the repair agent may think with: the one the owner picked, with the key they saved. */
function useModelCtx(): ModelCtx {
  const { apiKeys } = useKeys();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const pref = mounted ? getModelPref() : null; // mounted guard: localStorage never shapes the first render (hydration)
  const provider = (pref?.provider ?? (Object.keys(apiKeys)[0] as ProviderId | undefined)) as ProviderId | undefined;
  const key = provider ? apiKeys[provider] : undefined;
  const model = pref?.provider === provider && pref?.model ? pref.model : undefined;
  return provider && key && model ? { provider, model, apiKey: key } : {};
}

const refreshToken = async () => { if (auth.currentUser) await auth.currentUser.getIdToken(true); };

/** The whole repair, step by step. Both the tray and the inline button use it. */
async function runFix(f: Failure, update: Update, m: ModelCtx, h: Handlers): Promise<void> {
  update({ state: "fixing", message: "Looking at what went wrong…", steps: [] });
  const r = await requestFix(f, m);
  switch (r.status) {
    case "fixed": update({ state: "fixed", message: friendlyErrorText(r.message), steps: r.steps }); return;
    case "approval": update({ state: "approval", message: r.message, steps: r.steps, ...(r.approval ? { approval: r.approval } : {}) }); return;
    case "needs_you": update({ state: "needs_you", message: r.message, steps: r.steps, ...(r.action ? { action: r.action } : {}) }); return;
    case "resend": update({ state: "fixed", message: r.message, steps: r.steps }); h.onResend?.(r.followUp ?? ""); return;
    case "client": {
      update({ message: r.message, steps: r.steps });
      const done = r.action ? await runClientAction(f, r.action, refreshToken) : null;
      update(done ? { state: done.ok ? "fixed" : "gave_up", message: done.message } : { state: "gave_up", message: "This one needs a refresh of the page." });
      return;
    }
    default: update({ state: "gave_up", message: r.message, steps: r.steps });
  }
}

const copyReport = (f: Failure) => {
  const t = [`Kind: ${f.kind}`, f.tool ? `Tool: ${f.tool.name}` : "", f.http ? `Request: ${f.http.method} ${f.http.url} -> ${f.http.status}` : "", `Error: ${f.detail}`, f.steps?.length ? `Tried: ${f.steps.join("; ")}` : "", `When: ${new Date(f.at).toISOString()}`].filter(Boolean).join("\n");
  try { void navigator.clipboard?.writeText(t); } catch { /* clipboard blocked */ }
};

function Steps({ steps }: { steps?: string[] }) {
  const [open, setOpen] = useState(false);
  if (!steps?.length) return null;
  return (
    <div className="mt-1.5">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 text-[11px] text-faint hover:text-muted">
        What I tried <ChevronDown size={11} className={open ? "rotate-180" : ""} />
      </button>
      {open && <ul className="mt-1 space-y-0.5 text-[11px] text-muted">{steps.map((s, i) => <li key={i}>• {s}</li>)}</ul>}
    </div>
  );
}

/** The state line + buttons of one failure (shared by the tray and the inline button). */
function Body({ f, onFix, onApprove, onDone, compact }: { f: Failure; onFix: () => void; onApprove: () => void; onDone?: () => void; compact?: boolean }) {
  const busy = f.state === "fixing";
  return (
    <div className="min-w-0 flex-1">
      {!compact && <p className="text-[13px] font-medium text-ink">{friendlyErrorText(f.title)}</p>}
      {/* the raw detail is for logs/support copy only: it is never rendered (no codes, no jargon) */}
      {f.message && f.state !== "open" && <p className={`${compact ? "" : "mt-0.5"} text-[12px] ${f.state === "fixed" ? "text-avatar-teal" : f.state === "gave_up" ? "text-red-300" : "text-muted"}`}>{friendlyErrorText(f.message)}</p>}
      {f.state === "approval" && f.approval && <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-panel2 p-2 text-[11px] text-muted">{f.approval.summary}</pre>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {(f.state === "open" || f.state === "gave_up" || f.state === "needs_you") && (
          <button type="button" onClick={onFix} className="inline-flex items-center gap-1.5 rounded-full bg-gold px-3 py-1 text-[12px] font-semibold text-black transition-opacity hover:opacity-90">
            <Wrench size={12} /> {f.state === "open" ? "Fix it" : f.state === "needs_you" ? "I did it, check again" : "Try again"}
          </button>
        )}
        {busy && <span className="inline-flex items-center gap-1.5 text-[12px] text-muted"><Loader2 size={13} className="animate-spin" /> Fixing…</span>}
        {f.state === "approval" && (
          <>
            <button type="button" onClick={onApprove} className="inline-flex items-center gap-1 rounded-full bg-gold px-3 py-1 text-[12px] font-semibold text-black hover:opacity-90"><Check size={12} /> Approve and run</button>
            {onDone && <button type="button" onClick={onDone} className="rounded-full border border-line px-3 py-1 text-[12px] text-muted hover:text-ink">Skip</button>}
          </>
        )}
        {f.state === "gave_up" && <button type="button" onClick={() => copyReport(f)} className="text-[11px] text-faint underline hover:text-muted">Copy error details</button>}
      </div>
      <Steps steps={f.steps} />
    </div>
  );
}

/** Approval of a repaired write: runs exactly the call the server stored, nothing the browser sends. */
async function approve(f: Failure, update: Update) {
  if (!f.approval) return;
  update({ state: "fixing", message: "Running the repaired action…" });
  const r = await approveRepair(f.approval.repairId);
  update({ state: r.status === "fixed" ? "fixed" : "gave_up", message: r.message, steps: r.result ? [...(f.steps ?? []), r.result.slice(0, 200)] : f.steps });
}

// ---------- the tray ----------
const useFailures = () => useSyncExternalStore(subscribe, getFailures, getFailures);

export default function AutoRepair() {
  const { user } = useAuth();
  const m = useModelCtx();
  const failures = useFailures();
  const [hidden, setHidden] = useState(false);

  useEffect(() => installAutoRepair(), []);

  // a repaired item goes away by itself
  useEffect(() => {
    const t = failures.filter((f) => f.state === "fixed").map((f) => setTimeout(() => dismiss(f.id), 6000));
    return () => t.forEach(clearTimeout);
  }, [failures]);

  // a request the owner cannot fix stays quiet unless they are signed in (the landing page must never show a tray)
  if (!user || hidden || !failures.length) return null;
  const resend = (f: Failure) => (text: string) => window.dispatchEvent(new CustomEvent("av:resend", { detail: { chatId: f.chatId, text } }));

  return (
    <div className="pointer-events-none fixed bottom-4 right-[calc(var(--art-w,0px)+1rem)] z-[60] flex w-[min(92vw,360px)] flex-col gap-2" role="region" aria-label="Problems the app can fix">
      {failures.slice(0, 3).map((f) => (
        <div key={f.id} className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-line bg-panel p-3 shadow-panel">
          <AlertTriangle size={16} className={`mt-0.5 shrink-0 ${f.state === "fixed" ? "text-avatar-teal" : "text-avatar-amber"}`} />
          <Body f={f} onFix={() => void runFix(f, (p) => patch(f.id, p), m, { onResend: resend(f) })} onApprove={() => void approve(f, (p) => patch(f.id, p))} onDone={() => dismiss(f.id)} />
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(f.id)} className="rounded-md p-1 text-faint hover:bg-panel2 hover:text-ink"><X size={13} /></button>
        </div>
      ))}
      {failures.length > 3 && <p className="pointer-events-auto self-end rounded-full bg-panel px-2.5 py-1 text-[11px] text-muted shadow-panel">+{failures.length - 3} more · <button className="underline" onClick={() => setHidden(true)}>hide</button></p>}
      {metrics.silentHealed > 0 && <p className="pointer-events-none self-end text-[10px] text-faint">{metrics.silentHealed} temporary problem{metrics.silentHealed === 1 ? "" : "s"} repaired by itself</p>}
    </div>
  );
}

// ---------- the inline button ----------
export function FixItButton({ chatId, text, runId, kind = "chat", onResend, className = "" }: {
  chatId: string; text: string; runId?: string; kind?: "chat" | "run"; onResend?: (followUp: string) => void; className?: string;
}) {
  const m = useModelCtx();
  const [f, setF] = useState<Failure>(() => ({
    id: "inline", sig: "inline", kind, title: "", detail: text.slice(0, 240), at: Date.now(), chatId, state: "open", ...(runId ? { run: { runId } } : {}),
  }));
  const update = useCallback<Update>((p) => setF((x) => ({ ...x, ...p })), []);
  return (
    <div className={`mt-2 rounded-xl border border-avatar-amber/30 bg-avatar-amber/5 px-3 py-2 ${className}`}>
      <Body f={f} compact onFix={() => void runFix(f, update, m, { onResend })} onApprove={() => void approve(f, update)} onDone={() => update({ state: "open", message: "" })} />
    </div>
  );
}

/** Report a failure from any code: `reportFailure({ kind: "tool", tool: {...} })`. It appears in the tray with a Fix it button. */
export const reportFailure = report;

// ---------- a crashed screen repairs itself ----------
type BProps = { children: ReactNode };
type BState = { error: Error | null; tries: number };
export class FixBoundary extends Component<BProps, BState> {
  state: BState = { error: null, tries: 0 };
  static getDerivedStateFromError(error: Error): Partial<BState> { return { error }; }
  componentDidCatch(error: Error) {
    const msg = String(error?.message ?? "");
    if (/chunkloaderror|loading chunk|dynamically imported module|importing a module script|minified react error|hydration|text content does not match/i.test(msg)) { void recoverApp(); return; }
    // first crash: try once more by itself (a one-off bad render is common), after clearing temporary data
    if (this.state.tries < 1) {
      try { sessionStorage.clear(); } catch { /* blocked */ }
      setTimeout(() => this.setState((s) => ({ error: null, tries: s.tries + 1 })), 150);
      return;
    }
    report({ kind: "render", render: { message: msg, stack: String(error?.stack ?? "") } });
  }
  render() {
    if (!this.state.error || this.state.tries < 1) return this.state.error ? null : this.props.children;
    return (
      <div className="mx-auto mt-24 max-w-sm rounded-2xl border border-line bg-panel p-5 text-center">
        <p className="text-sm font-medium text-ink">This screen hit a problem.</p>
        <p className="mt-1 text-xs text-muted">Your chats and work are safe. Press the button and I will clear the temporary data and reopen it.</p>
        <button type="button" onClick={() => { void recoverApp().then((did) => { if (!did) this.setState({ error: null, tries: 0 }); }); }} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-gold px-4 py-1.5 text-[13px] font-semibold text-black"><Wrench size={13} /> Fix it</button>
      </div>
    );
  }
}
