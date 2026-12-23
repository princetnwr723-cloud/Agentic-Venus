"use client";
// The daily brief inside the Inbox: the card, and the hook that sets it up, catches up a missed one and tracks "unread".
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { friendlyErrorText } from "@/lib/friendly-error";

type State = {
  settings: { enabled: boolean; hour: number; minute: number; tz: string };
  brief: { text: string; at: number } | null;
  suggestions: { id: string; label: string; why: string }[];
};
const SEEN = "av:brief:seen";
const two = (n: number) => String(n).padStart(2, "0");

export function useBrief() {
  const { user } = useAuth();
  const [data, setData] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState(0);

  const send = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    if (!user) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid: user.uid, action, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: navigator.language, ...extra }) });
      const d = await res.json();
      if (!res.ok || !d.ok) throw new Error(d.error || "Request failed.");
      setData(d);
    } catch (e) { setError(friendlyErrorText(e, "Request failed.")); }
    setBusy(false);
  }, [user]);

  useEffect(() => {
    try { setSeen(Number(localStorage.getItem(SEEN)) || 0); } catch { /* private mode */ }
    let last = 0;
    const sync = () => { if (document.visibilityState === "visible" && Date.now() - last > 30 * 60_000) { last = Date.now(); void send("sync"); } };
    sync();
    const t = setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", sync);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", sync); };
  }, [send]);

  const at = data?.brief?.at ?? 0;
  const markRead = useCallback(() => {
    if (!at) return;
    setSeen(at);
    try { localStorage.setItem(SEEN, String(at)); } catch { /* private mode */ }
  }, [at]);

  return { data, busy, error, send, unread: at > seen, markRead };
}

export type Brief = ReturnType<typeof useBrief>;

export default function BriefCard({ brief }: { brief: Brief }) {
  const { data, busy, error, send } = brief;
  const s = data?.settings;
  return (
    <section aria-label="Daily brief" className="mb-2 rounded-2xl border border-line p-3 text-[13px] text-ink">
      <div className="flex flex-wrap items-center gap-2">
        <b className="mr-auto">☀️ Daily brief</b>
        {s && (
          <>
            <input type="checkbox" aria-label="Brief on" checked={s.enabled} onChange={(e) => send("save", { enabled: e.target.checked })} />
            <input type="time" aria-label="Brief time" title={s.tz} value={`${two(s.hour)}:${two(s.minute)}`} onChange={(e) => { const [hour, minute] = e.target.value.split(":").map(Number); if (e.target.value) void send("save", { hour, minute }); }} className="rounded-lg bg-panel2 px-2 py-1" />
          </>
        )}
        <button type="button" disabled={busy} onClick={() => send("now")} className="press rounded-full border border-line px-3 py-1 disabled:opacity-50">{busy ? "Working…" : "Send now"}</button>
      </div>
      {error && <p className="mt-2 text-red-400">{error}</p>}
      <div className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{data?.brief?.text ?? (s ? `Your first brief arrives at ${two(s.hour)}:${two(s.minute)} (${s.tz}).` : "Loading…")}</div>
      {data?.suggestions.map((t) => (
        <a key={t.id} href="/connectors" className="mt-2 block rounded-xl border border-line p-2">+ {t.label}<span className="block text-muted">{t.why}</span></a>
      ))}
    </section>
  );
}
