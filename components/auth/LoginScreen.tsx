"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  GoogleAuthProvider, createUserWithEmailAndPassword, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, type AuthError,
} from "firebase/auth";
import Logo from "@/components/Logo";
import AuthShell from "@/components/auth/AuthShell";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { isNativeApp, nativeGoogleLogin } from "@/lib/native";

type Desktop = { startLogin?: () => Promise<void> };
const desktop = () => (window as unknown as { venusDesktop?: Desktop }).venusDesktop;

function friendly(code: string) {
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
    case "auth/popup-closed-by-user": return "Google sign-in was closed before finishing.";
    default: return "Something went wrong. Try again.";
  }
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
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

  async function google() {
    setNote(null);
    try {
      // Google blocks sign-in inside app windows, so both apps hand it to the real browser
      if (isNativeApp()) {
        await nativeGoogleLogin();
        setNote({ text: "Finish signing in with Google in your browser. You will come back to the app automatically." });
      } else if (desktop()) {
        const start = desktop()?.startLogin;
        if (!start) { setNote({ text: "Update the AgenticVenus desktop app to use Google here, or use email.", bad: true }); return; }
        await start();
        setNote({ text: "Finish signing in with Google in your browser. You will come back to the app automatically." });
      } else {
        setBusy(true);
        await signInWithPopup(auth, new GoogleAuthProvider());
      }
    } catch (err) {
      setNote({ text: friendly((err as AuthError)?.code ?? ""), bad: true });
      setBusy(false);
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

        <button type="button" onClick={google} disabled={busy} className="au-btn au-google">
          <GoogleG /> Continue with Google
        </button>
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
