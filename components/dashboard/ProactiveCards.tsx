"use client";
// Yes / No cards from the proactive engine. The teammate noticed work in a connected tool,
// prepared the next step, and waits here. Yes starts it (drafts only; sending still needs approval).
// No is final: the same card never comes back. At most three cards, best first.
import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

type Card = { id: string; title: string; why: string; urgency: string; status: string; score?: number };

export default function ProactiveCards() {
  const { user } = useAuth();
  const [cards, setCards] = useState<Card[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  const call = useCallback(async (body: Record<string, unknown>) => {
    if (!user) throw new Error("Sign in first.");
    const res = await fetch("/api/watchers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
      body: JSON.stringify({ uid: user.uid, ...body }),
    });
    return res.json().catch(() => ({}));
  }, [user]);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const d = await call({ action: "get" });
      const pending = (Array.isArray(d.proposals) ? d.proposals : [])
        .filter((p: Card) => p.status === "pending")
        .sort((a: Card, b: Card) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 3);
      setCards(pending);
    } catch { /* cards are a bonus surface; never break the dashboard */ }
  }, [call, user]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [load]);

  const decide = async (card: Card, approve: boolean) => {
    setBusy(card.id);
    try {
      const d = await call({ action: "decide", id: card.id, approve });
      setCards((cs) => cs.filter((c) => c.id !== card.id));
      setNote(approve ? "Started. I am on it — the result will land in this chat." : "Skipped. I will not suggest that again.");
      if (d && d.ok === false && d.message) setNote(String(d.message));
    } catch {
      setNote("That did not go through. Try again in a moment.");
    } finally {
      setBusy("");
      setTimeout(() => setNote(""), 6000);
    }
  };

  if (!user || (!cards.length && !note)) return null;
  return (
    <div className="pointer-events-none fixed bottom-24 left-3 z-40 flex w-[min(360px,calc(100vw-24px))] flex-col gap-2.5 md:bottom-6 md:left-6" aria-live="polite">
      {note && <div className="pointer-events-auto rounded-2xl border border-line bg-panel px-4 py-3 text-[13.5px] shadow-xl">{note}</div>}
      {cards.map((c) => (
        <article key={c.id} className="pointer-events-auto rounded-3xl border border-line bg-panel p-4 shadow-2xl">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-gold">
            <Sparkles size={14} /> Your teammate noticed
            {c.urgency === "now" && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-500">Time-sensitive</span>}
          </div>
          <h3 className="mt-2 text-[15.5px] font-semibold leading-snug">{c.title}</h3>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{c.why}</p>
          <div className="mt-3.5 flex gap-2">
            <button type="button" disabled={busy === c.id} onClick={() => void decide(c, true)}
              className="press flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-gold text-[14px] font-semibold text-black disabled:opacity-60">
              {busy === c.id ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Yes, do it
            </button>
            <button type="button" disabled={busy === c.id} onClick={() => void decide(c, false)}
              className="press flex h-10 items-center justify-center gap-1 rounded-full border border-line px-4 text-[14px] disabled:opacity-60">
              <X size={15} /> No
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
