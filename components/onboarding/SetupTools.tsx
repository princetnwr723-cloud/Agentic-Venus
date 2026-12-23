"use client";

// One-minute setup, tools step: one click per tool (Gmail, Calendar, GitHub, Slack, Notion,
// Sheets) with its real bundled logo. Sign-in happens on the tool's own page in a new tab
// (the existing Composio flow); this screen watches for it, and the moment a tool connects it
// shows the first useful job and the proactive Yes/No card right here — no trip to /connectors,
// no waiting for the dashboard. The card is the existing engine's card (decide = same API).
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Loader2, ShieldCheck, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { track } from "@/lib/analytics";
import BrandLogo from "@/components/rich/BrandLogo";
import { brandByName } from "@/lib/brand-logos";
import { SETUP_TOOLS, connectedSetupTools, firstTaskForTool, type SetupTool } from "@/lib/setup-minute-core";

type Card = { id: string; title: string; why: string; status: string; score?: number };

export default function SetupTools({
  initialConnected, onConnectedChange,
}: {
  /** Tools a resumed setup already had, for instant paint before the live state loads. */
  initialConnected?: string[];
  onConnectedChange?: (toolIds: string[]) => void;
}) {
  const { user } = useAuth();
  const [connected, setConnected] = useState<string[]>(initialConnected ?? []);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [configured, setConfigured] = useState(true);
  const [err, setErr] = useState("");
  const [card, setCard] = useState<Card | null>(null);
  const [cardNote, setCardNote] = useState("");
  const [deciding, setDeciding] = useState(false);
  const seen = useRef<Set<string>>(new Set(initialConnected ?? []));
  const kicked = useRef<Set<string>>(new Set());
  const changeRef = useRef(onConnectedChange);
  changeRef.current = onConnectedChange;

  const call = useCallback(async (path: string, body: Record<string, unknown>) => {
    if (!user) throw new Error("Sign in first.");
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
      body: JSON.stringify({ uid: user.uid, ...body }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong. Try again.");
    return d;
  }, [user]);

  /** A tool just connected: kick the proactive engine (it dedupes against the sign-in tab's
   *  own kick) and pull its top pending card in here, so the first job shows immediately. */
  const showFirstCard = useCallback(async (tool: SetupTool) => {
    if (kicked.current.has(tool.id)) return;
    kicked.current.add(tool.id);
    track("tool_connected", { tool: tool.slug, from: "onboarding" });
    try {
      await call("/api/watchers", { action: "connected", tool: tool.slug });
      const d = await call("/api/watchers", { action: "get" });
      const pending = (Array.isArray(d.proposals) ? d.proposals : [])
        .filter((p: Card) => p.status === "pending")
        .sort((a: Card, b: Card) => (b.score ?? 0) - (a.score ?? 0));
      if (pending[0]) { setCard(pending[0]); setCardNote(""); }
    } catch { /* the preview below still shows; the card also waits on the dashboard */ }
  }, [call]);

  const refresh = useCallback(async (fresh = false) => {
    if (!user) return;
    try {
      const d = await call("/api/composio", { action: "state", fresh });
      setConfigured(d.configured !== false);
      const ids = connectedSetupTools(Array.isArray(d.connected) ? d.connected : []);
      setConnected(ids);
      changeRef.current?.(ids);
      setWaiting((w) => w.filter((id) => !ids.includes(id)));
      for (const id of ids) {
        if (!seen.current.has(id)) {
          seen.current.add(id);
          const tool = SETUP_TOOLS.find((t) => t.id === id);
          if (tool) void showFirstCard(tool);
        }
      }
    } catch { /* keep what we have; connecting still works through /connectors */ }
  }, [call, showFirstCard, user]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Back from the sign-in tab, or while one is open: notice the connection by itself.
  useEffect(() => {
    const on = () => { if (document.visibilityState === "visible") void refresh(true); };
    document.addEventListener("visibilitychange", on);
    window.addEventListener("focus", on);
    return () => { document.removeEventListener("visibilitychange", on); window.removeEventListener("focus", on); };
  }, [refresh]);
  useEffect(() => {
    if (!waiting.length) return;
    let n = 0;
    const t = setInterval(() => { n += 1; void refresh(true); if (n >= 20) setWaiting([]); }, 6000);
    return () => clearInterval(t);
  }, [waiting.length, refresh]);

  async function connect(tool: SetupTool) {
    if (busy || connected.includes(tool.id)) return;
    setBusy(tool.id); setErr("");
    const w = window.open("", "_blank"); // opened first so the browser does not block it
    try {
      const r = await call("/api/composio", { action: "connect", app: tool.slug, scope: "universal" });
      if (r.noAuth || !r.url) {
        w?.close();
        seen.current.add(tool.id);
        await refresh(true);
        void showFirstCard(tool);
      } else {
        if (w) w.location.href = r.url; else window.location.assign(r.url);
        setWaiting((x) => (x.includes(tool.id) ? x : [...x, tool.id]));
      }
    } catch (e) {
      w?.close();
      setErr(e instanceof Error ? e.message : `Could not start the ${tool.label} sign-in.`);
    } finally { setBusy(""); }
  }

  async function decide(approve: boolean) {
    if (!card || deciding) return;
    setDeciding(true);
    try {
      const d = await call("/api/watchers", { action: "decide", id: card.id, approve, tzOffsetMin: -new Date().getTimezoneOffset() });
      if (d && d.ok === false) { setCardNote(d.message ? String(d.message) : "That did not go through. Try again in a moment."); return; }
      if (approve) track("first_card_yes", { from: "onboarding" });
      setCard(null);
      setCardNote(approve ? "Started. I am on it — the result will land in your chat." : "Skipped. I will not suggest that again.");
    } catch {
      setCardNote("That did not go through. Try again in a moment.");
    } finally { setDeciding(false); }
  }

  const preview = !card && connected.length ? firstTaskForTool(connected[connected.length - 1]) : null;

  return (
    <div>
      {!configured && (
        <p className="mb-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-[13px] leading-relaxed">
          One-click connecting is not switched on yet (Composio is not set up). You can still finish setup and connect tools later from Connectors.
        </p>
      )}
      {err && <p role="alert" className="mb-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-500">{err}</p>}
      <div className="grid gap-2">
        {SETUP_TOOLS.map((t) => {
          const on = connected.includes(t.id);
          const wait = waiting.includes(t.id);
          const b = brandByName(t.brand);
          return (
            <div key={t.id} className={`flex items-center gap-3.5 rounded-3xl border p-3.5 ${on ? "border-emerald-500/50 bg-emerald-500/[0.06]" : "border-line"}`}>
              <BrandLogo brand={b} name={b?.label ?? t.label} color={b?.color ?? "#6d5cff"} size={44} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold">{t.label}</span>
                <span className="block text-[12.5px] leading-snug text-muted">{on ? "Connected — I am already looking for useful work." : wait ? "Finish signing in in the new tab. This updates by itself." : t.why}</span>
              </span>
              {on ? (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1.5 text-[12.5px] font-semibold text-emerald-600"><Check size={14} /> Connected</span>
              ) : (
                <button type="button" disabled={busy === t.id || wait || !configured} onClick={() => void connect(t)}
                  className="press shrink-0 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50">
                  {busy === t.id || wait ? <Loader2 size={15} className="animate-spin" /> : "Connect"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* The first job, shown the moment a tool connects: the engine's card if it is ready,
          otherwise the same starter job as a preview while the card is prepared. */}
      {(card || preview || cardNote) && (
        <article className="mt-4 overflow-hidden rounded-[26px] border border-line bg-panel2/60" aria-live="polite">
          <div className="h-1 bg-gradient-to-r from-[#6d5cff] via-[#b04dff] to-[#ff6fae]" aria-hidden="true" />
          <div className="p-4">
            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">Your first job, already prepared</div>
            {card ? (
              <>
                <h3 className="mt-1.5 text-[16px] font-semibold leading-snug tracking-tight">{card.title}</h3>
                <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-muted">{card.why}</p>
                <div className="mt-2.5 flex items-center gap-1.5 text-[12px] font-medium text-muted"><ShieldCheck size={14} className="text-emerald-500" /> Nothing sends, posts or pays without your approval.</div>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={deciding} onClick={() => void decide(true)}
                    className="press flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] text-[14px] font-semibold text-white disabled:opacity-60">
                    {deciding ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Yes, do it <ArrowRight size={15} />
                  </button>
                  <button type="button" disabled={deciding} onClick={() => void decide(false)}
                    className="press flex h-11 min-w-[84px] items-center justify-center gap-1 rounded-full border border-line px-4 text-[14px] disabled:opacity-60">
                    <X size={15} /> No
                  </button>
                </div>
              </>
            ) : preview ? (
              <>
                <h3 className="mt-1.5 text-[16px] font-semibold leading-snug tracking-tight">{preview.title}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">{preview.why} I will put this in front of you as a Yes / No card — here and on your dashboard.</p>
              </>
            ) : null}
            {cardNote && <p role="status" className="mt-2 text-[13.5px] font-medium">{cardNote}</p>}
          </div>
        </article>
      )}
    </div>
  );
}
