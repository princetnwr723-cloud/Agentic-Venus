"use client";
// Settings → API keys: the AI providers (and the cloud computer key). Same behaviour as before, new look.
import { useState } from "react";
import { ExternalLink, KeyRound, Monitor } from "lucide-react";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { useKeys } from "@/lib/keys-context";
import { useAccess } from "@/lib/billing-client";
import { isOwnE2bKey } from "@/lib/e2b-key";
import VaultHealth from "@/components/dashboard/VaultHealth";
import FountSettings from "@/components/fount/FountSettings";
import ChatGptSignIn from "@/components/dashboard/ChatGptSignIn";
import ClaudeConnect from "@/components/dashboard/ClaudeConnect";
import LocalAgentsLink from "@/components/dashboard/LocalAgentsLink";
import { Card, SectionTitle } from "@/components/settings/ui";

function mask(key?: string | null) {
  if (!key) return null;
  if (key.startsWith("vault:")) {
    const hint = key.split("#")[1];
    return hint ? `••••${hint}` : "••••";
  }
  return key.length <= 6 ? "••••" : `••••${key.slice(-4)}`;
}

const inputCls = "min-w-0 flex-1 rounded-xl border border-line bg-bg px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";
const saveCls = "rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-[0_4px_14px_rgba(91,76,245,0.3)] hover:opacity-90";

export default function KeysSection() {
  const { apiKeys, saveProviderKey, savedE2bKey, saveE2bKey } = useKeys();
  const access = useAccess();
  const [e2bDraft, setE2bDraft] = useState("");
  const [drafts, setDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const flash = (id: string) => { setSavedFlash(id); setTimeout(() => setSavedFlash((v) => (v === id ? null : v)), 1500); };

  async function handleSaveProvider(id: ProviderId) {
    const value = (drafts[id] ?? "").trim();
    if (!value) return;
    setError(null);
    try { await saveProviderKey(id, value); setDrafts((d) => ({ ...d, [id]: "" })); flash(id); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save the key."); }
  }
  async function handleSaveE2b() {
    const value = e2bDraft.trim();
    if (!value) return;
    setError(null);
    try { await saveE2bKey(value); setE2bDraft(""); flash("e2b"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save the key."); }
  }

  const managed = access?.access === "paid";
  const hasOwnE2b = Boolean(savedE2bKey) && (savedE2bKey!.startsWith("vault:") || isOwnE2bKey(savedE2bKey));
  const providers = PROVIDERS.filter((p) => p.id !== "chatgpt" && p.id !== "anthropic");
  const connected = PROVIDERS.filter((p) => apiKeys[p.id]).length;

  return (
    <div>
      <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">
        Add at least one AI provider to start chatting. Keys are encrypted on the server — your browser only keeps a masked reference, so a key can&apos;t be read back, only replaced.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        {PROVIDERS.map((p) => (
          <span key={p.id} className="flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-muted">
            <span className={`h-2 w-2 rounded-full ${apiKeys[p.id] ? "bg-avatar-teal shadow-[0_0_8px_rgba(63,201,174,0.7)]" : "bg-faint"}`} />
            {p.label}
            <span className="text-faint">{apiKeys[p.id] ? "connected" : "not connected"}</span>
          </span>
        ))}
      </div>
      {connected === 0 && <p className="mb-4 rounded-2xl border border-gold/40 bg-goldSoft px-4 py-3 text-sm text-ink">No provider connected yet. Sign in or paste one key below to start.</p>}

      <VaultHealth />
      {error && <p className="mb-3 rounded-2xl border border-red-900/50 bg-red-950/40 px-4 py-2.5 text-sm text-red-300">{error}</p>}

      <ChatGptSignIn />
      <ClaudeConnect />
      <LocalAgentsLink />

      <SectionTitle icon={<KeyRound size={18} />}>Model providers</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        {providers.map((p) => (
          <Card key={p.id} className="!p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[15px] font-medium text-ink">{p.id === "openai" ? "OpenAI API key (ChatGPT / GPT models)" : p.label}</span>
              <a href={p.keysUrl} target="_blank" rel="noreferrer" className="shrink-0 text-faint hover:text-ink" title="Get a key" aria-label={`Get a ${p.label} key`}><ExternalLink size={14} /></a>
            </div>
            {apiKeys[p.id] && <p className="mb-2 text-xs text-avatar-teal">Connected · {mask(apiKeys[p.id])}</p>}
            <div className="flex gap-2">
              <input
                type="password"
                placeholder={apiKeys[p.id] ? "Paste a new key to replace it" : p.placeholder}
                value={drafts[p.id] ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
                aria-label={`${p.label} API key`}
                className={inputCls}
              />
              <button onClick={() => handleSaveProvider(p.id)} className={saveCls}>{savedFlash === p.id ? "Saved" : "Save"}</button>
            </div>
          </Card>
        ))}
      </div>

      <div className="my-6 h-px bg-line" />
      <FountSettings />

      <SectionTitle icon={<Monitor size={18} />}>Computer</SectionTitle>
      {managed ? (
        <Card><p className="text-sm leading-relaxed text-muted">Included in your plan. Every chat and every agent tool gets its browser automatically — no key to add.</p></Card>
      ) : (
        <Card>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[15px] font-medium text-ink">E2B API key (cloud computer)</span>
            <div className="flex items-center gap-2">
              {hasOwnE2b && <span className="text-xs text-avatar-teal">Connected · {mask(savedE2bKey)}</span>}
              <a href="https://e2b.dev/dashboard?tab=keys" target="_blank" rel="noreferrer" className="text-faint hover:text-ink" title="Get a key" aria-label="Get an E2B key"><ExternalLink size={14} /></a>
            </div>
          </div>
          <div className="flex gap-2">
            <input type="password" placeholder={hasOwnE2b ? "Paste a new key to replace it" : "e2b_..."} value={e2bDraft} onChange={(e) => setE2bDraft(e.target.value)} aria-label="E2B API key" className={inputCls} />
            <button onClick={handleSaveE2b} className={saveCls}>{savedFlash === "e2b" ? "Saved" : "Save"}</button>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-faint">The Free plan runs the cloud computer on your own E2B account, so it needs your key. Paid plans include the cloud computer, no key needed.</p>
        </Card>
      )}
    </div>
  );
}
