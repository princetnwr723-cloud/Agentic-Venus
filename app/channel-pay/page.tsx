"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { signInPath } from "@/lib/app-home";
import { friendlyErrorText } from "@/lib/friendly-error";

const input = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";
type Status = { enabled: boolean; maxPerPayment: number; lockedUntil: number };

export default function ChannelPayPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [st, setSt] = useState<Status | null>(null);
  const [pin, setPin] = useState("");
  const [cap, setCap] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);

  const call = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch("/api/channel-pay", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user!.getIdToken()) },
      body: JSON.stringify({ action, ...extra }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error || "Request failed.");
    return d as Status;
  }, [user]);

  useEffect(() => {
    if (!user) return;
    call("status").then((d) => { setSt(d); setCap(d.maxPerPayment ? String(d.maxPerPayment) : ""); }).catch((e) => setMsg(e.message));
  }, [user, call]);

  const run = async (action: "set" | "clear") => {
    setBusy(true); setMsg("");
    try {
      const d = await call(action, action === "set" ? { pin, maxPerPayment: Number(cap) || 0 } : {});
      setSt(d); setPin("");
      setMsg(action === "set" ? "Saved. You can now approve payments from chat." : "Chat payments are turned off.");
    } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); }
    setBusy(false);
  };

  if (loading || !user) return null;
  const locked = (st?.lockedUntil ?? 0) > Date.now();
  return (
    <main className="mx-auto max-w-lg space-y-4 p-4">
      <button onClick={() => router.push("/vpassword")} className="flex items-center gap-1 text-sm text-faint hover:text-ink"><ArrowLeft size={16} /> vPassword</button>
      <h1 className="flex items-center gap-2 text-xl font-semibold text-ink"><ShieldCheck size={20} /> Payments from chat apps</h1>
      <p className="text-sm text-faint">
        Set a PIN to approve card payments from Telegram, WhatsApp or Slack. When the agent wants to pay, the chat will show the amount, site and card;
        you approve by sending the PIN. The card limit, budget and site rules still apply as before. After 5 wrong PINs, payments are locked for 30 minutes.
      </p>
      <p className="rounded-lg border border-line p-3 text-sm text-ink">
        Status: <b>{st?.enabled ? "ON" : "OFF"}</b>{locked ? " (locked for now because of wrong PINs)" : ""}
        {st?.enabled && st.maxPerPayment ? ` · max ${st.maxPerPayment} per payment from chat` : ""}
      </p>
      <label className="block text-sm text-ink">PIN (4-8 digits, not like 1234 or 1111)
        <input className={input} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
      </label>
      <label className="block text-sm text-ink">Max amount for one payment from chat (empty = only the card&apos;s own limit)
        <input className={input} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} />
      </label>
      <div className="flex gap-2">
        <button disabled={busy || pin.length < 4} onClick={() => run("set")} className="rounded-lg bg-gold px-4 py-2 text-sm font-medium text-black disabled:opacity-50">{st?.enabled ? "Change PIN" : "Turn ON"}</button>
        {st?.enabled && <button disabled={busy} onClick={() => run("clear")} className="rounded-lg border border-line px-4 py-2 text-sm text-ink disabled:opacity-50">Turn OFF</button>}
      </div>
      {msg && <p className="text-sm text-ink">{msg}</p>}
      <p className="text-xs text-faint">Note: In WhatsApp/SMS/Slack the message with the PIN is not deleted. In Telegram the bot deletes it right away. Set a cap for large amounts.</p>
    </main>
  );
}