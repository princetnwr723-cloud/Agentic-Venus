"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, Mic, Send, ShieldCheck, Smartphone, Square } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { isNativeApp } from "@/lib/native";
import { openAppSettings, setupScheduler } from "@/lib/native-scheduler";
import {
  diveAskMic, diveConfigure, diveListen, diveOpenAccessibility, diveStart, diveStatus, diveStop, diveTodo, onDive,
  type DiveState, type DiveStatus,
} from "@/lib/native-dive";

const TRY = ["Open WhatsApp and message Rahul: I'll be late", "Set an alarm for 6 am", "Open Chrome and search the weather in Hodal", "Turn on the flashlight"];
const LANGS: Array<[string, string]> = [["en-IN", "English"], ["hi-IN", "हिन्दी / Hinglish"]];
const LABEL: Record<DiveState, string> = { idle: "Ready", listening: "Listening…", working: "Working…", confirm: "Waiting for your OK", ask: "Waiting for your answer", done: "Done", error: "Stopped" };

/** Venus Dive: your phone operated by voice or text, live, without screenshots. */
export default function Dive() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [s, setS] = useState<DiveStatus | null>(null);
  const [live, setLive] = useState<{ state: DiveState; text: string }>({ state: "idle", text: "" });
  const [goal, setGoal] = useState("");
  const [err, setErr] = useState("");
  const [lang, setLang] = useState("en-IN");
  const [speak, setSpeak] = useState(true);

  const refresh = useCallback(() => diveStatus().then((x) => { setS(x); if (x.running) setLive({ state: x.state, text: x.text }); }).catch(() => undefined), []);

  useEffect(() => {
    if (!loading && !user) router.replace(isNativeApp() ? "/app-login" : "/");
  }, [user, loading, router]);

  useEffect(() => {
    if (user) void setupScheduler().catch(() => undefined); // hands the phone the login it needs to work with the app closed
  }, [user]);

  // coming back from Android's settings pages: look again
  useEffect(() => {
    void refresh();
    const id = window.setInterval(refresh, 4000);
    const onVis = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    const off = onDive((e) => setLive(e));
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", onVis); off(); };
  }, [refresh]);

  const header = (
    <header className="mb-5 flex items-center gap-2">
      <button onClick={() => router.push("/m")} aria-label="Back" className="press flex h-10 w-10 items-center justify-center rounded-full bg-panel2"><ChevronLeft size={20} /></button>
      <h1 className="text-[20px] font-semibold">Venus Dive</h1>
    </header>
  );
  const shell = "mx-auto min-h-screen max-w-md bg-bg px-4 pb-[calc(var(--sab)+28px)] pt-[calc(var(--sat)+12px)] text-ink";

  if (!s) return <main className={shell}>{header}<p className="py-10 text-center text-sm text-muted">Loading…</p></main>;

  if (s.platform !== "android") {
    return (
      <main className={shell}>
        {header}
        <section className="rounded-2xl border border-line bg-panel p-4 text-[14px] leading-relaxed text-muted">
          {s.platform === "ios"
            ? "Apple does not let any app tap or type inside other apps, so Venus Dive cannot run on iPhone. Use Venus on your PC or the cloud computer instead."
            : "Venus Dive runs inside the AgenticVenus Android app. Install the app on your phone and open this screen there."}
        </section>
      </main>
    );
  }
  if (s.unavailable) {
    return (
      <main className={shell}>
        {header}
        <section className="rounded-2xl border border-line bg-panel p-4 text-[14px] leading-relaxed text-muted">
          <p className="mb-2 text-[15px] font-semibold text-ink">This app version is too old.</p>
          It does not have Venus Dive inside yet. Build the newest Android APK on GitHub (Actions, Android APK, Run workflow), install it over this one, and open this screen again.
        </section>
      </main>
    );
  }

  const todo = diveTodo(s);
  const ready = todo.length === 0;
  const working = s.running || live.state === "working" || live.state === "listening" || live.state === "confirm" || live.state === "ask";
  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } };
  const go = (g: string) => run(async () => { await diveConfigure(lang, speak); await diveStart(g); setGoal(""); });

  type Row = { key: string; ok: boolean; title: string; body: string; action?: { label: string; run: () => Promise<unknown> } };
  const rows: Row[] = [
    { key: "login", ok: s.loggedIn, title: "Phone is connected", body: "Venus Dive uses your login to think. Sign in once in the app.", action: s.loggedIn ? undefined : { label: "Connect", run: async () => { await setupScheduler(); await refresh(); } } },
    { key: "acc", ok: s.serviceEnabled, title: "Turn on Venus Dive", body: "In Accessibility, find “Venus Dive” and switch it on. This is what lets Venus read the screen and tap for you. If the switch is greyed out: App info > ⋮ menu > Allow restricted settings, then try again.", action: s.serviceEnabled ? undefined : { label: "Open", run: diveOpenAccessibility } },
    { key: "mic", ok: s.mic, title: "Microphone", body: "So you can talk to Venus from the floating bubble.", action: s.mic ? undefined : { label: "Allow", run: async () => { await diveAskMic(); await refresh(); } } },
  ];

  return (
    <main className={shell}>
      {header}

      {!ready && (
        <>
          <p className="mb-3 text-[14px] leading-relaxed text-muted">Venus reads your screen as text (never a screenshot) and operates your phone for you. Three quick steps:</p>
          <ul className="mb-5 space-y-2.5">
            {rows.map((row) => (
              <li key={row.key} className="flex items-start gap-3 rounded-2xl border border-line bg-panel p-3.5">
                <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${row.ok ? "bg-emerald-500/10 text-emerald-300" : "bg-panel2 text-muted"}`}>{row.ok ? <Check size={18} /> : <Smartphone size={18} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium">{row.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">{row.body}</span>
                  {row.key === "acc" && !s.serviceEnabled && <button onClick={() => { void openAppSettings(); }} className="press mt-1.5 text-[12.5px] text-gold underline">Open app info (restricted settings)</button>}
                </span>
                {row.action && <button onClick={() => { void run(row.action!.run); }} className="press shrink-0 self-center rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-medium text-bg">{row.action.label}</button>}
              </li>
            ))}
          </ul>
        </>
      )}

      <section className="mb-4 rounded-2xl border border-line bg-panel p-4 text-center">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">{LABEL[live.state]}</p>
        <p className="mt-1 min-h-[44px] whitespace-pre-line text-[15px] leading-snug">{live.text || (ready ? "Tap the mic and tell Venus what to do." : "Finish the steps above first.")}</p>
        <div className="mt-3 flex items-center justify-center gap-3">
          {working ? (
            <button onClick={() => { void diveStop(); }} className="press flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white" aria-label="Stop"><Square size={24} /></button>
          ) : (
            <button disabled={!ready} onClick={() => { void run(async () => { await diveConfigure(lang, speak); await diveListen(); }); }} className="press flex h-16 w-16 items-center justify-center rounded-full bg-ink text-bg disabled:opacity-40" aria-label="Talk to Venus"><Mic size={26} /></button>
          )}
        </div>
        <p className="mt-3 text-[12px] text-faint">A floating Venus bubble also appears over every app. Tap it to talk. Stop any time: the red Stop button, or press both volume keys together.</p>
      </section>

      {err && <p className="mb-3 rounded-xl border border-line bg-panel2 px-3 py-2 text-[13px] text-red-300">{err}</p>}

      <form onSubmit={(e) => { e.preventDefault(); if (goal.trim() && ready && !working) void go(goal.trim()); }} className="mb-4 flex items-center gap-2">
        <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Or type what you want done…" className="min-w-0 flex-1 rounded-full border border-line bg-panel px-4 py-3 text-[14px] outline-none" />
        <button type="submit" disabled={!ready || working || !goal.trim()} aria-label="Go" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-bg disabled:opacity-40"><Send size={18} /></button>
      </form>

      <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-faint">Try</h2>
      <ul className="mb-5 flex flex-wrap gap-2">
        {TRY.map((t) => (
          <li key={t}><button disabled={!ready || working} onClick={() => { void go(t); }} className="press rounded-full border border-line bg-panel px-3 py-1.5 text-[13px] disabled:opacity-40">{t}</button></li>
        ))}
      </ul>

      <div className="mb-4 grid grid-cols-2 gap-2.5">
        <label className="rounded-2xl border border-line bg-panel px-3 py-2.5 text-[13px]">
          <span className="block text-faint">Voice language</span>
          <select value={lang} onChange={(e) => { setLang(e.target.value); void diveConfigure(e.target.value, speak); }} className="mt-0.5 w-full bg-transparent text-[14px] outline-none">
            {LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </label>
        <label className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-panel px-3 py-2.5 text-[13px]">
          <span>Speak answers</span>
          <input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); void diveConfigure(lang, e.target.checked); }} />
        </label>
      </div>

      <section className="flex items-start gap-2.5 rounded-2xl border border-line bg-panel p-3.5 text-[12.5px] leading-relaxed text-muted">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-emerald-300" />
        <span>Your screen is sent as text to your own AI key for each step and is not stored. Venus never types into password fields, and asks you first before paying, sending money, deleting or calling. Some apps (banking, games) hide their screen from accessibility, so Venus may not be able to use them. Voice is turned into text by Google speech recognition on your phone.</span>
      </section>
    </main>
  );
}
