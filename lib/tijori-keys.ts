// Key names only — values are typed by Prince / the user into the tijori page,
// encrypted in the browser, and stored in Firebase as ciphertext only.
export type TijoriKey = { name: string; label: string; hint: string; required?: boolean };

export const OWNER_KEYS: TijoriKey[] = [
  { name: "FIREBASE_PROJECT_ID", label: "Firebase project ID", hint: "Firebase console → Project settings", required: true },
  { name: "FIREBASE_CLIENT_EMAIL", label: "Firebase client email", hint: "Service account JSON → client_email", required: true },
  { name: "FIREBASE_PRIVATE_KEY", label: "Firebase private key", hint: "Service account JSON → private_key (paste whole value)", required: true },
  { name: "FIREBASE_API_KEY", label: "Firebase API key", hint: "Firebase console → Project settings → Web API key", required: true },
  { name: "E2B_API_KEY", label: "E2B API key", hint: "e2b.dev dashboard → API keys (starts with e2b_)", required: true },
  { name: "WHOP_API_KEY", label: "Whop API key", hint: "Whop dashboard → Developer → API keys", required: true },
  { name: "WHOP_WEBHOOK_SECRET", label: "Whop webhook secret", hint: "Whop dashboard → Webhooks", required: true },
  { name: "WHOP_PLAN_PRO", label: "Whop Pro plan ID", hint: "Whop product Pro → checkout link plan id", required: true },
  { name: "WHOP_PLAN_PLUS", label: "Whop Plus plan ID", hint: "Whop product Plus → checkout link plan id", required: true },
  { name: "WHOP_PLAN_MAX", label: "Whop Max plan ID", hint: "Whop product Max → checkout link plan id", required: true },
  { name: "RESEND_API_KEY", label: "Resend API key", hint: "resend.com → API keys (Full access)", required: true },
  { name: "RESEND_WEBHOOK_SECRET", label: "Resend webhook secret", hint: "Resend → Webhooks → signing secret" },
  { name: "RESEND_DOMAIN", label: "Resend domain", hint: "agents.agenticvnus.xyz" },
  { name: "COMPOSIO_API_KEY", label: "Composio API key", hint: "Composio dashboard → API keys" },
  { name: "SEARCH_API_KEY", label: "Search API key", hint: "Search provider dashboard" },
  { name: "ROUTINE_RUNNER_SECRET", label: "Routine runner secret", hint: "Any long random sentence you invent" },
  { name: "CRON_SECRET", label: "Cron secret", hint: "Any long random sentence you invent" },
  { name: "OWNER_EMAILS", label: "Owner emails", hint: "Your login email, comma separated" },
];

export const USER_KEYS: TijoriKey[] = [
  { name: "OPENAI_API_KEY", label: "OpenAI API key", hint: "platform.openai.com → API keys" },
  { name: "ANTHROPIC_API_KEY", label: "Claude API key", hint: "console.anthropic.com → API keys" },
  { name: "GOOGLE_API_KEY", label: "Gemini API key", hint: "aistudio.google.com → API keys" },
  { name: "OPENROUTER_API_KEY", label: "OpenRouter API key", hint: "openrouter.ai → Keys" },
  { name: "E2B_API_KEY", label: "Your E2B API key", hint: "Optional — your own cloud computer" },
];
