"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import type { ProviderId } from "@/lib/providers";
import { MANAGED_E2B_KEY, isOwnE2bKey } from "@/lib/e2b-key";
import { useAccess } from "@/lib/billing-client";
import { loginSiteKey } from "@/lib/login-card-core";

// Every field is a vault placeholder ("vault:cred.site.e"), never the real login. Only the fields
// the owner entered on the secure login card exist; once=true means delete after first use.
export type SavedLogin = { email?: string; username?: string; phone?: string; password?: string; once?: boolean; onceFields?: string[]; otp?: string; otpAt?: number };

type KeysState = {
  apiKeys: Partial<Record<ProviderId, string>>;
  e2bKey: string | null;
  savedE2bKey: string | null;
  pcSandboxId: string | null;
  pcCredentials: Record<string, SavedLogin>;
  loading: boolean;
  /** The keys document could not be read: apiKeys may be incomplete, do not treat as "no AI". */
  keysError: boolean;
  saveProviderKey: (provider: ProviderId, key: string) => Promise<void>;
  /** After Sign in with ChatGPT / Disconnect: set (or clear with null) the reference the browser keeps for a provider. */
  setProviderRef: (provider: ProviderId, ref: string | null) => void;
  saveE2bKey: (key: string) => Promise<void>;
  savePcSandboxId: (sandboxId: string | null) => Promise<void>;
  savePcCredential: (siteKey: string, login: Partial<Record<"email" | "username" | "phone" | "password", string>>, once?: boolean) => Promise<void>;
};

const KeysContext = createContext<KeysState>({
  apiKeys: {}, e2bKey: null, savedE2bKey: null, pcSandboxId: null, pcCredentials: {}, loading: true, keysError: false,
  saveProviderKey: async () => {}, setProviderRef: () => {}, saveE2bKey: async () => {}, savePcSandboxId: async () => {}, savePcCredential: async () => {},
});

type UserDoc = {
  apiKeys?: Partial<Record<ProviderId, string>>;
  e2bKey?: string;
  pcSandboxId?: string;
  pcCredentials?: Record<string, SavedLogin>;
};

// Inside the desktop app (and only there) the computer key is this PC's own local key, so no E2B key is needed.
// On the website nothing changes: it keeps using the E2B key the user saved.
function desktopLocalKey(): string | null {
  if (typeof window === "undefined") return null;
  const k = (window as unknown as { venusDesktop?: { localKey?: string | null } }).venusDesktop?.localKey;
  return typeof k === "string" && k.startsWith("venus-local:") ? k : null;
}

const isPh = (v: unknown) => typeof v === "string" && v.startsWith("vault:");
const needsMigration = (d?: UserDoc) =>
  Boolean(d && (
    Object.values(d.apiKeys ?? {}).some((v) => v && !isPh(v)) ||
    (d.e2bKey && !isPh(d.e2bKey)) ||
    Object.values(d.pcCredentials ?? {}).some((c) => c && [c.email, c.username, c.phone, c.password].some((v) => v && !isPh(v)))
  ));

async function vault(body: Record<string, unknown>) {
  const res = await fetch("/api/vault", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "Could not save the secret.");
  return d;
}

export function KeysProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [apiKeys, setApiKeys] = useState<Partial<Record<ProviderId, string>>>({});
  // The key the person saved themselves (Free plan). Paid plans use the platform's computer: the marker below, no key needed.
  const [savedE2bKey, setE2bKey] = useState<string | null>(null);
  const access = useAccess();
  const [pcSandboxId, setPcSandboxId] = useState<string | null>(null);
  const [pcCredentials, setPcCredentials] = useState<Record<string, SavedLogin>>({});
  const [loading, setLoading] = useState(true);
  const [keysError, setKeysError] = useState(false);

  useEffect(() => {
    if (!user) {
      setApiKeys({}); setE2bKey(null); setPcSandboxId(null); setPcCredentials({}); setLoading(false); setKeysError(false);
      return;
    }
    let alive = true;
    setLoading(true); setKeysError(false);
    const read = async () => (await getDoc(doc(db, "users", user.uid))).data() as UserDoc | undefined;
    (async () => {
      let d = await read();
      // One-time, idempotent: encrypt anything that is still stored in plain text.
      const flag = `av:vault:${user.uid}`;
      if (needsMigration(d) || !localStorage.getItem(flag)) {
        try { await vault({ action: "migrate" }); localStorage.setItem(flag, "1"); d = await read(); }
        catch { /* VAULT_KEY not set yet: keep working with the old values */ }
      }
      if (!alive) return;
      setApiKeys(d?.apiKeys ?? {});
      setE2bKey(desktopLocalKey() ?? (d?.e2bKey && d.e2bKey !== MANAGED_E2B_KEY ? d.e2bKey : null));
      setPcSandboxId(d?.pcSandboxId ?? null);
      setPcCredentials(d?.pcCredentials ?? {});
      setLoading(false);
    })().catch(() => { if (alive) { setKeysError(true); setLoading(false); } });
    return () => { alive = false; };
  }, [user]);

  // Paid plan (or the owner): the platform's cloud computer, the marker. Free plan: only the person's own saved E2B key (null = none yet,
  // and the app then opens Settings to ask for it). The desktop app keeps its own PC key. The server enforces the same rule.
  const ownKey = savedE2bKey && (savedE2bKey.startsWith("vault:") || isOwnE2bKey(savedE2bKey)) ? savedE2bKey : null;
  const e2bKey: string | null = desktopLocalKey() ? savedE2bKey : access?.access === "paid" ? MANAGED_E2B_KEY : ownKey;

  async function saveProviderKey(provider: ProviderId, key: string) {
    if (!user) throw new Error("You are signed out. Sign in again, then save the key.");
    if (!key.trim()) throw new Error("Paste your API key first.");
    if (key.trim().length > 512) throw new Error("That is too long for an API key. Paste only the key itself.");
    const d = await vault({ action: "set", name: `provider.${provider}`, value: key });
    setApiKeys((prev) => ({ ...prev, [provider]: d.placeholder as string }));
  }

  function setProviderRef(provider: ProviderId, ref: string | null) {
    setApiKeys((prev) => {
      if ((prev[provider] ?? null) === ref) return prev; // no change, no re-render loop
      const next = { ...prev };
      if (ref) next[provider] = ref; else delete next[provider];
      return next;
    });
  }

  async function saveE2bKey(key: string) {
    if (!user) throw new Error("You are signed out. Sign in again, then save the key.");
    if (!key.trim()) throw new Error("Paste your E2B key first.");
    const d = await vault({ action: "set", name: "e2b", value: key });
    if (!desktopLocalKey()) setE2bKey(d.placeholder as string);
  }

  // Not a secret, and the only field the Firestore rules let the browser write on your user document.
  async function savePcSandboxId(sandboxId: string | null) {
    if (!user) return;
    setPcSandboxId(sandboxId);
    await setDoc(doc(db, "users", user.uid), { pcSandboxId: sandboxId }, { merge: true });
  }

  async function savePcCredential(siteKey: string, login: Partial<Record<"email" | "username" | "phone" | "password", string>>, once = false) {
    if (!user) throw new Error("You are signed out. Sign in again, then save the login.");
    // One canonical key however the site was named ("github.com" / "GitHub" -> "githubcom"),
    // A complete login replaces the old one; a one-step save (username card, then password
    // card) merges server-side so neither step wipes the other (mergeSavedLogin).
    const site = loginSiteKey(siteKey);
    if (!site) throw new Error("Which site is this login for?");
    const d = await vault({ action: "saveCredential", site, values: login, once });
    setPcCredentials((prev) => ({ ...prev, [site]: d as SavedLogin }));
  }

  return (
    <KeysContext.Provider value={{ apiKeys, e2bKey, savedE2bKey, pcSandboxId, pcCredentials, loading, keysError, saveProviderKey, setProviderRef, saveE2bKey, savePcSandboxId, savePcCredential }}>
      {children}
    </KeysContext.Provider>
  );
}

export function useKeys() {
  return useContext(KeysContext);
}