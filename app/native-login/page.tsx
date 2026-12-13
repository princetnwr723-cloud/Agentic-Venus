"use client";

import { useEffect, useState } from "react";
import {
  GoogleAuthProvider, getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect,
  type AuthError, type User,
} from "firebase/auth";
import Logo from "@/components/Logo";
import AuthShell from "@/components/auth/AuthShell";
import { auth } from "@/lib/firebase";

const KEY = "venus_native_challenge";
const SCHEME = "agenticvenus";

/** Opened by the Android app in Chrome (Google blocks login inside an app's WebView). Hands a one-time code back to the app. */
export default function NativeLogin() {
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [back, setBack] = useState("");

  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("challenge");
    if (c && /^[A-Za-z0-9_-]{43}$/.test(c)) sessionStorage.setItem(KEY, c);
    getRedirectResult(auth).catch((e: AuthError) => setMsg(e.code || "Login failed."));
    return onAuthStateChanged(auth, setUser);
  }, []);

  async function finish(u: User) {
    const challenge = sessionStorage.getItem(KEY) || "";
    if (!challenge) { setMsg("Open the app and tap 'Continue with Google' again."); setBusy(false); return; }
    setBusy(true);
    try {
      const token = await u.getIdToken();
      const r = await fetch("/api/native-auth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ challenge }),
      });
      const j = (await r.json()) as { code?: string; error?: string };
      if (!r.ok || !j.code) throw new Error(j.error || "Login failed.");
      sessionStorage.removeItem(KEY);
      const url = `${SCHEME}://auth?code=${encodeURIComponent(j.code)}`;
      setBack(url);
      window.location.href = url;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Login failed.");
    }
    setBusy(false);
  }

  async function google() {
    setMsg("");
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, new GoogleAuthProvider());
      await finish(cred.user);
    } catch (e) {
      const code = (e as AuthError)?.code ?? "";
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment" || code === "auth/cancelled-popup-request") {
        await signInWithRedirect(auth, new GoogleAuthProvider());
        return;
      }
      setMsg(code === "auth/unauthorized-domain" ? "Add this domain to Authorized domains in Firebase." : "Google sign-in failed. Try again.");
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <div className="au-box">
        <div className="au-mark"><Logo size={44} withWordmark={false} /></div>
        <h1>Welcome to AgenticVenus</h1>
        <p className="au-sub">Sign in, then you will return to the app.</p>

        {user && (
          <button onClick={() => void finish(user)} disabled={busy} className="au-btn au-primary">
            Continue as {user.email || "this account"}
          </button>
        )}
        <button onClick={() => void google()} disabled={busy} className="au-btn au-google">
          {user ? "Use another Google account" : "Continue with Google"}
        </button>

        {msg && <p role="alert" className="au-note bad">{msg}</p>}
        {back && (
          <a href={back} className="au-link mt-4 block underline">
            If the app does not open by itself, tap here
          </a>
        )}
      </div>
    </AuthShell>
  );
}
