"use client";

// First-run onboarding: auto-shown once ever (durable per-account server state, see
// lib/onboarding-core), only for a brand-new account with no AI yet. Skip is always
// there, and every exit is final — Settings carries the same connect routes after.
// Step 1 connect AI (ChatGPT plan / Claude / own key) -> Step 2 connect tools -> Step 3 give it a computer.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, ExternalLink, KeyRound, Loader2, ShieldCheck, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { useAccess } from "@/lib/billing-client";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import ChatGptSignIn from "@/components/dashboard/ChatGptSignIn";
import PlanConnect from "@/components/dashboard/PlanConnect";
import LocalAgentsLink from "@/components/dashboard/LocalAgentsLink";
import { E2B_SIGNUP_URL, ONBOARD_STEPS, hasAiConnected, looksLikeE2bKey, nextStep, onboardingBackfillState, prevStep, providerKeyError, shouldShowOnboarding, type OnboardStep, type OnboardingServerState } from "@/lib/onboarding-core";
import { fetchOnboardingState, saveOnboardingState } from "@/lib/onboarding-client";
import { SETUP_STATE_KEY, bestFirstTask, serializeSetupState, setupProgress } from "@/lib/setup-minute-core";
import SetupTools from "@/components/onboarding/SetupTools";
import { track } from "@/lib/analytics";
import BrandLogo from "@/components/rich/BrandLogo";
import { brandByName } from "@/lib/brand-logos";
import { friendlyErrorText } from "@/lib/friendly-error";

/** Real brand logo in a clean white tile (stays white in dark mode so the logo always reads). */
function Logo({ name, size = 44 }: { name: string; size?: number }) {
  const b = brandByName(name);
  return <BrandLogo brand={b} name={b?.label ?? name} color={b?.color ?? "#6d5cff"} size={size} />;
}

const btn = "flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] text-[14.5px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(109,92,255,0.85)] disabled:opacity-50";
const ghost = "flex h-12 items-center justify-center rounded-full border border-line px-5 text-[14px] font-medium text-muted";
const input = "h-12 w-full rounded-2xl border border-line bg-bg px-4 text-[14px] text-ink placeholder:text-faint focus:border-[#6d5cff] focus:outline-none";

export default function Onboarding({ forceStep }: { forceStep?: OnboardStep } = {}) {
  const { user } = useAuth();
  const { apiKeys, loading: keysLoading, keysError, saveProviderKey, saveE2bKey, e2bKey } = useKeys();
  const access = useAccess();
  const [step, setStep] = useState<OnboardStep>(forceStep ?? "ai");
  const [open, setOpen] = useState(Boolean(forceStep));
  const [route, setRoute] = useState<"chatgpt" | "claudeplan" | "chatgptplan" | "claude" | "key">("claudeplan");
  const [claudeKey, setClaudeKey] = useState("");
  const [provider, setProvider] = useState<ProviderId>("openai");
  const [ownKey, setOwnKey] = useState("");
  const [e2b, setE2b] = useState("");
  const [busy, setBusy] = useState(false);
  const [connectedTools, setConnectedTools] = useState<string[]>([]);
  const connectedRef = useRef<string[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const started = useRef(Boolean(forceStep));
  // Refs, not state, guard the async actions: two taps in the same tick both read
  // busy=false / the same step, and used to save twice and skip a whole step.
  const busyRef = useRef(false);
  const stepRef = useRef<OnboardStep>(forceStep ?? "ai");
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flag = user ? `av:onboarded:${user.uid}` : "";
  const stepFlag = user ? `av:onboard-step:${user.uid}` : "";
  const setupFlag = user ? SETUP_STATE_KEY(user.uid) : "";
  const saveSetup = (next: OnboardStep, tools: string[]) => {
    try {
      if (forceStep || !setupFlag) return;
      localStorage.setItem(setupFlag, serializeSetupState({ step: next, connectedTools: tools, updatedAt: Date.now() }));
      if (stepFlag) localStorage.setItem(stepFlag, next);
    } catch { /* private mode */ }
  };
  const goTo = (next: OnboardStep) => {
    stepRef.current = next;
    setStep(next); setErr(""); setNote("");
    saveSetup(next, connectedRef.current);
  };
  const onToolsConnected = (ids: string[]) => {
    connectedRef.current = ids;
    setConnectedTools(ids);
    saveSetup(stepRef.current, ids);
  };
  const advance = () => goTo(nextStep(stepRef.current));
  const back = () => { if (!busyRef.current) goTo(prevStep(stepRef.current)); };

  // Auto-show exactly once, ever. Nothing renders until the per-account server
  // state resolves (no flash), and any recorded state — seen, skipped or done —
  // keeps it closed on every device. localStorage is only a fast cache: iOS
  // home-screen storage is separate and evictable, which is why this panel used
  // to come back on every open. A saved mid-setup step counts as seen, not as a
  // reason to reopen; connecting later happens in Settings.
  const checkedFor = useRef("");
  const checkingFor = useRef("");
  useEffect(() => {
    if (forceStep || !user || keysLoading || checkedFor.current === user.uid || checkingFor.current === user.uid) return;
    // Trial-only: the trial screen comes first. Onboarding (connect AI/tools)
    // shows once a trial/plan is active; nothing is marked seen before that.
    if (!access || access.access !== "paid") return;
    checkingFor.current = user.uid;
    const uid = user.uid;
    const created = user.metadata?.creationTime ? Date.parse(user.metadata.creationTime) : null;
    const dismissed = (() => {
      try { return Boolean(localStorage.getItem(flag) || localStorage.getItem(setupFlag) || localStorage.getItem(stepFlag)); }
      catch { return false; }
    })();
    void (async () => {
      const server = await fetchOnboardingState(uid);
      checkingFor.current = "";
      if (checkedFor.current === uid) return; // a parallel check already decided
      // Unknown server state: stay closed this open rather than nag; the next
      // open retries. (A brand-new user is delayed, never trapped — Settings
      // and the connect gate carry the same routes.)
      if (!server.ok) return;
      const accountCreatedAt = Number.isFinite(created) ? created : null;
      if (shouldShowOnboarding({ signedIn: true, keysLoading: false, keysError, apiKeys, dismissed, serverState: server.state, accountCreatedAt })) {
        checkedFor.current = uid;
        started.current = true;
        // Record "seen" the moment it shows, before any tap: closing the app
        // mid-setup must not bring it back next open.
        try { localStorage.setItem(flag, "seen"); } catch { /* private mode */ }
        void saveOnboardingState(uid, "seen");
        setOpen(true);
        return;
      }
      if (server.state) {
        checkedFor.current = uid;
        try { localStorage.setItem(flag, server.state); } catch { /* private mode */ }
        return;
      }
      // No server record and not showing (existing account, AI already
      // connected, or dismissed on this device): backfill once so other
      // devices stay quiet too. Null while keys failed to load — retry then.
      const backfill = onboardingBackfillState({ keysError, apiKeys, dismissed, accountCreatedAt });
      if (backfill) {
        checkedFor.current = uid;
        try { localStorage.setItem(flag, backfill); } catch { /* private mode */ }
        void saveOnboardingState(uid, backfill);
      }
    })();
  }, [user, keysLoading, keysError, apiKeys, flag, stepFlag, setupFlag, forceStep, access]);

  // ChatGPT sign-in connected (it sets the provider ref): move on by itself. Only on
  // that route, so going Back to change AI does not bounce straight forward again.
  useEffect(() => {
    if (open && step === "ai" && route === "chatgpt" && apiKeys.chatgpt) {
      track("ai_connected", { route: "chatgpt-plan" });
      goTo("tools");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, route, apiKeys.chatgpt]);

  useEffect(() => () => { if (advanceTimer.current) clearTimeout(advanceTimer.current); }, []);

  if (!open) return null;
  // Every exit records durable per-account state, so the panel never auto-shows
  // again. The local flag is just this device's cache of the same fact.
  const record = (state: OnboardingServerState) => {
    try { if (flag) localStorage.setItem(flag, state); } catch { /* private mode */ }
    if (user) void saveOnboardingState(user.uid, state);
  };
  const finish = () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    record("done");
    try {
      if (stepFlag) localStorage.removeItem(stepFlag);
      if (setupFlag) localStorage.removeItem(setupFlag);
    } catch { /* private mode */ }
    setClaudeKey(""); setOwnKey(""); setE2b("");
    setOpen(false);
  };
  // Closed midway (X / Finish later / Don't show again): skipped for good.
  // Plans and tools stay connectable any time in Settings — no auto-resume.
  const pause = () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    saveSetup(stepRef.current, connectedRef.current);
    record("skipped");
    setClaudeKey(""); setOwnKey(""); setE2b("");
    setOpen(false);
  };

  async function saveKey(p: ProviderId, value: string, routeName: string) {
    if (busyRef.current) return;
    const bad = providerKeyError(p, value);
    if (bad) { setErr(bad); return; }
    busyRef.current = true; setBusy(true); setErr("");
    try {
      await saveProviderKey(p, value.trim());
      track("ai_connected", { route: routeName });
      setClaudeKey(""); setOwnKey(""); // the pasted key does not stay on screen
      advance();
    } catch (e) { setErr(friendlyErrorText(e, "Could not save that key.")); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function setupPc() {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr(""); setNote("");
    try {
      if (!looksLikeE2bKey(e2b)) throw new Error("That does not look like an E2B key. It starts with e2b_ — copy it from your E2B dashboard.");
      await saveE2bKey(e2b.trim());
      setE2b("");
      setNote("Key saved securely. Your PC is ready — I will set it up myself the first time I use it.");
      // Stay busy until the advance fires, or a second tap re-saves / skips past it.
      advanceTimer.current = setTimeout(() => { busyRef.current = false; setBusy(false); advance(); }, 900);
      return;
    } catch (e) { setErr(friendlyErrorText(e, "Could not save the E2B key.")); }
    busyRef.current = false; setBusy(false);
  }

  const paid = access?.access === "paid";
  const meta = PROVIDERS.find((p) => p.id === provider)!;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/55 p-3 backdrop-blur-sm md:p-6" role="dialog" aria-label="Set up AgenticVenus">
      <div className="mx-auto my-4 w-full max-w-[560px] overflow-hidden rounded-[28px] border border-line bg-panel text-ink shadow-[0_40px_90px_-30px_rgba(16,16,20,0.6)] md:my-10">
        <div className="h-1 bg-gradient-to-r from-[#6d5cff] via-[#b04dff] to-[#ff6fae]" aria-hidden="true" />
        <div className="p-5 md:p-7">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="AgenticVenus" width={40} height={40} className="rounded-xl shadow-sm" />
            <div className="leading-tight">
              <div className="text-[16px] font-semibold tracking-tight">Welcome to AgenticVenus</div>
              <div className="text-[12.5px] text-muted">About a minute of setup, then I start working for you.</div>
            </div>
            <button onClick={pause} aria-label="Close setup" className="ml-auto flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted"><X size={17} /></button>
          </div>

          <ol className="mt-5 flex gap-1.5" aria-label="Setup progress">
            {ONBOARD_STEPS.map((s) => (
              <li key={s.id} className={`flex-1 rounded-full px-2 py-1.5 text-center text-[11.5px] font-semibold ${s.id === step ? "bg-[#6d5cff] text-white" : "bg-panel2 text-muted"}`}>{s.label}</li>
            ))}
          </ol>
          {(() => { const prog = setupProgress({ step, aiConnected: hasAiConnected(apiKeys), connectedTools, computerReady: paid || Boolean(e2bKey) }); return (
            <div className="mt-2.5">
              <p className="text-[12px] font-medium text-muted" aria-live="polite">{prog.line}</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel2" role="progressbar" aria-valuenow={prog.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Setup progress">
                <div className="h-full rounded-full bg-gradient-to-r from-[#6d5cff] to-[#ff6fae] transition-all" style={{ width: `${prog.percent}%` }} />
              </div>
            </div>
          ); })()}

          {err && <p role="alert" className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-500">{err}</p>}
          {note && <p role="status" className="mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-[13px]">{note}</p>}

          {step === "ai" && (
            <section className="mt-5">
              <h2 className="text-[20px] font-semibold tracking-tight">Run me on the AI you already pay for</h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">Pick one. You can change it any time in Settings, and nothing sends, posts or pays without your approval.</p>
              <div className="mt-4 grid gap-2" role="tablist" aria-label="AI route">
                {([
                  ["claudeplan", "claude", "Claude plan (Pro/Max)", "Coworkers run on your Claude plan — no API key bill"],
                  ["chatgptplan", "chatgpt", "ChatGPT plan (Plus/Pro)", "Coworkers run on your ChatGPT plan — Go is desktop-only"],
                  ["chatgpt", "chatgpt", "ChatGPT sign-in (chat)", "Sign in once — chat runs on your own plan"],
                  ["claude", "claude", "Claude API key", "Anthropic key — pay per use"],
                  ["key", "openrouter", "Own API key", "OpenAI, Gemini, Grok, OpenRouter and more"],
                ] as const).map(([id, brand, label, sub]) => (
                  <button key={id} role="tab" aria-selected={route === id} onClick={() => { setRoute(id); setErr(""); }}
                    className={`press flex items-center gap-3.5 rounded-3xl border p-3.5 text-left transition ${route === id ? "border-[#6d5cff] bg-[#6d5cff]/[0.06] ring-1 ring-[#6d5cff]/40" : "border-line hover:border-[#6d5cff]/50"}`}>
                    <Logo name={brand} size={44} />
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold tracking-tight">{label}</span>
                      <span className="block text-[12.5px] leading-snug text-muted">{sub}</span>
                    </span>
                    <span className={`ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${route === id ? "bg-[#6d5cff] text-white" : "border border-line text-transparent"}`}><Check size={14} /></span>
                  </button>
                ))}
              </div>

              {route === "claudeplan" && (
                <div className="mt-4"><PlanConnect engine="claude-plan" onConnected={() => { if (stepRef.current === "ai") { track("ai_connected", { route: "claude-plan" }); advance(); } }} /></div>
              )}
              {route === "chatgptplan" && (
                <div className="mt-4"><PlanConnect engine="chatgpt-plan" onConnected={() => { if (stepRef.current === "ai") { track("ai_connected", { route: "chatgpt-plan-coworkers" }); advance(); } }} /></div>
              )}

              {route === "chatgpt" && (
                <div className="mt-4">
                  <p className="mb-3 flex items-start gap-2 text-[13.5px] leading-relaxed text-muted"><Sparkles size={16} className="mt-0.5 shrink-0 text-[#6d5cff]" /> Direct working button: sign in once and I run on your ChatGPT plan. No API key, no extra bill from us.</p>
                  <ChatGptSignIn />
                </div>
              )}

              {route === "claude" && (
                <div className="mt-4 space-y-3">
                  <p className="text-[13.5px] leading-relaxed text-muted"><b className="text-ink">Claude (API key)</b> powers my chat and Claude Code-style coding here. Paste an Anthropic key and I start right away.</p>
                  <input type="password" value={claudeKey} onChange={(e) => setClaudeKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" spellCheck={false} maxLength={512} className={input} />
                  <button className={btn} disabled={busy || !claudeKey.trim()} onClick={() => saveKey("anthropic", claudeKey, "claude-api-key")}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Connect Claude and continue <ArrowRight size={15} />
                  </button>
                  <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[13px] font-medium text-[#6d5cff]">Get an Anthropic key <ExternalLink size={13} /></a>
                  <div className="rounded-2xl bg-panel2 p-3.5 text-[12.5px] leading-relaxed text-muted">
                    Have a Claude Pro/Max plan? Use the Claude plan card above — coworkers run through the official Claude Code tool on your own cloud computer. Plan limits apply.
                  </div>
                </div>
              )}

              {route === "key" && (
                <div className="mt-4 space-y-3">
                  <p className="flex items-start gap-2 text-[13.5px] leading-relaxed text-muted"><KeyRound size={16} className="mt-0.5 shrink-0 text-[#6d5cff]" /> Bring any provider key. It is encrypted in your vault and only used for your work.</p>
                  <div className="flex items-center gap-3">
                    <Logo name={provider} size={44} />
                    <select value={provider} onChange={(e) => { setProvider(e.target.value as ProviderId); setOwnKey(""); setErr(""); }} className={input} aria-label="Provider">
                      {PROVIDERS.filter((p) => p.id !== "chatgpt").map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  <input type="password" value={ownKey} onChange={(e) => setOwnKey(e.target.value)} placeholder={meta.placeholder || "Paste your API key"} autoComplete="off" spellCheck={false} maxLength={512} className={input} />
                  <button className={btn} disabled={busy || !ownKey.trim()} onClick={() => saveKey(provider, ownKey, `api-key-${provider}`)}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Connect and continue <ArrowRight size={15} />
                  </button>
                  <a href={meta.keysUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[13px] font-medium text-[#6d5cff]">Get a {meta.label} key <ExternalLink size={13} /></a>
                </div>
              )}

              <div className="mt-4">
                <LocalAgentsLink showWebNote />
              </div>
            </section>
          )}

          {step === "tools" && (
            <section className="mt-5">
              <h2 className="text-[20px] font-semibold tracking-tight">Connect these tools so I understand your work</h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">One click per tool — you sign in on its own page, and the moment it connects I show you the first useful job as a simple Yes / No card, right here. Nothing runs without your yes.</p>
              <div className="mt-4"><SetupTools initialConnected={connectedTools} onConnectedChange={onToolsConnected} /></div>
              <div className="mt-4 flex gap-2">
                <button className={ghost} onClick={back}><ArrowLeft size={15} /> Back</button>
                <button className={`${btn} flex-1`} onClick={advance}>Continue <ArrowRight size={15} /></button>
                <button className={ghost} onClick={pause}>Finish later</button>
              </div>
            </section>
          )}

          {step === "computer" && (
            <section className="mt-5">
              <div className="flex items-center gap-3.5">
                <Logo name="e2b" size={44} />
                <div>
                  <h2 className="text-[20px] font-semibold tracking-tight">Give me a computer to work on</h2>
                  <p className="text-[12.5px] text-muted">Powered by E2B cloud computers</p>
                </div>
              </div>
              {paid ? (
                <>
                  <p className="mt-2 rounded-2xl bg-panel2 p-4 text-[13.5px] leading-relaxed">Your plan includes the cloud computer — nothing to do. I set it up myself when a job needs it.</p>
                  <div className="mt-4 flex gap-2">
                    <button className={ghost} onClick={back}><ArrowLeft size={15} /> Back</button>
                    <button className={`${btn} flex-1`} onClick={advance}>Finish <ArrowRight size={15} /></button>
                  </div>
                </>
              ) : e2bKey ? (
                <>
                  <p className="mt-2 rounded-2xl bg-panel2 p-4 text-[13.5px] leading-relaxed">Your computer is already connected. I will set it up myself the first time I use it.</p>
                  <div className="mt-4 flex gap-2">
                    <button className={ghost} onClick={back}><ArrowLeft size={15} /> Back</button>
                    <button className={`${btn} flex-1`} onClick={advance}>Finish <ArrowRight size={15} /></button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">Optional: paste your own E2B key here and I will set up your PC myself. The key stays encrypted in your vault and the computer is billed to your own E2B account. Your plan already includes a cloud computer.</p>
                  <a href={E2B_SIGNUP_URL} target="_blank" rel="noreferrer" className={`${btn} mt-4`}>Get your E2B key <ExternalLink size={15} /></a>
                  <input type="password" value={e2b} onChange={(e) => setE2b(e.target.value)} placeholder="e2b_…" autoComplete="off" spellCheck={false} maxLength={128} className={`${input} mt-3`} />
                  <button className={`${btn} mt-3`} disabled={busy || !e2b.trim()} onClick={setupPc}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Set up my PC
                  </button>
                  <div className="mt-3 flex gap-2">
                    <button className={ghost} onClick={back}><ArrowLeft size={15} /> Back</button>
                    <button className={`${ghost} flex-1`} onClick={advance}>Skip — I will add it later</button>
                  </div>
                </>
              )}
            </section>
          )}

          {step === "done" && (
            <section className="mt-5 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500"><Check size={26} /></span>
              <h2 className="mt-3 text-[20px] font-semibold tracking-tight">You are set. I am on it.</h2>
              {(() => { const first = bestFirstTask(connectedTools); return (
                <p className="mx-auto mt-1.5 max-w-[420px] text-[13.5px] leading-relaxed text-muted">
                  {first
                    ? <>Your first job is already prepared: <b className="text-ink">{first.title}</b> Just say yes on the card and I start.</>
                    : "Connect Gmail any time and I will find the work waiting in your inbox and ask before I touch anything. Just say yes."}
                </p>
              ); })()}
              <button className={`${btn} mt-5`} onClick={finish}>Open my dashboard <ArrowRight size={15} /></button>
              <Link href="/marketplace" onClick={finish} className="mt-3 block text-[13px] font-medium text-[#6d5cff]">Or add a ready-made coworker — it arrives with its first task prepared</Link>
            </section>
          )}

          <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[12px] text-muted"><ShieldCheck size={14} className="text-emerald-500" /> Nothing sends, posts or pays without your approval.</p>
          <p className="mt-2 text-center text-[12px] text-muted">Shown once — connect your AI plan and tools any time in Settings.</p>
          <button type="button" onClick={pause} className="mx-auto mt-2 block text-[12px] font-medium text-muted underline-offset-2 hover:underline">Don&apos;t show setup again</button>
        </div>
      </div>
    </div>
  );
}
