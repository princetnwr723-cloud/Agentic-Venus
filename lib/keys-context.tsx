"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import type { ProviderId } from "@/lib/providers";
import { phoneComputerKey, subscribeComputer } from "@/lib/native-computer";
import { MANAGED_E2B_KEY } from "@/lib/e2b-key";

// Both fields are vault placeholders ("vault:cred.site.e"), never the real login.
export type SavedLogin = { email: string; password: string };

type KeysState = {
  apiKeys: Partial<Record<ProviderId, string>>;
  e2bKey: string | null;
  /** Which computer the account uses: the phone/PC one ("phone") or the cloud (E2B) one ("cloud"). */
  pcSource: "phone" | "cloud";
  setPcSource: (s: "phone" | "cloud") => void;
  hasPhoneComputer: boolean;
  savedE2bKey: string | null;
  pcSandboxId: string | null;
  pcCredentials: Record<string, SavedLogin>;
  loading: boolean;
  saveProviderKey: (provider: ProviderId, key: string) => Promise<void>;
  saveE2bKey: (key: string) => Promise<void>;
  savePcSandboxId: (sandboxId: string | null) => Promise<void>;
  savePcCredential: (siteKey: string, login: SavedLogin) => Promise<void>;
};

const KeysContext = createContext<KeysState>({
  apiKeys: {}, e2bKey: null, pcSource: "phone", setPcSource: () => {}, hasPhoneComputer: false, savedE2bKey: null, pcSandboxId: null, pcCredentials: {}, loading: true,
  saveProviderKey: async () => {}, saveE2bKey: async () => {}, savePcSandboxId: async () => {}, savePcCredential: async () => {},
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
  const phoneKeyRef = useRef<string | null>(null);
  const { user } = useAuth();
  const [apiKeys, setApiKeys] = useState<Partial<Record<ProviderId, string>>>({});
  // The E2B key now lives on the server (E2B_API_KEY), so there is always a cloud computer to use: this is just the marker for it.
  const [savedE2bKey, setE2bKey] = useState<string | null>(MANAGED_E2B_KEY);
  // Inside the Android app, once the phone computer is set up and switched on, its key replaces the cloud computer key. Elsewhere: always null.
  const [phoneKey, setPhoneKey] = useState<string | null>(null);
  const [pcSandboxId, setPcSandboxId] = useState<string | null>(null);
  const [pcCredentials, setPcCredentials] = useState<Record<string, SavedLogin>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setApiKeys({}); setE2bKey(MANAGED_E2B_KEY); setPhoneKey(null); setPcSandboxId(null); setPcCredentials({}); setLoading(false);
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
      setE2bKey(desktopLocalKey() ?? d?.e2bKey ?? MANAGED_E2B_KEY);
      setPcSandboxId(d?.pcSandboxId ?? null);
      setPcCredentials(d?.pcCredentials ?? {});
      setLoading(false);
    })().catch(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [user]);

  // The phone computer: ask once, then again whenever it changes (set up, switched on or off), and every 15 s until it has a key
  // (the login can reach the app a moment after the screen opens).
  useEffect(() => {
    if (!user) return;
    let dead = false;
    const read = () => { void phoneComputerKey().then((k) => { if (!dead) setPhoneKey(k); }).catch(() => undefined); };
    read();
    const off = subscribeComputer(read);
    const id = window.setInterval(() => { if (!phoneKeyRef.current) read(); }, 15_000);
    return () => { dead = true; off(); window.clearInterval(id); };
  }, [user]);
  useEffect(() => { phoneKeyRef.current = phoneKey; }, [phoneKey]);

  // The user's own choice (kept on this device): "phone" = the computer on this phone, "cloud" = their own E2B key.
  // With nothing chosen, the phone computer is used when it exists, otherwise the E2B key.
  const [pcSource, setPcSourceState] = useState<"phone" | "cloud">("phone");
  useEffect(() => {
    try { setPcSourceState(localStorage.getItem("venus.pcSource") === "cloud" ? "cloud" : "phone"); } catch { /* private mode: keep the default */ }
  }, []);
  function setPcSource(s: "phone" | "cloud") {
    setPcSourceState(s);
    try { localStorage.setItem("venus.pcSource", s); } catch { /* not saved: still works for this visit */ }
    // the server (routines, scheduled and background tasks, also with every app closed) follows the same choice:
    // "phone" = own phone / PC when it is online (the cloud computer only as a backup), "cloud" = E2B only
    void fetch("/api/local", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prefer", source: s === "cloud" ? "cloud" : "auto" }) }).catch(() => {});
  }
  const useCloud = pcSource === "cloud" && Boolean(savedE2bKey);
  const e2bKey: string | null = desktopLocalKey() ? savedE2bKey : (useCloud ? savedE2bKey : (phoneKey ?? savedE2bKey ?? MANAGED_E2B_KEY));

  async function saveProviderKey(provider: ProviderId, key: string) {
    if (!user) return;
    const d = await vault({ action: "set", name: `provider.${provider}`, value: key });
    setApiKeys((prev) => ({ ...prev, [provider]: d.placeholder as string }));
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
    <KeysContext.Provider value={{ apiKeys, e2bKey, pcSource, setPcSource, hasPhoneComputer: Boolean(phoneKey), savedE2bKey, pcSandboxId, pcCredentials, loading, saveProviderKey, saveE2bKey, savePcSandboxId, savePcCredential }}>
      {children}
    </KeysContext.Provider>
  );
}

export function useKeys() {
  return useContext(KeysContext);
}