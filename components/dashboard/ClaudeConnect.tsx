"use client";

import { useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { useKeys } from "@/lib/keys-context";
import { friendlyErrorText } from "@/lib/friendly-error";

const KEYS_URL = "https://console.anthropic.com/settings/keys";

function mask(ref?: string | null) {
  if (!ref) return null;
  const hint = ref.startsWith("vault:") ? ref.split("#")[1] : ref.slice(-4);
  return hint ? `••••${hint}` : "••••";
}

/**
 * Claude, next to "Sign in with ChatGPT". There is deliberately NO "sign in with your Claude.ai plan" button:
 * Anthropic's terms do not allow Claude Free/Pro/Max logins (OAuth tokens) inside other apps, and using them there can get the
 * person's account blocked. Claude runs on an Anthropic API key instead (pay as you go, billed by Anthropic).
 */
export default function ClaudeConnect() {
  const { apiKeys, saveProviderKey } = useKeys();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = apiKeys.anthropic;

  async function save() {
    const v = key.trim();
    if (!v || busy) return;
    if (!v.startsWith("sk-ant-")) { setError("That does not look like a Claude API key. It starts with sk-ant-"); return; }
    setBusy(true); setError(null);
    try {
      await saveProviderKey("anthropic", v);
      setKey(""); setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch (e) { setError(friendlyErrorText(e, "Could not save the key.")); }
    setBusy(false);
  }

  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm text-ink">Claude</span>
        {connected && <span className="text-[11px] text-avatar-teal">Connected · {mask(connected)}</span>}
      </div>
      <p className="mb-2 text-xs leading-relaxed text-muted">
        Anthropic does not allow Claude.ai plans (Free, Pro, Max) to be used inside other apps, so chat here runs on a Claude API key:
        pay-as-you-go, billed by Anthropic, separate from your plan. To use your plan, use Claude Code on a PC (PC app, see below).
      </p>

      {error && <p className="mb-2 rounded-md border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{error}</p>}

      <div className="flex gap-2">
        <input
          type="password" autoComplete="off" spellCheck={false}
          placeholder={connected ? "Paste a new key to replace it" : "sk-ant-..."}
          value={key} onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          className="flex-1 rounded-md border border-line bg-bg px-3 py-1.5 text-xs text-ink placeholder:text-faint focus:border-gold"
        />
        <button onClick={save} disabled={busy || !key.trim()} className="flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50">
          {busy && <Loader2 size={13} className="animate-spin" />}{done ? "Saved" : "Save"}
        </button>
      </div>
      <a href={KEYS_URL} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
        Get a Claude API key <ExternalLink size={12} />
      </a>
    </div>
  );
}
