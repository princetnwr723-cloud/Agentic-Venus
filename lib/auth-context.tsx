"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { installSecureFetch } from "@/lib/secure-fetch";
import { track } from "@/lib/analytics";
import { consumeSocialRedirectResult, socialRedirectPending } from "@/lib/auth-providers";

export const SIGNED_IN_HINT = "av:signed-in";

type AuthState = {
  user: User | null;
  loading: boolean;
};

const AuthContext = createContext<AuthState>({ user: null, loading: true });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Idempotent. Runs before any child effect, so no API call can go out without the token.
  installSecureFetch(async () => (auth.currentUser ? auth.currentUser.getIdToken() : null));

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Back from a full-page Google/Apple/GitHub sign-in (iPad/iPhone/installed
    // app)? Finish it here, whichever page the return lands on, and hold
    // `loading` until it settles: onAuthStateChanged can report "signed out"
    // first, and acting on that would bounce dashboard -> login -> dashboard.
    let redirectSettled = !socialRedirectPending();
    if (!redirectSettled) {
      void consumeSocialRedirectResult(auth).finally(() => {
        redirectSettled = true;
        if (auth.currentUser) setUser(auth.currentUser);
        setLoading(false);
      });
    }
    // if the browser never answers (a stuck IndexedDB, a blocked network), stop waiting after 10 s
    // instead of showing "Loading" for ever; a late answer still arrives and fixes the state
    const giveUp = setTimeout(() => setLoading(false), 10_000);
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      clearTimeout(giveUp);
      setUser(u);
      if (u || redirectSettled) setLoading(false);
      // a hint for the next start: "this device was signed in", so the login page never flashes (see LoginScreen)
      try { if (u) localStorage.setItem(SIGNED_IN_HINT, "1"); else if (redirectSettled) localStorage.removeItem(SIGNED_IN_HINT); } catch { /* private mode */ }
      if (u) { try { const k = `av:login-tracked:${u.uid}`; if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, "1"); track("login"); } } catch { /* ignore */ } }
    });
    return () => { clearTimeout(giveUp); unsubscribe(); };
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
