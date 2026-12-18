// The 12 providers AgenticVenus supports. Model lists here are convenient
// starting points, not a live catalog — providers ship new models often,
// so the UI also lets a person type any model id directly (see
// ModelPicker.tsx). Update these arrays whenever you want new defaults.

export type ProviderId =
  | "anthropic"
  | "openai"
  | "chatgpt"
  | "claudeplan"
  | "chatgptplan"
  | "gemini"
  | "grok"
  | "openrouter"
  | "mistral"
  | "cohere"
  | "perplexity"
  | "groq"
  | "deepseek"
  | "apinex"
  | "opencode";

export type ProviderMeta = {
  id: ProviderId;
  label: string;
  placeholder: string;
  keysUrl: string;
  models: string[];
};

export const PROVIDERS: ProviderMeta[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    placeholder: "sk-ant-...",
    keysUrl: "https://console.anthropic.com/settings/keys",
    models: ["claude-sonnet-5", "claude-opus-5-5", "claude-haiku-4-5-20251001"],
  },
  {
    id: "openai",
    label: "OpenAI (ChatGPT)",
    placeholder: "sk-...",
    keysUrl: "https://platform.openai.com/api-keys",
    models: ["gpt-4o", "gpt-4o-mini", "o3-mini"],
  },
  {
    // No key to paste: the person signs in with ChatGPT (Settings) and requests are billed to their ChatGPT plan.
    // The model list is read live from the account (see model-catalog-server.ts); this is only the starting point.
    id: "chatgpt",
    label: "ChatGPT plan (Sign in with ChatGPT)",
    placeholder: "",
    keysUrl: "https://chatgpt.com",
    models: ["gpt-5", "gpt-5-mini"],
  },
  {
    // Coworkers run through the official Claude Code CLI on the person's own cloud computer,
    // signed in with their Claude Pro/Max plan (setup token in the vault). See docs/PLAN_ENGINE.md.
    id: "claudeplan",
    label: "Claude plan (Pro/Max)",
    placeholder: "",
    keysUrl: "https://claude.ai",
    models: ["claude-sonnet-5", "claude-opus-5-5", "claude-haiku-4-5-20251001"],
  },
  {
    // Coworkers run through the official Codex CLI on the person's own cloud computer,
    // signed in with ChatGPT Plus/Pro (device sign-in). Go cannot power this. See docs/PLAN_ENGINE.md.
    id: "chatgptplan",
    label: "ChatGPT plan coworkers (Plus/Pro)",
    placeholder: "",
    keysUrl: "https://chatgpt.com",
    models: ["gpt-5", "gpt-5-mini"],
  },
  {
    id: "gemini",
    label: "Google (Gemini)",
    placeholder: "AIza...",
    keysUrl: "https://aistudio.google.com/apikey",
    models: ["gemini-2.0-flash", "gemini-1.5-pro"],
  },
  {
    id: "grok",
    label: "xAI (Grok)",
    placeholder: "xai-...",
    keysUrl: "https://console.x.ai",
    models: ["grok-4", "grok-4-fast"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    placeholder: "sk-or-...",
    keysUrl: "https://openrouter.ai/keys",
    models: ["openai/gpt-4o", "anthropic/claude-3.5-sonnet"],
  },
  {
    id: "mistral",
    label: "Mistral",
    placeholder: "...",
    keysUrl: "https://console.mistral.ai/api-keys",
    models: ["mistral-large-latest", "mistral-small-latest"],
  },
  {
    id: "cohere",
    label: "Cohere",
    placeholder: "...",
    keysUrl: "https://dashboard.cohere.com/api-keys",
    models: ["command-r-plus", "command-r"],
  },
  {
    id: "perplexity",
    label: "Perplexity",
    placeholder: "pplx-...",
    keysUrl: "https://www.perplexity.ai/settings/api",
    models: ["sonar-pro", "sonar"],
  },
  {
    id: "groq",
    label: "Groq",
    placeholder: "gsk_...",
    keysUrl: "https://console.groq.com/keys",
    models: ["llama-3.3-70b-versatile", "mixtral-8x7b-32768"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    placeholder: "sk-...",
    keysUrl: "https://platform.deepseek.com/api_keys",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "apinex",
    label: "Apinex",
    placeholder: "sk-...",
    keysUrl: "https://apinex.bond",
    models: ["gpt-4o", "gpt-4o-mini"],
  },
  {
    // OpenCode Zen gateway. Only its chat/completions models are offered (see model-catalog-server.ts).
    id: "opencode",
    label: "OpenCode Zen",
    placeholder: "sk-...",
    keysUrl: "https://opencode.ai/auth",
    models: ["deepseek-v4-flash", "glm-5.3", "kimi-k3", "big-pickle"],
  },
];

export function providerMeta(id: ProviderId): ProviderMeta {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}