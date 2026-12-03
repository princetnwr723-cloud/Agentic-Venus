"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Lock } from "lucide-react";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import { auth } from "@/lib/firebase";
import { fetchAccess, forgetAccess } from "@/lib/billing-client";
import { openGumroad } from "@/lib/gumroad-client";
import { TRIAL, planById } from "@/lib/plans";
import { isNativeApp } from "@/lib/native";

type Phase = "idle" | "opening" | "waiting" | "error";

const INCLUDED = [
  "Your own cloud computer, ready in seconds",
  "Chat, memory and skills",
  `${TRIAL.chats} chats to try your first teammates`,
  "Every tool, one use each",
];

/** The first screen after sign-in: there is no free plan, so every account starts here. */
export default function StartTrial() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pro = planById(TRIAL.plan);
  const [phase, setPhase] = useState<Phase>("idle");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [checking, setChecking] = useState(false);
  const [used, setUsed] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { if (!loading && !user) router.replace(isNativeApp() ? "/app-login" : "/"); }, [loading, user, router]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  useEffect(() => { if (user) void fetchAccess(user.uid, { fresh: true }).then((a) => a && setUsed(a.trialUsed)); }, [user]);

  if (!user) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;

  const home = () => router.replace(isNativeApp() ? "/m" : "/dashboard");

  async function check(sync: boolean): Promise<boolean> {
    forgetAccess();
    if (sync) {
      // ask the server to look at Gumroad itself, in case the payment ping was late
      try {
        const r = await fetch("/api/billing/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sync: true }) });
        const d = await r.json().catch(() => ({}));
        if (d?.syncNote) setNote(String(d.syncNote));
      } catch { /* try again */ }
    }
    const a = await fetchAccess(user!.uid, { fresh: true });
    if (a && a.access !== "none") {
      if (timer.current) clearInterval(timer.current);
      home();
      return true;
    }
    return false;
  }

  function watch() {
    if (timer.current) clearInterval(timer.current);
    const until = Date.now() + 10 * 60_000;
    let tick = 0;
    timer.current = setInterval(async () => {
      tick += 1;
      if (await check(tick % 4 === 0)) return;
      if (Date.now() > until && timer.current) clearInterval(timer.current);
    }, 5000);
  }

  async function start() {
    setErr(""); setPhase("opening");
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: TRIAL.plan, trial: true, email: user!.email }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.url) throw new Error(d?.error || "Could not start the checkout.");
      setUrl(d.url);
      openGumroad(d.url);
      setPhase("waiting");
      watch();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not start the checkout.");
      setPhase("error");
    }
  }

  async function checkNow() {
    setChecking(true);
    await check(true);
    setChecking(false);
  }

  const busy = phase === "opening" || phase === "waiting";
  const label = used ? `Subscribe to Pro · $${pro.price}/month` : `Start ${TRIAL.days}-day free trial`;

  return (
    <main className="relative min-h-screen overflow-hidden bg-bg px-5 pb-[calc(var(--sab)+24px)] pt-[calc(var(--sat)+20px)] text-ink">
      <div aria-hidden="true" className="blob blob-a" />
      <div aria-hidden="true" className="blob blob-c" />

      <div className="relative z-10 mx-auto max-w-4xl">
        <header className="mb-10 flex items-center justify-between">
          <Logo size={18} />
          <button onClick={() => auth.signOut().then(() => router.replace(isNativeApp() ? "/app-login" : "/"))} className="text-xs text-muted hover:text-ink">Sign out</button>
        </header>

        <div className="grid gap-8 md:grid-cols-[1.1fr_0.9fr] md:items-start">
          <section>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">{used ? "Pro plan" : "Free trial"}</p>
            <h1 className="mt-2 text-[34px] font-semibold leading-[1.1] tracking-tight md:text-[44px]">
              {used ? "Subscribe to keep your teammates working." : `Try AgenticVenus Pro free for ${TRIAL.days} days.`}
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted">
              Set up autopay once. You pay nothing today, and Pro starts automatically when the trial ends. Cancel any time before that and you are not charged.
            </p>

            <ul className="mt-7 space-y-3">
              {INCLUDED.map((t) => (
                <li key={t} className="flex gap-3 text-[15px]"><Check size={18} className="mt-0.5 shrink-0 text-avatar-teal" />{t}</li>
              ))}
            </ul>
          </section>

          <aside className="rounded-xl2 border border-line bg-panel p-6 shadow-2xl">
            {/* the one memorable thing: the trial as a real timeline of money */}
            <ol className="relative space-y-6 border-l border-line pl-6">
              <li className="relative">
                <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full bg-gold" />
                <p className="text-sm font-medium">Today</p>
                <p className="text-[13px] text-muted">Set up autopay. <b className="text-ink">$0 due now.</b></p>
              </li>
              <li className="relative">
                <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full border border-gold bg-panel" />
                <p className="text-sm font-medium">Day {TRIAL.days}</p>
                <p className="text-[13px] text-muted">Pro starts and ${pro.price} is charged automatically. Then ${pro.price} every month.</p>
              </li>
              <li className="relative">
                <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full border border-line bg-panel" />
                <p className="text-sm font-medium">Any time</p>
                <p className="text-[13px] text-muted">Cancel from your Gumroad receipt email.</p>
              </li>
            </ol>

            <button onClick={start} disabled={busy} className="press mt-7 flex w-full items-center justify-center gap-2 rounded-lg bg-white py-3 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-60">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Lock size={14} />}
              {phase === "waiting" ? "Waiting for autopay setup…" : phase === "opening" ? "Opening…" : label}
            </button>

            {phase === "waiting" && (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] leading-relaxed text-muted">
                  Finish the setup in the window that opened. This page continues by itself.{" "}
                  <a href={url} target="_blank" rel="noreferrer" className="text-gold underline">Window did not open? Click here.</a>
                </p>
                {note && <p className="text-[11px] leading-relaxed text-gold">{note}</p>}
                <button onClick={checkNow} disabled={checking} className="flex w-full items-center justify-center gap-2 rounded-md border border-line py-2 text-xs text-ink hover:bg-panel2 disabled:opacity-60">
                  {checking && <Loader2 size={12} className="animate-spin" />} I finished, check again
                </button>
              </div>
            )}
            {err && <p className="mt-3 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{err}</p>}
            <p className="mt-4 text-[11px] leading-relaxed text-faint">{TRIAL.rules[3]} Payments are processed securely by Gumroad. Your card details never touch our servers.</p>
          </aside>
        </div>
      </div>
    </main>
  );
}
