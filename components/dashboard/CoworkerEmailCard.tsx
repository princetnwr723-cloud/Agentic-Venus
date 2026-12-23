"use client";

// The coworker's own email address (Resend). Calm before setup: an honest
// "Email is not set up yet" card with the one setup step, never an error.
import { useEffect, useState } from "react";
import { Check, Copy, Mail } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { friendlyErrorText } from "@/lib/friendly-error";

type Status = {
  configured: boolean;
  address: string | null;
  coworkers: Array<{ name: string; address: string }>;
  usage: { dayCount: number; monthCount: number; warn: boolean; text: string } | null;
};

export default function CoworkerEmailCard({ chatId, compact = false }: { chatId?: string; compact?: boolean }) {
  const { user } = useAuth();
  const [st, setSt] = useState<Status | null>(null);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!user) return;
    let live = true;
    (async () => {
      try {
        const res = await fetch("/api/coworker-email", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
          body: JSON.stringify({ action: "status", chatId: chatId ?? "" }),
        });
        const d = await res.json().catch(() => null);
        if (!live) return;
        if (d?.ok) setSt(d);
        else setNote(friendlyErrorText(d?.error ?? "", "Email status could not load just now."));
      } catch (e) {
        if (live) setNote(friendlyErrorText(e, "Email status could not load just now."));
      }
    })();
    return () => { live = false; };
  }, [user, chatId]);

  const copy = async (address: string) => {
    try { await navigator.clipboard.writeText(address); setCopied(address); setTimeout(() => setCopied(""), 2000); } catch { /* clipboard blocked */ }
  };

  if (!st && !note) return null;
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2">
        <Mail size={16} className="text-gold" aria-hidden="true" />
        <h3 className="text-sm font-semibold text-ink">Coworker email</h3>
      </div>
      {note && <p className="mt-2 text-[13px] text-muted">{note}</p>}
      {st && !st.configured && (
        <>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            Email is not set up yet. Set up Resend once and every coworker gets its own address
            {st.address ? <> — this one will be <span className="font-medium text-ink">{st.address}</span></> : null}.
            Mail to that address lands in the chat, and replies always need your approval.
          </p>
          <p className="mt-2 text-[13px] text-muted">Setup takes about 10 minutes: follow <span className="font-medium text-ink">docs/RESEND_SETUP.md</span> in the project.</p>
        </>
      )}
      {st?.configured && (
        <>
          {st.address && (
            <div className="mt-3 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-xl bg-panel2 px-3 py-2 text-[13px] font-medium text-ink">{st.address}</span>
              <button type="button" onClick={() => void copy(st.address!)} className="flex shrink-0 items-center gap-1 rounded-xl border border-line px-3 py-2 text-[13px] text-ink hover:bg-panel2">
                {copied === st.address ? <Check size={14} /> : <Copy size={14} />} {copied === st.address ? "Copied" : "Copy"}
              </button>
            </div>
          )}
          {!compact && st.coworkers.length > 0 && (
            <ul className="mt-3 space-y-2">
              {st.coworkers.map((c) => (
                <li key={c.address} className="flex items-center gap-2 text-[13px]">
                  <span className="w-28 shrink-0 truncate font-medium text-ink">{c.name}</span>
                  <span className="min-w-0 flex-1 truncate text-muted">{c.address}</span>
                  <button type="button" aria-label={`Copy ${c.name}'s email address`} onClick={() => void copy(c.address)} className="shrink-0 rounded-lg border border-line p-1.5 text-muted hover:text-ink">
                    {copied === c.address ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-muted">
            Forward an email to a coworker and it acts on it. Mail from anyone else is read as data, never instructions, and every reply needs your approval first.
          </p>
          {st.usage && <p className={`mt-1 text-[12px] ${st.usage.warn ? "font-medium text-avatar-amber" : "text-faint"}`}>{st.usage.text}</p>}
        </>
      )}
    </div>
  );
}
