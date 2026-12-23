"use client";

// vPassword: the Link wallet (Stripe Link Agent Wallet). A NEW one-time card for each purchase, approved by you inside Link.
// Works where Stripe offers it (US and Canada today; the server decides, see LINK_COUNTRIES). Everywhere else saved cards work.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { COUNTRY_CODES } from "@/lib/pay-providers";
import { friendlyErrorText } from "@/lib/friendly-error";

type St = { configured: boolean; redirectUri: string; country: string; linkAvailable: boolean; connected: boolean };

const nameOf = (code: string) => {
  try { return new Intl.DisplayNames(undefined, { type: "region" }).of(code) || code; } catch { return code; }
};

export default function LinkWalletCard({ onChange }: { onChange?: () => void }) {
  const { user } = useAuth();
  const [st, setSt] = useState<St | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const call = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch("/api/link-wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user!.getIdToken()) },
      body: JSON.stringify({ action, ...extra }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error || "Request failed.");
    return d;
  }, [user]);

  const load = useCallback(async () => {
    try { setSt(await call("status")); } catch (e) { setMsg(friendlyErrorText(e, "Could not load.")); }
  }, [call]);

  useEffect(() => {
    if (!user) return;
    void load();
    const q = new URLSearchParams(window.location.search);
    const r = q.get("link");
    if (r === "connected") setMsg("Link wallet connected. Agents you allow can now ask to pay with a one-time card.");
    else if (r === "declined") setMsg("You did not approve the connection, so nothing was connected.");
    else if (r === "error") setMsg(q.get("reason") || "Could not connect the Link wallet.");
    if (r) window.history.replaceState(null, "", window.location.pathname);
  }, [user, load]);

  const countries = useMemo(
    () => COUNTRY_CODES.map((c) => ({ c, n: nameOf(c) })).sort((a, b) => a.n.localeCompare(b.n)),
    [],
  );

  async function run(fn: () => Promise<void>) {
    setBusy(true); setMsg("");
    try { await fn(); } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); }
    setBusy(false);
  }

  if (!st) return null;
  return (
    <div className="mt-5 rounded-xl border border-line bg-panel p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Link2 size={16} className="text-gold" /> Link wallet · one-time cards</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        For shopping agents: every purchase gets a <b className="text-ink">new one-time card</b> that you approve inside Link. Your real card is never shown to the agent or to this app.
      </p>

      <label className="mt-3 block text-xs text-muted">Your country</label>
      <select
        className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
        value={st.country}
        disabled={busy}
        onChange={(e) => void run(async () => { await call("set_country", { country: e.target.value }); await load(); })}
      >
        <option value="">Choose your country…</option>
        {countries.map((x) => <option key={x.c} value={x.c}>{x.n}</option>)}
      </select>

      {!st.country && <p className="mt-2 text-xs text-muted">Pick your country to see which payment options you have.</p>}

      {st.country && !st.linkAvailable && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Link wallet is not offered in {nameOf(st.country)} yet. <b className="text-ink">Saved cards work in every country</b>: add one under + Add → Card, give it a limit, and you approve each payment. This section switches on by itself when Link opens your country.
        </p>
      )}

      {st.linkAvailable && !st.configured && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          The server owner has not finished the Stripe setup yet (see docs/agent-payments.md). Redirect address to give Stripe: <code className="break-all text-ink">{st.redirectUri || "set NEXT_PUBLIC_APP_URL first"}</code>
        </p>
      )}

      {st.linkAvailable && st.configured && !st.connected && (
        <button
          disabled={busy}
          onClick={() => void run(async () => { const d = await call("start"); window.location.href = d.url; })}
          className="mt-3 flex items-center gap-2 rounded-full bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : null} Connect Link wallet
        </button>
      )}

      {st.connected && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-xs text-emerald-300">Connected. It appears in the list below as a card; set limits and chats there.</span>
          <button
            disabled={busy}
            onClick={() => void run(async () => { await call("disconnect"); await load(); onChange?.(); })}
            className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-ink disabled:opacity-60"
          >
            Disconnect
          </button>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
    </div>
  );
}
