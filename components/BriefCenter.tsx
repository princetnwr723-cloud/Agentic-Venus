"use client";
import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";

type State = {
  settings: { enabled: boolean; hour: number; minute: number; tz: string };
  brief: { text: string; at: number } | null;
  suggestions: { id: string; label: string; why: string }[];
};
const two = (n: number) => String(n).padStart(2, "0");

/** Sets the brief up by itself, catches up a missed one when the site or app is opened, and shows it. */
export default function BriefCenter() {
  const { user } = useAuth();
  const path = usePathname();
  const [data, setData] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const show = Boolean(user) && path?.startsWith("/dashboard");

  const send = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    if (!user) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid: user.uid, action, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: navigator.language, ...extra }) });
      const d = await res.json();
      if (!res.ok || !d.ok) throw new Error(d.error || "Request failed.");
      setData(d);
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
    setBusy(false);
  }, [user]);

  useEffect(() => {
    if (!show) return;
    let last = 0;
    const sync = () => { if (document.visibilityState === "visible" && Date.now() - last > 15 * 60_000) { last = Date.now(); void send("sync"); } };
    sync();
    const t = setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", sync);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", sync); };
  }, [show, send]);

  if (!show) return null;
  const s = data?.settings;
  return (
    <>
      <button onClick={() => setOpen(!open)} aria-label="Daily brief" className="fixed right-3 bottom-28 z-40 h-10 w-10 rounded-full border border-white/10 bg-neutral-900 text-lg shadow-lg">☀️</button>
      {open && (
        <div role="dialog" aria-label="Daily brief" className="fixed right-3 bottom-40 z-40 max-h-[65vh] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border border-white/10 bg-neutral-900 p-4 text-sm text-neutral-100 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <b>Daily brief</b>
            <button onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </div>
          {s && (
            <div className="mb-3 flex items-center gap-2">
              <input type="checkbox" aria-label="Brief on" checked={s.enabled} onChange={(e) => send("save", { enabled: e.target.checked })} />
              <input type="time" aria-label="Brief time" value={`${two(s.hour)}:${two(s.minute)}`} onChange={(e) => { const [hour, minute] = e.target.value.split(":").map(Number); if (e.target.value) void send("save", { hour, minute }); }} className="rounded bg-neutral-800 px-2 py-1" />
              <span className="truncate text-neutral-400">{s.tz}</span>
            </div>
          )}
          <button disabled={busy} onClick={() => send("now")} className="mb-3 rounded-lg bg-white px-3 py-1.5 text-black disabled:opacity-50">{busy ? "Working…" : "Send now"}</button>
          {error && <p className="mb-2 text-red-400">{error}</p>}
          <div className="whitespace-pre-wrap">{data?.brief?.text ?? "No brief yet."}</div>
          {data?.suggestions.map((t) => (
            <a key={t.id} href="/connectors" className="mt-2 block rounded-lg border border-white/10 p-2">+ {t.label}<span className="block text-neutral-400">{t.why}</span></a>
          ))}
        </div>
      )}
    </>
  );
}
