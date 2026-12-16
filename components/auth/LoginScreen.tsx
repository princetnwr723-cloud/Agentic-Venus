"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  createUserWithEmailAndPassword, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, type AuthError,
} from "firebase/auth";
import Logo from "@/components/Logo";
import AuthShell from "@/components/auth/AuthShell";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import {
  SOCIAL_PROVIDER_LABELS, createSocialAuthProvider, type SocialProviderId,
} from "@/lib/auth-providers";
import { isNativeApp, nativeProviderLogin } from "@/lib/native";

type Desktop = { startLogin?: (provider: SocialProviderId) => Promise<void> };
const desktop = () => (window as unknown as { venusDesktop?: Desktop }).venusDesktop;

function friendly(code: string, provider = "Google") {
  switch (code) {
    case "auth/email-already-in-use": return "That email already has an account. Sign in instead.";
    case "auth/invalid-email": return "That email doesn't look right.";
    case "auth/weak-password": return "Use at least 6 characters for the password.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found": return "Email or password is incorrect.";
    case "auth/too-many-requests": return "Too many tries. Wait a few minutes and try again.";
    case "auth/network-request-failed": return "No internet connection. Check it and try again.";
    case "auth/unauthorized-domain": return "Add this domain to Authorized domains in Firebase.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request": return `${provider} sign-in was closed before finishing.`;
    case "auth/operation-not-allowed": return `${provider} sign-in is not enabled yet. Enable it in Firebase Authentication.`;
    case "auth/account-exists-with-different-credential":
      return "That email already has an account with another sign-in method. Sign in with that method first.";
    default: return "Something went wrong. Try again.";
  }
}

/** Sign in or create an account: website (/login), phone app (/app-login) and PC app. */
export default function LoginScreen() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"email" | "password">("email");
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyProvider, setBusyProvider] = useState<SocialProviderId | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => { setSignup(new URLSearchParams(window.location.search).get("mode") === "signup"); }, []);
  useEffect(() => {
    if (!loading && user) router.replace(isNativeApp() ? "/m" : "/dashboard");
  }, [user, loading, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setNote(null);
    if (step === "email") { setStep("password"); return; }
    setBusy(true);
    try {
      if (signup) await createUserWithEmailAndPassword(auth, email, password);
      else await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setNote({ text: friendly((err as AuthError)?.code ?? ""), bad: true });
      setBusy(false);
    }
  }

  async function social(provider: SocialProviderId) {
    const label = SOCIAL_PROVIDER_LABELS[provider];
    setNote(null);
    try {
      // Social sign-in is unreliable inside app windows, so both apps hand it to the real browser
      if (isNativeApp()) {
        await nativeProviderLogin(provider);
        setNote({ text: `Finish signing in with ${label} in your browser. You will come back to the app automatically.` });
      } else if (desktop()) {
        const start = desktop()?.startLogin;
        if (!start) { setNote({ text: `Update the AgenticVenus desktop app to use ${label} here, or use email.`, bad: true }); return; }
        await start(provider);
        setNote({ text: `Finish signing in with ${label} in your browser. You will come back to the app automatically.` });
      } else {
        setBusy(true);
        setBusyProvider(provider);
        await signInWithPopup(auth, createSocialAuthProvider(provider));
      }
    } catch (err) {
      setNote({ text: friendly((err as AuthError)?.code ?? "", label), bad: true });
      setBusy(false);
      setBusyProvider(null);
    }
  }

  async function reset() {
    setNote(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setNote({ text: "If that email has an account, a reset link is on its way." });
    } catch (err) {
      setNote({ text: friendly((err as AuthError)?.code ?? ""), bad: true });
    }
  }

  return (
    <AuthShell>
      <div className="au-box">
        <div className="au-mark"><Logo size={44} withWordmark={false} /></div>
        <h1>Welcome to AgenticVenus</h1>
        <p className="au-sub">{signup ? "Create your account" : "Sign in or create your account"}</p>

        <SocialSignInButtons onSelect={social} busyProvider={busyProvider} disabled={busy && busyProvider === null} />
        <div className="au-or">or</div>

        <form onSubmit={submit}>
          <label className="au-label" htmlFor="au-email">Email</label>
          <input id="au-email" className="au-input" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          {step === "password" && (
            <>
              <label className="au-label" htmlFor="au-password">Password</label>
              <input id="au-password" className="au-input" type="password" required minLength={6} autoFocus autoComplete={signup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
            </>
          )}
          <button type="submit" disabled={busy} className="au-btn au-primary">
            {busy && <Loader2 size={16} className="animate-spin" />}
            {step === "email" ? "Continue with email" : signup ? "Create account" : "Sign in"}
          </button>
        </form>

        <div className="au-row">
          <button type="button" className="au-link" onClick={() => { setSignup(!signup); setNote(null); }}>
            {signup ? "Already have an account? Sign in" : "New here? Create an account"}
          </button>
          {step === "password" && !signup && <button type="button" className="au-link" onClick={reset}>Forgot password?</button>}
        </div>

        {note && <p role="alert" className={`au-note ${note.bad ? "bad" : ""}`}>{note.text}</p>}

        <p className="au-legal">By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.</p>
      </div>
    </AuthShell>
  );
}
