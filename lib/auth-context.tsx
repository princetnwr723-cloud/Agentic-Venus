"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { installSecureFetch } from "@/lib/secure-fetch";
import { track } from "@/lib/analytics";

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
    // if the browser never answers (a stuck IndexedDB, a blocked network), stop waiting after 10 s
    // instead of showing "Loading" for ever; a late answer still arrives and fixes the state
    const giveUp = setTimeout(() => setLoading(false), 10_000);
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      clearTimeout(giveUp);
      setUser(u);
      setLoading(false);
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
