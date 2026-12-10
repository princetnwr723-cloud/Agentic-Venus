"use client";

import { useState } from "react";
import Link from "next/link";
import { X, ExternalLink, Store, ChevronRight, Maximize2 } from "lucide-react";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { useKeys } from "@/lib/keys-context";
import { useAccess } from "@/lib/billing-client";
import { isOwnE2bKey } from "@/lib/e2b-key";
import VaultHealth from "@/components/dashboard/VaultHealth";
import PlansPanel from "@/components/dashboard/PlansPanel";
import PlansFullscreen from "@/components/plans/PlansFullscreen";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import FountSettings from "@/components/fount/FountSettings";
import ChatGptSignIn from "@/components/dashboard/ChatGptSignIn";
import ClaudeConnect from "@/components/dashboard/ClaudeConnect";
import LocalAgentsLink from "@/components/dashboard/LocalAgentsLink";

function mask(key?: string | null) {
  if (!key) return null;
  if (key.startsWith("vault:")) {
    const hint = key.split("#")[1];
    return hint ? `••••${hint}` : "••••";
  }
  return key.length <= 6 ? "••••" : `••••${key.slice(-4)}`;
}

export default function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { apiKeys, saveProviderKey, savedE2bKey, saveE2bKey } = useKeys();
  const access = useAccess();
  const [e2bDraft, setE2bDraft] = useState("");
  const [tab, setTab] = useState<"keys" | "plans">("keys");
  const [plansFull, setPlansFull] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function flash(id: string) {
    setSavedFlash(id);
    setTimeout(() => setSavedFlash((v) => (v === id ? null : v)), 1500);
  }

  async function handleSaveProvider(id: ProviderId) {
    const value = (drafts[id] ?? "").trim();
    if (!value) return;
    setError(null);
    try {
      await saveProviderKey(id, value);
      setDrafts((d) => ({ ...d, [id]: "" }));
      flash(id);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the key."); }
  }

  async function handleSaveE2b() {
    const value = e2bDraft.trim();
    if (!value) return;
    setError(null);
    try {
      await saveE2bKey(value);
      setE2bDraft("");
      flash("e2b");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the key."); }
  }

  const managed = access?.access === "paid";
  const hasOwnE2b = Boolean(savedE2bKey) && (savedE2bKey!.startsWith("vault:") || isOwnE2bKey(savedE2bKey));

  return (
    <div className="fixed inset-0 z-50 dock-root flex justify-end bg-black/50 sm:p-3" onClick={onClose}>
      <div className={`max-h-[88vh] w-full overflow-y-auto rounded-xl2 border border-line bg-panel p-6 ${tab === "plans" ? "max-w-[min(98vw,1500px)]" : "max-w-lg"}`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <div className="flex rounded-full border border-line bg-panel2 p-1 text-xs">
            {([["keys", "API keys"], ["plans", "Plans"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1.5 transition-colors ${tab === k ? "bg-white font-medium text-bg" : "text-muted"}`}>{l}</button>
            ))}
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
        </div>

        <div className="mb-4 space-y-2">
          <button
            onClick={() => setPlansFull(true)}
            className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-panel2 p-3 text-left transition-colors hover:border-gold/60"
          >
            <span className="flex items-center gap-3">
              <Maximize2 size={18} className="text-gold" />
              <span>
                <span className="block text-sm font-medium text-ink">Plans, full screen</span>
                <span className="block text-xs text-muted">See all plans on a full page, two at a time.</span>
              </span>
            </span>
            <ChevronRight size={16} className="shrink-0 text-muted" />
          </button>
          <LanguageSwitcher variant="row" />
        </div>
        <PlansFullscreen open={plansFull} onClose={() => setPlansFull(false)} onNavigate={onClose} />

        <Link
          href="/marketplace"
          onClick={onClose}
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-line bg-panel2 p-3 transition-colors hover:border-gold/60"
        >
          <span className="flex items-center gap-3">
            <Store size={18} className="text-gold" />
            <span>
              <span className="block text-sm font-medium text-ink">Marketplace</span>
              <span className="block text-xs text-muted">Free skills, agents and automations. Add them in one tap, or share your own.</span>
            </span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>

        {tab === "plans" ? (
          <PlansPanel onNavigate={onClose} />
        ) : (
          <>
            <p className="mb-5 text-xs leading-relaxed text-muted">
              Add at least one AI provider to start chatting. Keys are encrypted on the server — your browser only keeps a masked reference, so a key can&apos;t be read back, only replaced.
            </p>
            <VaultHealth />
            {error && <p className="mb-3 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{error}</p>}

            <ChatGptSignIn />
            <ClaudeConnect />
            <LocalAgentsLink />

            <div className="space-y-3">
              {PROVIDERS.filter((p) => p.id !== "chatgpt" && p.id !== "anthropic").map((p) => (
                <div key={p.id} className="rounded-lg border border-line p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-sm text-ink">{p.id === "openai" ? "OpenAI API key (ChatGPT / GPT models)" : p.label}</span>
                    <div className="flex items-center gap-2">
                      {apiKeys[p.id] && <span className="text-[11px] text-avatar-teal">Connected · {mask(apiKeys[p.id])}</span>}
                      <a href={p.keysUrl} target="_blank" rel="noreferrer" className="text-faint hover:text-muted" title="Get a key"><ExternalLink size={13} /></a>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="password" placeholder={apiKeys[p.id] ? "Paste a new key to replace it" : p.placeholder}
                      value={drafts[p.id] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
                      className="flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink placeholder:text-faint focus:border-gold"
                    />
                    <button onClick={() => handleSaveProvider(p.id)} className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90">
                      {savedFlash === p.id ? "Saved" : "Save"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="my-5 h-px bg-line" />

            <FountSettings />

            <h3 className="mb-1.5 text-sm text-ink">Computer</h3>
            {managed ? (
              <p className="text-xs leading-relaxed text-muted">
                Included in your plan. Every chat and every agent tool gets its browser automatically &mdash; no key to add.
              </p>
            ) : (
              <div className="rounded-lg border border-line p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-sm text-ink">E2B API key (cloud computer)</span>
                  <div className="flex items-center gap-2">
                    {hasOwnE2b && <span className="text-[11px] text-avatar-teal">Connected · {mask(savedE2bKey)}</span>}
                    <a href="https://e2b.dev/dashboard?tab=keys" target="_blank" rel="noreferrer" className="text-faint hover:text-muted" title="Get a key"><ExternalLink size={13} /></a>
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password" placeholder={hasOwnE2b ? "Paste a new key to replace it" : "e2b_..."}
                    value={e2bDraft} onChange={(e) => setE2bDraft(e.target.value)}
                    className="flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink placeholder:text-faint focus:border-gold"
                  />
                  <button onClick={handleSaveE2b} className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90">
                    {savedFlash === "e2b" ? "Saved" : "Save"}
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-faint">
                  The Free plan runs the cloud computer on your own E2B account, so it needs your key. Paid plans (coming soon) include the cloud computer, no key needed.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
