"use client";

import { useEffect, useRef, useState } from "react";
import {
  getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect,
  type AuthError, type User,
} from "firebase/auth";
import Logo from "@/components/Logo";
import AuthShell from "@/components/auth/AuthShell";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { auth } from "@/lib/firebase";
import { friendlyErrorText } from "@/lib/friendly-error";
import {
  SOCIAL_PROVIDER_LABELS, createSocialAuthProvider, isSocialProviderId,
  type SocialProviderId,
} from "@/lib/auth-providers";

const KEY = "venus_native_challenge";
const PROVIDER_KEY = "venus_native_provider";
const SCHEME = "agenticvenus";

/** Opened by the app in the real browser (social login is unreliable inside an app's WebView). Hands a one-time code back to the app. */
export default function NativeLogin() {
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyProvider, setBusyProvider] = useState<SocialProviderId | null>(null);
  const [msg, setMsg] = useState("");
  const [back, setBack] = useState("");
  const finishing = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get("challenge");
    if (c && /^[A-Za-z0-9_-]{43}$/.test(c)) sessionStorage.setItem(KEY, c);
    const provider = params.get("provider");
    if (isSocialProviderId(provider)) sessionStorage.setItem(PROVIDER_KEY, provider);
    getRedirectResult(auth).catch((e: AuthError) => setMsg(e.code || "Login failed."));
    return onAuthStateChanged(auth, setUser);
  }, []);

  async function finish(u: User) {
    // Continue-as and the popup return can race: one code is minted, once.
    if (finishing.current) return;
    finishing.current = true;
    const challenge = sessionStorage.getItem(KEY) || "";
    if (!challenge) { setMsg("Open the app and tap a sign-in button again."); finishing.current = false; setBusy(false); setBusyProvider(null); return; }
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
      sessionStorage.removeItem(PROVIDER_KEY);
      const url = `${SCHEME}://auth?code=${encodeURIComponent(j.code)}`;
      setBack(url);
      window.location.href = url;
    } catch (e) {
      setMsg(friendlyErrorText(e, "Login failed."));
      finishing.current = false;
    }
    setBusy(false);
    setBusyProvider(null);
  }

  async function social(provider: SocialProviderId) {
    const label = SOCIAL_PROVIDER_LABELS[provider];
    setMsg("");
    setBusy(true);
    setBusyProvider(provider);
    sessionStorage.setItem(PROVIDER_KEY, provider);
    try {
      const cred = await signInWithPopup(auth, createSocialAuthProvider(provider));
      await finish(cred.user);
    } catch (e) {
      const code = (e as AuthError)?.code ?? "";
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment" || code === "auth/cancelled-popup-request") {
        await signInWithRedirect(auth, createSocialAuthProvider(provider));
        return;
      }
      if (code === "auth/unauthorized-domain") setMsg("Add this domain to Authorized domains in Firebase.");
      else if (code === "auth/operation-not-allowed") setMsg(`${label} sign-in is not enabled yet. Enable it in Firebase Authentication.`);
      else if (code === "auth/account-exists-with-different-credential") setMsg("That email already has an account with another sign-in method. Sign in with that method first.");
      else if (code === "auth/popup-closed-by-user") setMsg(`${label} sign-in was closed before finishing.`);
      else setMsg(`${label} sign-in failed. Try again.`);
      setBusy(false);
      setBusyProvider(null);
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
        <SocialSignInButtons onSelect={social} busyProvider={busyProvider} disabled={busy && busyProvider === null} />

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
