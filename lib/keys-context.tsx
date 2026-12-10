"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import type { ProviderId } from "@/lib/providers";
import { MANAGED_E2B_KEY, isOwnE2bKey } from "@/lib/e2b-key";
import { useAccess } from "@/lib/billing-client";

// Both fields are vault placeholders ("vault:cred.site.e"), never the real login.
export type SavedLogin = { email: string; password: string };

type KeysState = {
  apiKeys: Partial<Record<ProviderId, string>>;
  e2bKey: string | null;
  savedE2bKey: string | null;
  pcSandboxId: string | null;
  pcCredentials: Record<string, SavedLogin>;
  loading: boolean;
  saveProviderKey: (provider: ProviderId, key: string) => Promise<void>;
  /** After Sign in with ChatGPT / Disconnect: set (or clear with null) the reference the browser keeps for a provider. */
  setProviderRef: (provider: ProviderId, ref: string | null) => void;
  saveE2bKey: (key: string) => Promise<void>;
  savePcSandboxId: (sandboxId: string | null) => Promise<void>;
  savePcCredential: (siteKey: string, login: SavedLogin) => Promise<void>;
};

const KeysContext = createContext<KeysState>({
  apiKeys: {}, e2bKey: null, savedE2bKey: null, pcSandboxId: null, pcCredentials: {}, loading: true,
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
    Object.values(d.pcCredentials ?? {}).some((c) => c && (!isPh(c.email) || !isPh(c.password)))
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

  useEffect(() => {
    if (!user) {
      setApiKeys({}); setE2bKey(null); setPcSandboxId(null); setPcCredentials({}); setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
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
    })().catch(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [user]);

  // Paid plan (or the owner): the platform's cloud computer, the marker. Free plan: only the person's own saved E2B key (null = none yet,
  // and the app then opens Settings to ask for it). The desktop app keeps its own PC key. The server enforces the same rule.
  const ownKey = savedE2bKey && (savedE2bKey.startsWith("vault:") || isOwnE2bKey(savedE2bKey)) ? savedE2bKey : null;
  const e2bKey: string | null = desktopLocalKey() ? savedE2bKey : access?.access === "paid" ? MANAGED_E2B_KEY : ownKey;

  async function saveProviderKey(provider: ProviderId, key: string) {
    if (!user) return;
    const d = await vault({ action: "set", name: `provider.${provider}`, value: key });
    setApiKeys((prev) => ({ ...prev, [provider]: d.placeholder as string }));
  }

  function setProviderRef(provider: ProviderId, ref: string | null) {
    setApiKeys((prev) => {
      const next = { ...prev };
      if (ref) next[provider] = ref; else delete next[provider];
      return next;
    });
  }

  async function saveE2bKey(key: string) {
    if (!user) return;
    const d = await vault({ action: "set", name: "e2b", value: key });
    if (!desktopLocalKey()) setE2bKey(d.placeholder as string);
  }

  // Not a secret, and the only field the Firestore rules let the browser write on your user document.
  async function savePcSandboxId(sandboxId: string | null) {
    if (!user) return;
    setPcSandboxId(sandboxId);
    await setDoc(doc(db, "users", user.uid), { pcSandboxId: sandboxId }, { merge: true });
  }

  async function savePcCredential(siteKey: string, login: SavedLogin) {
    if (!user || !siteKey) return;
    const d = await vault({ action: "saveCredential", site: siteKey, email: login.email, password: login.password });
    setPcCredentials((prev) => ({ ...prev, [siteKey]: { email: d.email as string, password: d.password as string } }));
  }

  return (
    <KeysContext.Provider value={{ apiKeys, e2bKey, savedE2bKey, pcSandboxId, pcCredentials, loading, saveProviderKey, setProviderRef, saveE2bKey, savePcSandboxId, savePcCredential }}>
      {children}
    </KeysContext.Provider>
  );
}

export function useKeys() {
  return useContext(KeysContext);
}