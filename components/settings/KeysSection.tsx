"use client";
// Settings → API keys: the AI providers (and the cloud computer key). Same behaviour as before, new look.
import { useState } from "react";
import { Bot, ChevronRight, ExternalLink, KeyRound, Monitor, Sparkles } from "lucide-react";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { useKeys } from "@/lib/keys-context";
import { useAccess } from "@/lib/billing-client";
import { isOwnE2bKey } from "@/lib/e2b-key";
import VaultHealth from "@/components/dashboard/VaultHealth";
import Link from "next/link";
import ChatGptSignIn from "@/components/dashboard/ChatGptSignIn";
import ClaudeConnect from "@/components/dashboard/ClaudeConnect";
import PlanConnect from "@/components/dashboard/PlanConnect";
import LocalAgentsLink from "@/components/dashboard/LocalAgentsLink";
import { Card } from "@/components/settings/ui";
import { friendlyErrorText } from "@/lib/friendly-error";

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
    catch (e) { setError(friendlyErrorText(e, "Could not save the key.")); }
  }
  async function handleSaveE2b() {
    const value = e2bDraft.trim();
    if (!value) return;
    setError(null);
    try { await saveE2bKey(value); setE2bDraft(""); flash("e2b"); }
    catch (e) { setError(friendlyErrorText(e, "Could not save the key.")); }
  }

  const managed = access?.access === "paid";
  const hasOwnE2b = Boolean(savedE2bKey) && (savedE2bKey!.startsWith("vault:") || isOwnE2bKey(savedE2bKey));
  const others = PROVIDERS.filter((p) => p.id !== "chatgpt" && p.id !== "anthropic" && p.id !== "openai");
  const openai = PROVIDERS.find((p) => p.id === "openai");
  const [pane, setPane] = useState<"claude" | "chatgpt" | "api" | "computer">("claude");

  const keyCard = (p: (typeof PROVIDERS)[number]) => (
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
  );

  const items: Array<{ id: typeof pane; name: string; sub: string; on: boolean; icon: React.ReactNode }> = [
    { id: "claude", name: "Claude", sub: "Connect your Claude plan, or an API key", on: Boolean(apiKeys.anthropic || apiKeys.claudeplan), icon: <Sparkles size={18} /> },
    { id: "chatgpt", name: "ChatGPT / Codex", sub: "Connect your ChatGPT plan, sign in, or a key", on: Boolean(apiKeys.chatgpt || apiKeys.openai || apiKeys.chatgptplan), icon: <Bot size={18} /> },
    { id: "api", name: "API providers", sub: `${others.filter((p) => apiKeys[p.id]).length} of ${others.length} connected`, on: others.some((p) => apiKeys[p.id]), icon: <KeyRound size={18} /> },
    { id: "computer", name: "Cloud computer", sub: managed ? "Included in your plan" : "E2B key", on: managed || hasOwnE2b, icon: <Monitor size={18} /> },
  ];
  const connected = PROVIDERS.filter((p) => apiKeys[p.id]).length;

  return (
    <div>
      <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">
        Connect the AI plan you already pay for, or add an API key — change it here any time. Keys are encrypted on the server — your browser only keeps a masked reference, so a key can&apos;t be read back, only replaced.{" "}
        <Link href="/connectors" className="font-medium text-gold hover:underline">Connect tools like Gmail and Calendar →</Link>
      </p>
      {connected === 0 && <p className="mb-4 rounded-2xl border border-gold/40 bg-goldSoft px-4 py-3 text-sm text-ink">No provider connected yet. Sign in or paste one key to start.</p>}
      <VaultHealth />
      {error && <p className="mb-3 rounded-2xl border border-red-900/50 bg-red-950/40 px-4 py-2.5 text-sm text-red-300">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] lg:flex-col lg:overflow-visible lg:pb-0" role="tablist" aria-label="Providers">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              role="tab"
              aria-selected={pane === it.id}
              onClick={() => setPane(it.id)}
              className={`press flex shrink-0 items-center gap-3 rounded-3xl border p-3.5 text-left transition-colors lg:shrink ${pane === it.id ? "border-gold/60 bg-panel2 shadow-panel" : "border-line bg-panel hover:border-gold/40"}`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-bg text-gold">{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-ink">{it.name}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted"><span className={`h-1.5 w-1.5 rounded-full ${it.on ? "bg-avatar-teal shadow-[0_0_8px_rgba(63,201,174,0.7)]" : "bg-faint"}`} />{it.on ? "Connected" : "Not connected"} · {it.sub}</span>
              </span>
              <ChevronRight size={15} className="hidden shrink-0 text-muted lg:block" />
            </button>
          ))}
        </div>

        <div role="tabpanel" className="min-w-0">
          {pane === "claude" && (
            <div className="space-y-3">
              <Card className="!p-4">
                <h3 className="mb-1 text-[15px] font-medium text-ink">Connect AI plan</h3>
                <p className="mb-3 text-xs leading-relaxed text-muted">Your coworkers run on your Claude Pro/Max plan — no API key bill.</p>
                <PlanConnect engine="claude-plan" />
              </Card>
              <div>
                <h3 className="mb-2 text-[15px] font-medium text-ink">Claude API key (for chat)</h3>
                <ClaudeConnect />
              </div>
              <LocalAgentsLink />
            </div>
          )}
          {pane === "chatgpt" && (
            <div className="space-y-3">
              <Card className="!p-4">
                <h3 className="mb-1 text-[15px] font-medium text-ink">Connect AI plan</h3>
                <p className="mb-3 text-xs leading-relaxed text-muted">Your coworkers run on your ChatGPT Plus/Pro plan — no API key bill.</p>
                <PlanConnect engine="chatgpt-plan" />
              </Card>
              <ChatGptSignIn />
              {openai && keyCard(openai)}
            </div>
          )}
          {pane === "api" && <div className="space-y-3">{others.map(keyCard)}</div>}
          {pane === "computer" && (
            managed ? (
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
                <p className="mt-2.5 text-xs leading-relaxed text-faint">Optional: your own E2B key runs the cloud computer on your own E2B account. Every AgenticVenus plan or trial includes the cloud computer, no key needed.</p>
              </Card>
            )
          )}
        </div>
      </div>
    </div>
  );
}
