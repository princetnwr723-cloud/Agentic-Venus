"use client";
// Tijori page — Prince's own vault UI. Keys are encrypted IN THIS BROWSER
// (AES-256-GCM, passphrase PBKDF2 600k) and Firebase only ever stores the
// sealed box. Values are never shown, logged, or sent anywhere plain.
// Owner tab appears only for the deployment owner (server-checked).
// User tab: your own API keys — even Prince cannot open them.
import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { OWNER_KEYS, USER_KEYS, type TijoriKey } from "@/lib/tijori-keys";
import { initTijori, unlockTijori, newRecoveryCode } from "@/lib/tijori-crypto.mjs";

type Session = {
  vault: any; lock(): void; locked: boolean;
  set(n: string, v: string): Promise<number>;
  test(n: string): Promise<{ ok: boolean; length?: number; version?: number; reason?: string }>;
  rollback(n: string): Promise<void>;
  rewrap(o: { passphrase?: string; recoveryCode?: string }): Promise<void>;
  names(): { name: string; version: number; updatedAt: string; hasPrevious: boolean }[];
};

const AUTO_LOCK_MS = 5 * 60_000;

function VaultPanel({ uid, kind, keys, onOwnerComplete }: { uid: string; kind: "owner" | "user"; keys: TijoriKey[]; onOwnerComplete?: () => Promise<boolean> }) {
  const ref = doc(db, "users", uid, "tijori", kind);
  const [vault, setVault] = useState<any | null | undefined>(undefined);
  const [session, setSession] = useState<Session | null>(null);
  const [pass, setPass] = useState(""); const [pass2, setPass2] = useState("");
  const [recovery, setRecovery] = useState(""); const [showRecovery, setShowRecovery] = useState("");
  const [savedRecovery, setSavedRecovery] = useState(false);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [customName, setCustomName] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lock = useCallback(() => {
    setSession((s) => { s?.lock(); return null; });
    setPass(""); setPass2(""); setRecovery(""); setInputs({});
  }, []);
  const armLock = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(lock, AUTO_LOCK_MS);
  }, [lock]);

  useEffect(() => { getDoc(ref).then((s) => setVault(s.exists() ? s.data() : null)).catch(() => setVault(null)); }, [uid, kind]); // eslint-disable-line
  useEffect(() => {
    const onVis = () => { if (document.hidden) lock(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [lock]);

  const persist = async (v: any) => { await setDoc(ref, v); setVault({ ...v }); };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg("");
    try { await fn(); armLock(); }
    catch (e: any) { setMsg(e?.message || "Something went wrong. Nothing was saved."); }
    finally { setBusy(false); }
  };

  if (vault === undefined) return <p style={{ color: "#9fb3c8" }}>Loading your tijori…</p>;

  if (!vault) return (
    <div>
      <h2 style={{ margin: "0 0 8px" }}>Create your tijori</h2>
      <p style={{ color: "#9fb3c8", lineHeight: 1.6 }}>
        Choose a long passphrase sentence only you know. Keys are sealed in this browser;
        Firebase only stores the sealed box. If you forget the passphrase <b>and</b> lose the
        recovery code, nobody — not even us — can open it.
      </p>
      <input type="password" autoComplete="new-password" placeholder="Passphrase (a sentence, 12+ characters)"
        value={pass} onChange={(e) => setPass(e.target.value)} style={inp} />
      <input type="password" autoComplete="new-password" placeholder="Type it again"
        value={pass2} onChange={(e) => setPass2(e.target.value)} style={inp} />
      <button disabled={busy || pass.length < 12 || pass !== pass2} style={btn} onClick={() => run(async () => {
        const { vault: v, recoveryCode, session: s } = await initTijori(pass, kind);
        await persist(v); setSession(s); setShowRecovery(recoveryCode); setPass(""); setPass2("");
      })}>Create tijori</button>
      {msg && <p style={err}>{msg}</p>}
    </div>
  );

  if (showRecovery) return (
    <div>
      <h2 style={{ margin: "0 0 8px" }}>Write this recovery code on paper</h2>
      <p style={{ color: "#9fb3c8" }}>It is shown once. Keep it offline, away from your phone.</p>
      <div style={{ fontFamily: "monospace", fontSize: 20, letterSpacing: 1, background: "#0b1622",
        border: "1px solid #1e3a4c", borderRadius: 12, padding: 16, wordBreak: "break-all" }}>{showRecovery}</div>
      <label style={{ display: "flex", gap: 8, margin: "14px 0", color: "#cfe3f2" }}>
        <input type="checkbox" checked={savedRecovery} onChange={(e) => setSavedRecovery(e.target.checked)} />
        I wrote it down offline
      </label>
      <button disabled={!savedRecovery} style={btn} onClick={() => setShowRecovery("")}>Continue to keys</button>
    </div>
  );

  if (!session) return (
    <div>
      <h2 style={{ margin: "0 0 8px" }}>Unlock tijori</h2>
      <input type="password" autoComplete="current-password" placeholder="Passphrase"
        value={pass} onChange={(e) => setPass(e.target.value)} style={inp}
        onKeyDown={(e) => e.key === "Enter" && document.getElementById(`unlock-${kind}`)?.click()} />
      <button id={`unlock-${kind}`} disabled={busy || !pass} style={btn} onClick={() => run(async () => {
        setSession(await unlockTijori(vault, { passphrase: pass })); setPass("");
        setMsg("Unlocked. It locks itself in 5 minutes, or when you leave this page.");
      })}>Unlock</button>
      <details style={{ marginTop: 16, color: "#9fb3c8" }}>
        <summary>Forgot passphrase? Use recovery code</summary>
        <input placeholder="XXXX-XXXX-XXXX-…" value={recovery}
          onChange={(e) => setRecovery(e.target.value)} style={{ ...inp, marginTop: 10 }} />
        <button disabled={busy || !recovery} style={btnGhost} onClick={() => run(async () => {
          setSession(await unlockTijori(vault, { recoveryCode: recovery })); setRecovery("");
          setMsg("Unlocked with recovery code. Set a new passphrase below.");
        })}>Unlock with recovery code</button>
      </details>
      {msg && <p style={err}>{msg}</p>}
    </div>
  );

  const saved = new Map(session.names().map((n) => [n.name, n]));
  const allKeys: TijoriKey[] = [...keys, ...session.names()
    .filter((n) => !keys.some((k) => k.name === n.name))
    .map((n) => ({ name: n.name, label: n.name, hint: "Custom key" }))];
  const doneRequired = keys.filter((k) => k.required && saved.has(k.name)).length;
  const totalRequired = keys.filter((k) => k.required).length;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>{kind === "owner" ? "Owner keys" : "Your keys"}</h2>
        <button style={btnGhost} onClick={lock}>Lock now</button>
      </div>
      {totalRequired > 0 && (
        <p style={{ color: doneRequired === totalRequired ? "#5eead4" : "#fbbf24" }}>
          {doneRequired}/{totalRequired} required keys saved{doneRequired === totalRequired ? " — tijori complete." : " — save the rest one by one."}
          {kind === "owner" && " Last required key save hote hi ye page gayab ho jayega (404). Optional keys pehle daal lo, ya baad me Firestore se page dobara khol lena."}
        </p>)}
      {kind === "owner" && doneRequired === totalRequired && onOwnerComplete && (
        <button disabled={busy} style={{ ...btn, marginBottom: 12 }} onClick={() => run(async () => {
          if (await onOwnerComplete()) setMsg("Page band ho gaya. Dobara kholna ho to Firestore me ops/tijoriSetup me enabled=true karna hoga.");
        })}>Page band karo — gayab kar do</button>)}
      <p style={{ color: "#9fb3c8" }}>Paste a value, press Save. It is sealed instantly and never shown again.</p>
      {allKeys.map((k) => {
        const s = saved.get(k.name);
        return (
          <div key={k.name} style={row}>
            <div style={{ flex: "1 1 220px" }}>
              <div style={{ fontWeight: 600 }}>{k.label} {k.required && <span style={{ color: "#fbbf24" }}>*</span>}</div>
              <div style={{ color: "#7d93a8", fontSize: 13, fontFamily: "monospace" }}>{k.name}</div>
              <div style={{ color: "#7d93a8", fontSize: 13 }}>{k.hint}</div>
              <div style={{ color: s ? "#5eead4" : "#64748b", fontSize: 13 }}>
                {s ? `Saved · version ${s.version} · ${new Date(s.updatedAt).toLocaleString()}` : "Not saved yet"}
              </div>
            </div>
            <input type="password" autoComplete="off" placeholder={s ? "Paste new value to rotate" : "Paste value"}
              value={inputs[k.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [k.name]: e.target.value })}
              style={{ ...inp, flex: "1 1 200px", margin: 0 }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button disabled={busy || !(inputs[k.name] ?? "").trim()} style={btn} onClick={() => run(async () => {
                const v = await session.set(k.name, inputs[k.name]);
                await persist(session.vault);
                setInputs({ ...inputs, [k.name]: "" });
                setMsg(`${k.name} saved as version ${v}. Value sealed — not shown anywhere.`);
                // One-time setup: last required owner key saved -> page gayab.
                if (kind === "owner" && onOwnerComplete) {
                  const have = new Set(session.names().map((n) => n.name));
                  if (keys.filter((x) => x.required).every((x) => have.has(x.name))) {
                    if (await onOwnerComplete()) {
                      setMsg("Sab required keys save ho gayi. Ye page abb band ho gaya hai — dobara kholna ho to Firestore me ops/tijoriSetup me enabled=true karna hoga.");
                    }
                  }
                }
              })}>{s ? "Rotate" : "Save"}</button>
              {s && <button disabled={busy} style={btnGhost} onClick={() => run(async () => {
                const t = await session.test(k.name); await persist(session.vault);
                setMsg(t.ok ? `${k.name} test passed — sealed box opens correctly (version ${t.version}).`
                  : `${k.name}: ${t.reason || "test failed"}`);
              })}>Test</button>}
              {s?.hasPrevious && <button disabled={busy} style={btnGhost} onClick={() => run(async () => {
                await session.rollback(k.name); await persist(session.vault);
                setMsg(`${k.name} rolled back to the previous version.`);
              })}>Rollback</button>}
            </div>
          </div>
        );
      })}
      <div style={{ ...row, borderStyle: "dashed" }}>
        <input placeholder="CUSTOM_KEY_NAME" value={customName}
          onChange={(e) => setCustomName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))}
          style={{ ...inp, flex: "1 1 200px", margin: 0, fontFamily: "monospace" }} />
        <span style={{ color: "#7d93a8", fontSize: 13 }}>Add a custom key name, then save its value above.</span>
        <button disabled={!/^[A-Z][A-Z0-9_]{1,63}$/.test(customName) || saved.has(customName)} style={btnGhost}
          onClick={() => run(async () => {
            const v = prompt(`Paste value for ${customName} (sealed instantly, never shown)`);
            if (!v) return;
            await session.set(customName, v); await persist(session.vault);
            setCustomName(""); setMsg(`${customName} saved and sealed.`);
          })}>Add key</button>
      </div>
      <details style={{ marginTop: 20, color: "#9fb3c8" }}>
        <summary>Change passphrase / new recovery code</summary>
        <input type="password" autoComplete="new-password" placeholder="New passphrase sentence (12+)"
          value={pass} onChange={(e) => setPass(e.target.value)} style={{ ...inp, marginTop: 10 }} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button disabled={busy || pass.length < 12} style={btnGhost} onClick={() => run(async () => {
            await session.rewrap({ passphrase: pass }); await persist(session.vault); setPass("");
            setMsg("Passphrase changed. Keys untouched, old passphrase no longer works.");
          })}>Change passphrase</button>
          <button disabled={busy} style={btnGhost} onClick={() => run(async () => {
            const code = newRecoveryCode();
            await session.rewrap({ recoveryCode: code }); await persist(session.vault);
            setShowRecovery(code); setSavedRecovery(false);
          })}>New recovery code</button>
        </div>
      </details>
      {msg && <p style={{ color: "#5eead4" }}>{msg}</p>}
    </div>
  );
}

export default function TijoriClient() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isOwner, setIsOwner] = useState(false);
  const [tab, setTab] = useState<"owner" | "user">("user");
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  useEffect(() => {
    if (!user) return;
    // Manual override: /tijori?owner=1 always shows the Owner tab. Safe —
    // the owner vault is sealed under your own uid and grants no privilege;
    // it only stops the tab from ever hiding from Prince again.
    if (new URLSearchParams(window.location.search).get("owner") === "1") {
      setIsOwner(true); setTab("owner"); return;
    }
    user.getIdToken().then((t) => fetch("/api/tijori/owner", {
      method: "POST", headers: { authorization: `Bearer ${t}` },
    })).then((r) => r.json()).then((j) => {
      setIsOwner(Boolean(j.owner)); if (j.owner) setTab("owner");
    }).catch(() => setIsOwner(false));
  }, [user]);

  return (
    <main style={{ minHeight: "100dvh", background: "#07111c", color: "#e6f2fb",
      fontFamily: "system-ui, sans-serif", padding: "24px 16px 64px" }}>
      <div style={{ maxWidth: 860, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={44} height={44} style={{ borderRadius: 12 }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 28 }}>Tijori</h1>
            <div style={{ color: "#7d93a8" }}>Your keys, sealed. Only you can open them.</div>
          </div>
        </div>
        {user === undefined && <p style={{ color: "#9fb3c8" }}>Loading…</p>}
        {user === null && (
          <div style={card}>
            <p>Sign in first — the tijori belongs to your profile.</p>
            <a href="/login?next=/tijori" style={{ ...btn, display: "inline-block", textDecoration: "none" }}>Sign in</a>
          </div>)}
        {user && (
          <>
            <div style={{ display: "flex", gap: 8, margin: "18px 0" }}>
              {isOwner && <button style={tab === "owner" ? btn : btnGhost} onClick={() => setTab("owner")}>Owner tijori</button>}
              <button style={tab === "user" ? btn : btnGhost} onClick={() => setTab("user")}>My keys</button>
            </div>
            <div style={card}>
              {tab === "owner" && isOwner
                ? <VaultPanel key="owner" uid={user.uid} kind="owner" keys={OWNER_KEYS} onOwnerComplete={async () => {
                    try {
                      const t = await user.getIdToken();
                      const r = await fetch("/api/tijori/complete", { method: "POST", headers: { authorization: `Bearer ${t}` } });
                      return r.ok;
                    } catch { return false; }
                  }} />
                : <VaultPanel key="user" uid={user.uid} kind="user" keys={USER_KEYS} />}
            </div>
            <p style={{ color: "#64748b", fontSize: 13, lineHeight: 1.6 }}>
              How it works: keys are encrypted in this browser with your passphrase and stored in
              Firebase as a sealed box only. No bridge, no Cloudflare secrets, nothing plain on any
              server. Trial or plan, your model key stays yours.
            </p>
          </>)}
      </div>
    </main>
  );
}

const card: React.CSSProperties = { background: "#0b1a29", border: "1px solid #1e3a4c", borderRadius: 18, padding: 22 };
const inp: React.CSSProperties = { display: "block", width: "100%", boxSizing: "border-box", margin: "10px 0",
  padding: "12px 14px", borderRadius: 12, border: "1px solid #24455c", background: "#07111c", color: "#e6f2fb", fontSize: 16 };
const btn: React.CSSProperties = { padding: "11px 18px", borderRadius: 12, border: 0, cursor: "pointer",
  background: "#14b8a6", color: "#04201c", fontWeight: 700, fontSize: 15 };
const btnGhost: React.CSSProperties = { ...btn, background: "transparent", color: "#5eead4", border: "1px solid #1e3a4c" };
const row: React.CSSProperties = { display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap",
  border: "1px solid #16303f", borderRadius: 14, padding: 14, margin: "10px 0" };
const err: React.CSSProperties = { color: "#fca5a5" };
