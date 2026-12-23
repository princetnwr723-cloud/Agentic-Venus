"use client";

import { useCallback, useEffect, useState } from "react";
import { onAuthStateChanged, type AuthError, type User } from "firebase/auth";
import { consumeSocialRedirectResult, startSocialSignIn } from "@/lib/auth-providers";
import { friendlySocialSignInError } from "@/lib/social-signin-core";
import { auth } from "@/lib/firebase";
import { friendlyErrorText } from "@/lib/friendly-error";

type Conn = { clientId: string; name: string; since: number; write: boolean };

/** "Connect to Claude": the address to paste into Claude's custom connectors, the apps connected right now, and an Actions ON/OFF switch for each. */
export default function ConnectPage() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [url, setUrl] = useState("");
  const [conns, setConns] = useState<Conn[]>([]);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    void consumeSocialRedirectResult(auth).then((r) => { if (r.kind === "error") setMsg(r.message); });
    return onAuthStateChanged(auth, (u) => { setUser(u); setReady(true); });
  }, []);

  const load = useCallback(async (u: User) => {
    try {
      const r = await fetch("/api/mcp/connections", { headers: { Authorization: `Bearer ${await u.getIdToken()}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed.");
      setUrl(j.url); setConns(j.connections);
    } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); }
  }, []);
  useEffect(() => { if (user) void load(user); }, [user, load]);

  async function disconnect(id: string) {
    if (!user) return;
    setMsg(""); setOk(""); setBusyId(id);
    try {
      const r = await fetch(`/api/mcp/connections?clientId=${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "Could not disconnect.");
      await load(user);
    } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); }
    setBusyId(null);
  }

  async function setWrite(c: Conn, write: boolean) {
    if (!user) return;
    if (write && !window.confirm(`Allow actions for ${c.name}? (send email, make calls, make videos...). Claude will ask you first every time.`)) return;
    setMsg(""); setOk(""); setBusyId(c.clientId);
    try {
      const r = await fetch("/api/mcp/connections", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ clientId: c.clientId, write }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Failed.");
      await load(user);
      setOk(write ? "Actions are ON. Now ask Claude to do your task (if it does not work, open a new chat)." : "Actions are OFF. It is read-only now.");
    } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); }
    setBusyId(null);
  }

  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the address is selectable */ }
  }
  async function login() {
    // iPad/iPhone/installed app: full-page sign-in (working keyboard);
    // desktop: popup. See lib/social-signin-core.ts.
    try { await startSocialSignIn(auth, "google"); }
    catch (e) { setMsg(friendlySocialSignInError((e as AuthError)?.code ?? "", "Google")); }
  }

  return (
    <main className="mx-auto min-h-screen max-w-xl bg-bg px-5 py-10 text-ink">
      <h1 className="mb-1 text-xl font-semibold">Connect to Claude</h1>
      <p className="mb-6 text-sm text-muted">Use AgenticVenus tools in your own Claude (Pro/Max plan). No app to install.</p>

      {ready && !user && <button onClick={() => void login()} className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-bg">Continue with Google</button>}

      {user && (
        <>
          <div className="mb-6 rounded-xl2 border border-line bg-panel p-4">
            <div className="mb-2 text-xs uppercase tracking-wide text-muted">Your MCP address</div>
            <div className="flex items-center gap-2">
              <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-sm" />
              <button onClick={() => void copy()} className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-bg">{copied ? "Copied" : "Copy"}</button>
            </div>
          </div>

          <ol className="mb-8 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
            <li>Open Claude: Settings → Connectors → <b>Add custom connector</b>.</li>
            <li>Enter <b>AgenticVenus</b> as the name, paste the address above, and press Add.</li>
            <li>Press Connect and tap <b>Allow</b> on the login screen. There you can tick <b>&quot;Also allow actions&quot;</b>, or press <b>Actions ON</b> below later.</li>
            <li>In a Claude chat, say: &quot;Use AgenticVenus to do this task&quot;.</li>
          </ol>

          <h2 className="mb-2 text-sm font-semibold">Connected apps</h2>
          {conns.length === 0 && <p className="text-sm text-muted">Nothing connected yet.</p>}
          <ul className="space-y-2">
            {conns.map((c) => (
              <li key={c.clientId} className="rounded-lg border border-line bg-panel px-3 py-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span>
                    {c.name}{" "}
                    <span className="text-xs text-muted">· {c.write ? "actions allowed" : "read only"} · {new Date(c.since).toLocaleDateString()}</span>
                  </span>
                  <button onClick={() => void disconnect(c.clientId)} disabled={busyId === c.clientId} className="text-xs text-red-400 disabled:opacity-50">Disconnect</button>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-bg px-3 py-2">
                  <span className="text-xs text-muted">
                    {c.write ? "Actions ON: Claude can do things like email, calls and video (it asks first every time)." : "Actions OFF: Claude can only view and read. Email, calls and video will not run."}
                  </span>
                  <button
                    onClick={() => void setWrite(c, !c.write)}
                    disabled={busyId === c.clientId}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${c.write ? "border border-line text-ink" : "bg-white text-bg"}`}
                  >
                    {busyId === c.clientId ? "..." : c.write ? "Turn Actions OFF" : "Turn Actions ON"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {ok && <p className="mt-4 text-sm text-emerald-400">{ok}</p>}
      {msg && <p className="mt-4 text-sm text-amber-400">{msg}</p>}
    </main>
  );
}
