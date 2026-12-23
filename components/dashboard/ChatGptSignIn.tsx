"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, LogOut } from "lucide-react";
import { useKeys } from "@/lib/keys-context";
import { friendlyErrorText } from "@/lib/friendly-error";

type Status = { enabled: boolean; connected: boolean; email: string | null; redirectUri?: string };
type DesktopResult = { ok: boolean; callback?: string; error?: string; fallback?: boolean };
type DesktopBridge = { chatgptSignIn?: (url: string) => Promise<DesktopResult>; chatgptCancel?: () => Promise<void> };

/** Inside the AgenticVenus PC app the app itself catches OpenAI's redirect, so nothing has to be copied. */
const desktopBridge = (): DesktopBridge | null => {
  if (typeof window === "undefined") return null;
  const d = (window as unknown as { venusDesktop?: DesktopBridge }).venusDesktop;
  return d && typeof d.chatgptSignIn === "function" ? d : null;
};

async function api(body: Record<string, unknown>) {
  const res = await fetch("/api/chatgpt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "Something went wrong.");
  return d;
}

/**
 * "Sign in with ChatGPT": use the person's own ChatGPT plan for AgenticVenus (billed to that plan, no API key).
 * PC app: one click. The app opens the sign-in in the browser, catches the redirect itself and finishes.
 * Website: OpenAI only redirects to a loopback address, so the last step is: copy the address of the page that
 * does not open, and paste it here.
 */
export default function ChatGptSignIn() {
  const { setProviderRef } = useKeys();
  const [status, setStatus] = useState<Status | null>(null);
  const [step, setStep] = useState<"idle" | "waiting" | "paste">("idle");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false); // paste auto-finish + a tap can race; the code works once

  const load = useCallback(async () => {
    try { setStatus(await api({ action: "status" })); } catch { setStatus({ enabled: false, connected: false, email: null }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function start() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(null);
    try {
      const { url } = await api({ action: "start" });
      const desk = desktopBridge();
      if (desk) {
        // PC app: the app catches the redirect, then the same server step as the paste flow finishes it
        setStep("waiting"); setBusy(false);
        const r = await desk.chatgptSignIn!(url);
        if (r.ok && r.callback) { busyRef.current = false; await finish(r.callback); return; }
        if (r.fallback) { window.open(url, "_blank", "noopener,noreferrer"); setError(r.error || null); setStep("paste"); busyRef.current = false; return; }
        setStep("idle");
        if (r.error && !/cancel|replaced|closed/i.test(r.error)) setError(r.error);
        busyRef.current = false;
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
      setStep("paste");
    } catch (e) { setError(friendlyErrorText(e, "Could not start the sign-in.")); setStep("idle"); }
    busyRef.current = false;
    setBusy(false);
  }

  function cancelWaiting() {
    void desktopBridge()?.chatgptCancel?.();
    setStep("idle"); setError(null);
  }

  async function finish(value?: string) {
    const text = (value ?? pasted).trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(null);
    try {
      await api({ action: "complete", callback: text });
      setProviderRef("chatgpt", "vault:provider.chatgpt");
      setPasted(""); setStep("idle");
      await load();
    } catch (e) {
      // a sign-in code works only once, so pasting the same address again can never succeed: go back to the start button
      setError(friendlyErrorText(e, "Could not finish the sign-in."));
      setPasted(""); setStep("idle");
    }
    await load(); // the sign-in may have gone through even if the answer was an error
    busyRef.current = false;
    setBusy(false);
  }

  async function disconnect() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(null);
    try { await api({ action: "disconnect" }); setProviderRef("chatgpt", null); await load(); }
    catch (e) { setError(friendlyErrorText(e, "Could not disconnect.")); }
    busyRef.current = false;
    setBusy(false);
  }

  if (!status) return <div className="mb-3 flex items-center gap-2 rounded-lg border border-line p-3 text-xs text-muted"><Loader2 size={13} className="animate-spin" /> Checking ChatGPT sign-in…</div>;

  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm text-ink">ChatGPT plan</span>
        {status.connected && <span className="text-[11px] text-avatar-teal">Connected{status.email ? ` · ${status.email}` : ""}</span>}
      </div>
      <p className="mb-2 text-xs leading-relaxed text-muted">
        Use the ChatGPT plan you already pay for. Requests are billed to your ChatGPT plan, no API key needed. This is separate from the OpenAI API key below.
      </p>

      {error && <p className="mb-2 rounded-md border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{error}</p>}

      {status.connected ? (
        <button onClick={disconnect} disabled={busy} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs text-muted hover:text-ink disabled:opacity-50">
          <LogOut size={13} /> Disconnect ChatGPT
        </button>
      ) : !status.enabled ? (
        <button disabled className="w-full cursor-not-allowed rounded-md border border-line px-3 py-2 text-xs text-faint">
          Sign in with ChatGPT is not enabled on this server yet
        </button>
      ) : step === "waiting" ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-xs leading-relaxed text-muted">
            <Loader2 size={13} className="animate-spin" /> Approve in the browser tab that just opened. This app finishes the sign-in by itself.
          </p>
          <button onClick={cancelWaiting} className="rounded-md border border-line px-3 py-1.5 text-xs text-muted hover:text-ink">Cancel</button>
        </div>
      ) : step === "idle" ? (
        <button onClick={start} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-md bg-white px-3 py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />} Sign in with ChatGPT
        </button>
      ) : (
        <div className="space-y-2">
          <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-muted">
            <li>Sign in and approve in the ChatGPT tab that just opened.</li>
            <li>The next page will say it <b>can&apos;t be reached</b> (it starts with <code className="text-ink">{status.redirectUri?.split("/auth")[0] ?? "http://127.0.0.1:1455"}</code>). That is expected.</li>
            <li>Copy the full address from that tab&apos;s address bar and paste it here <b>right away</b>. The code is short-lived, and pasting finishes the sign-in by itself.</li>
          </ol>
          <input
            value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" spellCheck={false} maxLength={2048}
            onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[?&]code=/.test(t)) { e.preventDefault(); setPasted(t); finish(t); } }} placeholder="http://127.0.0.1:1455/auth/callback?code=…"
            className="w-full rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink placeholder:text-faint focus:border-gold"
          />
          <div className="flex gap-2">
            <button onClick={() => finish()} disabled={busy || !pasted.trim()} className="flex flex-1 items-center justify-center gap-2 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50">
              {busy && <Loader2 size={13} className="animate-spin" />} Finish sign-in
            </button>
            <button onClick={() => { setStep("idle"); setPasted(""); setError(null); }} className="rounded-md border border-line px-3 py-1.5 text-xs text-muted hover:text-ink">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
