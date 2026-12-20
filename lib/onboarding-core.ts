// Pure first-run logic (tested in scripts/tests/onboarding.test.mjs).
export type OnboardStep = "ai" | "tools" | "computer" | "done";
export const ONBOARD_STEPS: { id: OnboardStep; label: string }[] = [
  { id: "ai", label: "1 · Your AI" }, { id: "tools", label: "2 · Your tools" },
  { id: "computer", label: "3 · My computer" }, { id: "done", label: "Done" },
];
export function hasAiConnected(apiKeys: Record<string, string | undefined> | null | undefined): boolean {
  return Boolean(apiKeys && Object.values(apiKeys).some((v) => typeof v === "string" && v.trim().length > 0));
}
/**
 * Show only to a signed-in user with no AI yet who never dismissed/finished. Existing users
 * are never trapped. Two exceptions keep a started setup alive: a step saved before a
 * refresh / a trip to /connectors resumes even though the AI key now exists (otherwise
 * steps 2-3 silently vanish), and a failed keys load never pops onboarding over an
 * existing account just because its keys could not be read.
 */
export function shouldShowOnboarding(o: {
  signedIn: boolean; keysLoading: boolean; keysError?: boolean;
  apiKeys?: Record<string, string | undefined> | null; dismissed: boolean; resumedStep?: OnboardStep | null;
}): boolean {
  if (!o.signedIn || o.keysLoading || o.dismissed) return false;
  if (o.resumedStep && o.resumedStep !== "ai") return true;
  if (o.keysError) return false;
  return !hasAiConnected(o.apiKeys);
}
export function nextStep(step: OnboardStep): OnboardStep {
  return step === "ai" ? "tools" : step === "tools" ? "computer" : "done";
}
export function prevStep(step: OnboardStep): OnboardStep {
  return step === "done" ? "computer" : step === "computer" ? "tools" : "ai";
}
/** A step saved before a refresh; anything unknown starts again at the AI step. */
export function parseOnboardStep(v: unknown): OnboardStep | null {
  return v === "ai" || v === "tools" || v === "computer" || v === "done" ? v : null;
}
/** E2B keys look like e2b_<hex>. Accept that shape only, so a wrong paste fails kindly here, not later. */
export function looksLikeE2bKey(v: string): boolean { return /^e2b_[A-Za-z0-9_-]{16,100}$/.test(v.trim()); }
export const E2B_SIGNUP_URL = "https://e2b.dev";

/**
 * Why this pasted provider key cannot be right, in plain English; "" when it looks right.
 * Any non-empty text used to be saved and onboarding moved on, so a typo'd / wrong-provider
 * paste looked "connected" and every chat then failed with a provider error.
 * Prefixes are the providers' own published key shapes; unknown providers only get the
 * generic checks (no spaces, a sane length, not a placeholder).
 */
const KEY_PREFIX: Record<string, { prefix: string; label: string }> = {
  anthropic: { prefix: "sk-ant-", label: "Anthropic" },
  openai: { prefix: "sk-", label: "OpenAI" },
  grok: { prefix: "xai-", label: "xAI" },
  openrouter: { prefix: "sk-or-", label: "OpenRouter" },
  perplexity: { prefix: "pplx-", label: "Perplexity" },
  groq: { prefix: "gsk_", label: "Groq" },
  deepseek: { prefix: "sk-", label: "DeepSeek" },
  apinex: { prefix: "sk-", label: "Apinex" },
  opencode: { prefix: "sk-", label: "OpenCode" },
};
export function providerKeyError(provider: string, value: string): string {
  const v = String(value ?? "").trim();
  if (!v) return "Paste your API key first.";
  if (v.length > 512) return "That is too long for an API key. Paste only the key itself.";
  if (/\s/.test(v)) return "That has spaces in it. Paste only the key itself, nothing around it.";
  if (/^\.+$/.test(v) || v.includes("...") || v.includes("…")) return "That looks like the placeholder, not a real key. Paste your real key.";
  if (provider === "gemini") {
    return /^(AIza[A-Za-z0-9_-]{20,}|AQ\.[A-Za-z0-9_-]{20,})$/.test(v)
      ? "" : "That does not look like a Gemini key. It starts with AIza — copy it from Google AI Studio.";
  }
  // Another provider's unmistakable prefix is a wrong paste, not this provider's key.
  for (const [other, meta] of Object.entries(KEY_PREFIX)) {
    if (other !== provider && meta.prefix.length > 3 && v.startsWith(meta.prefix)) {
      return `That is a ${meta.label} key, not the one picked above. Pick ${meta.label} or paste the right key.`;
    }
  }
  const known = KEY_PREFIX[provider];
  if (known && !v.startsWith(known.prefix)) {
    const article = /^[AEIOU]/.test(known.label) ? "an" : "a";
    return `That does not look like ${article} ${known.label} key. It starts with ${known.prefix} — check you copied the right key.`;
  }
  if (v.length < 16) return "That key is too short. Copy the whole key and paste it again.";
  return "";
}

export const ONBOARD_TOOLS = [
  { id: "gmail", label: "Gmail", why: "I find the emails that need you and draft replies." },
  { id: "calendar", label: "Google Calendar", why: "I brief you before meetings and guard your time." },
  { id: "github", label: "GitHub", why: "I watch your review queue and failing checks." },
  { id: "slack", label: "Slack", why: "I summarise what you missed and draft answers." },
  { id: "notion", label: "Notion", why: "I turn notes into next steps." },
  { id: "sheets", label: "Google Sheets", why: "I flag numbers that moved." },
] as const;
