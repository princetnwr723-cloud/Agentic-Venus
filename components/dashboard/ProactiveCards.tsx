"use client";
// Yes / No cards from the proactive engine. The teammate noticed work in a connected tool,
// prepared the next step, and waits here. Yes starts it (drafts only; sending still needs approval).
// No is final: the same card never comes back. At most three cards, best first.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Loader2, ShieldCheck, X } from "lucide-react";
import { track } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { useMounted } from "@/lib/use-mounted";

type Card = { id: string; title: string; why: string; urgency: string; status: string; score?: number };

export default function ProactiveCards() {
  const { user } = useAuth();
  const mounted = useMounted();
  const [cards, setCards] = useState<Card[]>([]);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const decided = useRef<Set<string>>(new Set());
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [note, setNote] = useState("");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // Phone: never fight the keyboard or the message box. Cards step aside while typing.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => setKeyboardOpen(window.innerHeight - vv.height > 140);
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  const call = useCallback(async (body: Record<string, unknown>) => {
    if (!user) throw new Error("Sign in first.");
    const res = await fetch("/api/watchers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
      body: JSON.stringify({ uid: user.uid, tzOffsetMin: -new Date().getTimezoneOffset(), ...body }),
    });
    return res.json().catch(() => ({}));
  }, [user]);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const d = await call({ action: "get" });
      const pending = (Array.isArray(d.proposals) ? d.proposals : [])
        .filter((p: Card) => p.status === "pending" && !decided.current.has(p.id))
        .sort((a: Card, b: Card) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 3);
      setCards(pending);
    } catch { /* cards are a bonus surface; never break the dashboard */ }
  }, [call, user]);

  useEffect(() => { setCards([]); decided.current = new Set(); }, [user?.uid]);
  useEffect(() => {
    void load();
    // No minute-by-minute polling: cards arrive via push when created; this slow
    // visible-only refresh is just a safety net.
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 10 * 60_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [load]);

  const decide = async (card: Card, approve: boolean) => {
    if (busy.has(card.id) || decided.current.has(card.id)) return;
    setBusy((b) => new Set(b).add(card.id));
    try {
      const d = await call({ action: "decide", id: card.id, approve });
      if (d && d.ok === false) { setNote(d.message ? String(d.message) : "That did not go through. Try again in a moment."); return; }
      if (approve) track("first_card_yes");
      decided.current.add(card.id);
      setCards((cs) => cs.filter((c) => c.id !== card.id));
      setNote(approve ? "Started. I am on it — the result will land in this chat." : "Skipped. I will not suggest that again.");
    } catch {
      setNote("That did not go through. Try again in a moment.");
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(card.id); return n; });
      if (noteTimer.current) clearTimeout(noteTimer.current);
      noteTimer.current = setTimeout(() => setNote(""), 6000);
    }
  };

  if (!user || keyboardOpen || (!cards.length && !note)) return null;
  // Phone shows ONE card at a time (the rest wait their turn); PC shows up to three.
  const visible = mounted && window.innerWidth < 768 ? cards.slice(0, 1) : cards; // mounted guard: window width never shapes the first render
  const queued = cards.length - visible.length;
  return (
    <div className="pointer-events-none fixed inset-x-3 z-40 flex flex-col gap-2.5 md:inset-x-auto md:bottom-6 md:left-6 md:w-[360px]" style={{ bottom: "calc(var(--sab, 0px) + 92px)" }} aria-live="polite">
      {note && <div className="pointer-events-auto rounded-2xl border border-line bg-panel px-4 py-3 text-[13.5px] shadow-xl">{note}</div>}
      {visible.map((c) => (
        <article key={c.id} className="pointer-events-auto overflow-hidden rounded-[26px] border border-line bg-panel shadow-[0_28px_70px_-24px_rgba(16,16,20,0.45)]">
          <div className="h-1 bg-gradient-to-r from-[#6d5cff] via-[#b04dff] to-[#ff6fae]" aria-hidden="true" />
          <div className="p-4">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="AgenticVenus" width={34} height={34} className="rounded-[10px] shadow-sm" />
            <div className="min-w-0 leading-tight">
              <div className="text-[13.5px] font-semibold tracking-tight">AgenticVenus</div>
              <div className="text-[11.5px] text-muted">Your teammate noticed work</div>
            </div>
            {c.urgency === "now" && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-500">Time-sensitive</span>}
            {queued > 0 && <span className="ml-auto rounded-full bg-panel2 px-2.5 py-1 text-[11.5px] font-medium text-muted">+{queued} more</span>}
          </div>
          <h3 className="mt-3.5 text-[16.5px] font-semibold leading-snug tracking-tight">{c.title}</h3>
          <p className="mt-1.5 line-clamp-3 text-[13.5px] leading-relaxed text-muted">{c.why}</p>
          <div className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-muted"><ShieldCheck size={14} className="text-emerald-500" /> Nothing sends, posts or pays without your approval.</div>
          <div className="mt-3.5 flex gap-2">
            <button type="button" disabled={busy.has(c.id)} onClick={() => void decide(c, true)}
              className="press flex h-12 flex-1 md:h-10 items-center justify-center gap-1.5 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] text-[14px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(109,92,255,0.85)] disabled:opacity-60">
              {busy.has(c.id) ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Yes, do it <ArrowRight size={15} />
            </button>
            <button type="button" disabled={busy.has(c.id)} onClick={() => void decide(c, false)}
              className="press flex h-12 min-w-[84px] items-center md:h-10 justify-center gap-1 rounded-full border border-line px-4 text-[14px] disabled:opacity-60">
              <X size={15} /> No
            </button>
          </div>
          </div>
        </article>
      ))}
    </div>
  );
}
