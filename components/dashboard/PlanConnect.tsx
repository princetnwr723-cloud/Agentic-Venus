"use client";

// Connect a Claude Pro/Max or ChatGPT Plus/Pro plan so coworkers run on it
// (official CLI on the user's own cloud computer). See docs/PLAN_ENGINE.md.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ExternalLink, Loader2, ShieldCheck } from "lucide-react";
import BrandLogo from "@/components/rich/BrandLogo";
import { brandByName } from "@/lib/brand-logos";
import { GO_PLAN_NOTE, connectNext, type ConnectStep } from "@/lib/plan-engine-core";
import { useKeys } from "@/lib/keys-context";
import { friendlyErrorText } from "@/lib/friendly-error";

const btn = "flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] text-[14.5px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(109,92,255,0.85)] disabled:opacity-50";
const input = "h-12 w-full rounded-2xl border border-line bg-bg px-4 text-[14px] text-ink placeholder:text-faint focus:border-[#6d5cff] focus:outline-none";

async function api(body: Record<string, unknown>) {
  const res = await fetch("/api/plan-engine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "Something went wrong.");
  return d;
}
function Logo({ name }: { name: string }) {
  const b = brandByName(name);
  return <BrandLogo brand={b} name={b?.label ?? name} color={b?.color ?? "#6d5cff"} size={44} />;
}

export default function PlanConnect({ engine, onConnected }: { engine: "claude-plan" | "chatgpt-plan"; onConnected?: () => void }) {
  const { setProviderRef } = useKeys();
  const [step, setStep] = useState<ConnectStep>("idle");
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");
  const [codeInfo, setCodeInfo] = useState<{ jobId: string; url: string; code: string } | null>(null);
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);
  const busyRef = useRef(false);
  const isClaude = engine === "claude-plan";

  const load = useCallback(async () => {
    try {
      const s = await api({ action: "status" });
      const on = isClaude ? s.claudePlan : s.chatgptPlan;
      setConnected(Boolean(on));
      if (on) {
        setStep("connected");
        setProviderRef(isClaude ? "claudeplan" : "chatgptplan", isClaude ? "vault:provider.claudeplan" : "plan:codex");
      }
    } catch { /* status is best-effort */ } finally { setChecking(false); }
    // setProviderRef is a functional state update; depending on its identity would re-run the status check on every keys render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClaude]);
  useEffect(() => { load(); }, [load]);

  async function connectClaude() {
    if (busyRef.current || !token.trim()) return;
    busyRef.current = true;
    setStep((s) => connectNext(s === "error" ? "idle" : s, "start")); setErr("");
    try {
      setStep("awaiting-code");
      await api({ action: "connect-claude", token: token.trim() });
      setStep("verifying");
      setToken("");
      setProviderRef("claudeplan", "vault:provider.claudeplan");
      setConnected(true); setStep("connected"); onConnected?.();
    } catch (e) { setErr(friendlyErrorText(e, "Could not connect.")); setStep("error"); }
    finally { busyRef.current = false; }
  }

  async function startCodex() {
    if (busyRef.current) return;
    busyRef.current = true;
    setStep("starting"); setErr("");
    try {
      const d = await api({ action: "codex-start" });
      setCodeInfo(d); setStep("awaiting-code");
      if (d.url) window.open(d.url, "_blank", "noopener,noreferrer");
    } catch (e) { setErr(friendlyErrorText(e, "Could not start sign-in.")); setStep("error"); }
    finally { busyRef.current = false; }
  }
  async function finishCodex() {
    if (!codeInfo || busyRef.current) return;
    busyRef.current = true;
    setStep("verifying"); setErr("");
    try {
      const d = await api({ action: "codex-finish", jobId: codeInfo.jobId });
      if (d.connected) { setProviderRef("chatgptplan", "plan:codex"); setConnected(true); setStep("connected"); onConnected?.(); }
      else if (d.waiting) { setStep("awaiting-code"); setErr("Still waiting for approval. Approve in the browser, then tap I approved."); }
      else { setStep("error"); setErr(d.detail || "Sign-in did not finish. Start again — codes work only once."); }
    } catch (e) { setErr(friendlyErrorText(e, "Could not verify.")); setStep("error"); }
    finally { busyRef.current = false; }
  }

  if (checking && !connected) {
    return <p className="flex items-center gap-2 text-[13px] text-muted" role="status"><Loader2 size={15} className="animate-spin" /> Checking your {isClaude ? "Claude" : "ChatGPT"} plan connection…</p>;
  }
  if (connected || step === "connected") {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3.5 rounded-3xl border border-emerald-500/40 bg-emerald-500/[0.06] p-4">
          <Logo name={isClaude ? "claude" : "chatgpt"} />
          <div>
            <div className="flex items-center gap-1.5 text-[15px] font-semibold"><Check size={16} className="text-emerald-500" /> {isClaude ? "Claude plan connected" : "ChatGPT plan connected"}</div>
            <p className="text-[12.5px] text-muted">Coworkers now run on your {isClaude ? "Claude Pro/Max" : "ChatGPT Plus/Pro"} plan, through the official tool on your cloud computer. Plan limits apply.</p>
          </div>
        </div>
        {onConnected && (
          <button className={btn} onClick={onConnected}>Continue <ArrowRight size={15} /></button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3.5">
        <Logo name={isClaude ? "claude" : "chatgpt"} />
        <div>
          <div className="text-[15.5px] font-semibold tracking-tight">{isClaude ? "Claude plan (Pro/Max)" : "ChatGPT plan (Plus/Pro)"}</div>
          <p className="text-[12.5px] leading-snug text-muted">Coworkers run on your plan through the official {isClaude ? "Claude Code" : "Codex"} tool on your own cloud computer. No API key bill.</p>
        </div>
      </div>
      {err && <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-500">{err}</p>}
      {isClaude ? (
        <>
          <ol className="space-y-1.5 text-[13px] leading-relaxed text-muted">
            <li><b className="text-ink">1.</b> On your computer install Claude Code, then run <code className="rounded bg-panel2 px-1.5 py-0.5 text-[12px]">claude setup-token</code></li>
            <li><b className="text-ink">2.</b> Approve the sign-in with your Claude Pro/Max account.</li>
            <li><b className="text-ink">3.</b> Paste the token it prints here. It is encrypted in your vault and only used inside your cloud computer.</li>
          </ol>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste your Claude setup token" autoComplete="off" spellCheck={false} maxLength={512} className={input} />
          <button className={btn} disabled={!token.trim() || step === "verifying"} onClick={connectClaude}>
            {step === "verifying" ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Connect Claude plan <ArrowRight size={15} />
          </button>
        </>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-muted">{GO_PLAN_NOTE}</p>
          {(step === "awaiting-code" || step === "verifying") && codeInfo ? (
            <>
              <div className="rounded-2xl bg-panel2 p-4 text-center">
                <div className="text-[12px] text-muted">Approve in the browser with this one-time code</div>
                <div className="mt-1 text-[22px] font-bold tracking-[0.2em]">{codeInfo.code || "…"}</div>
                {codeInfo.url && <a href={codeInfo.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[13px] font-medium text-[#6d5cff]">Open sign-in page <ExternalLink size={13} /></a>}
              </div>
              <button className={btn} disabled={step === "verifying"} onClick={finishCodex}>{step === "verifying" ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} {step === "verifying" ? "Verifying…" : "I approved — connect"}</button>
            </>
          ) : (
            <button className={btn} disabled={step === "starting"} onClick={startCodex}>
              {step === "starting" ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={15} />} Connect ChatGPT plan
            </button>
          )}
        </>
      )}
      <p className="flex items-center gap-1.5 text-[12px] text-muted"><ShieldCheck size={14} className="text-emerald-500" /> Your login stays in your own cloud computer. Nothing sends, posts or pays without your approval.</p>
    </div>
  );
}
