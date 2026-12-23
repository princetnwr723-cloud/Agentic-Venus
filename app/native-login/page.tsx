"use client";

import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged, type AuthError, type User } from "firebase/auth";
import Logo from "@/components/Logo";
import AuthShell from "@/components/auth/AuthShell";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { auth } from "@/lib/firebase";
import { friendlyErrorText } from "@/lib/friendly-error";
import {
  SOCIAL_PROVIDER_LABELS, consumeSocialRedirectResult, isSocialProviderId,
  startSocialSignIn, type SocialProviderId,
} from "@/lib/auth-providers";
import { friendlySocialSignInError } from "@/lib/social-signin-core";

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
    void consumeSocialRedirectResult(auth).then((r) => { if (r.kind === "error") setMsg(r.message); });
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
      // iPad/iPhone browser: full-page sign-in with a working keyboard;
      // the challenge above is stashed, so the return still hands the
      // one-time code back to the app. Desktop: popup.
      const result = await startSocialSignIn(auth, provider);
      if (result === "redirecting") return;
      await finish(result);
    } catch (e) {
      setMsg(friendlySocialSignInError((e as AuthError)?.code ?? "", label));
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
