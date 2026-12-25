"use client";

import { useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { useKeys } from "@/lib/keys-context";
import ChatGptSignIn from "@/components/dashboard/ChatGptSignIn";
import PlanConnect from "@/components/dashboard/PlanConnect";
import { providerKeyError } from "@/lib/onboarding-core";
import { friendlyErrorText } from "@/lib/friendly-error";

export default function FirstKeyGate() {
  const { saveProviderKey } = useKeys();
  const [provider, setProvider] = useState<ProviderId>(PROVIDERS[0].id);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [plan, setPlan] = useState<"claude-plan" | "chatgpt-plan" | null>(null);
  const savingRef = useRef(false);
  const meta = PROVIDERS.find((p) => p.id === provider)!;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (savingRef.current) return;
    const bad = providerKeyError(provider, key);
    if (bad) { setErr(bad); return; }
    savingRef.current = true;
    setSaving(true); setErr("");
    try {
      await saveProviderKey(provider, key.trim());
      setKey("");
      // No further action needed — the dashboard re-renders once apiKeys
      // has one entry, and this gate unmounts on its own.
    } catch (x) {
      // A rejected key must not leave the gate stuck on "Connecting…" for ever.
      setErr(friendlyErrorText(x, "Could not save that key."));
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-8">
      <div className="my-auto w-full max-w-sm rounded-xl2 border border-line bg-panel p-6">
        <h2 className="text-sm font-medium text-ink">
          One last step: connect your AI
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Your plan covers your cloud computer. The model is always yours:
          use the Claude or ChatGPT plan you already pay for, sign in, or
          paste your own API key. You can change this anytime from Settings.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          {([["claude-plan", "Claude plan"], ["chatgpt-plan", "ChatGPT plan"]] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={plan === id}
              onClick={() => setPlan((p) => (p === id ? null : id))}
              className={`rounded-lg border px-3 py-2.5 text-sm font-medium ${plan === id ? "border-gold bg-panel2 text-ink" : "border-line text-muted hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
        {plan && <div className="mt-3"><PlanConnect engine={plan} /></div>}

        <div className="my-4 flex items-center gap-3 text-[11px] text-faint">
          <span className="h-px flex-1 bg-line" /> or use an API key <span className="h-px flex-1 bg-line" />
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-3">
          <select
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as ProviderId);
              setKey("");
              setErr("");
            }}
            className="w-full rounded-lg border border-line bg-bg px-3.5 py-2.5 text-sm text-ink focus:border-gold"
          >
            {PROVIDERS.filter((p) => p.id !== "chatgpt").map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={meta.placeholder}
            autoComplete="off" spellCheck={false} maxLength={512}
            className="w-full rounded-lg border border-line bg-bg px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-gold"
          />
          {err && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{err}</p>}

          <a
            href={meta.keysUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-xs text-faint hover:text-muted"
          >
            Get a {meta.label} key <ExternalLink size={12} />
          </a>

          <button
            type="submit"
            disabled={!key.trim() || saving}
            className="w-full rounded-lg bg-white py-2.5 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Connecting…" : "Connect & start chatting"}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-[11px] text-faint">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>
        <ChatGptSignIn />
      </div>
    </div>
  );
}