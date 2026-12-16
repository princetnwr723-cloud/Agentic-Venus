// Server-only. Picks the model Venus Dive uses for one user: their own saved key, the fast model of that provider.
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import type { Fallback } from "@/lib/ai-providers-server";
import type { ProviderId } from "@/lib/providers";

// Fast, cheap models: Dive makes one call per screen, so speed beats depth. Order = what is tried first.
const DIVE_MODEL: Array<[ProviderId, string]> = [
  ["gemini", "gemini-2.0-flash"], ["anthropic", "claude-haiku-4-5-20251001"], ["openai", "gpt-4o-mini"],
  ["grok", "grok-4-fast"], ["groq", "llama-3.3-70b-versatile"], ["deepseek", "deepseek-chat"],
  ["mistral", "mistral-small-latest"], ["opencode", "deepseek-v4-flash"],
] as Array<[ProviderId, string]>;

export async function loadDiveModel(uid: string): Promise<{ provider: ProviderId; apiKey: string; model: string; fallbacks: Fallback[] }> {
  const snap = await getAdminDb().collection("users").doc(uid).get();
  const keys = (snap.data() as { apiKeys?: Partial<Record<ProviderId, string>> } | undefined)?.apiKeys ?? {};
  const have = DIVE_MODEL.filter(([p]) => !!keys[p]);
  if (!have.length) throw Object.assign(new Error("Venus Dive needs an AI key. Add one in the app first (Gemini is fastest)."), { status: 400 });
  const resolved = await Promise.all(have.slice(0, 3).map(async ([p, m]) => ({ provider: p, apiKey: await resolveValue(uid, keys[p] as string), model: m })));
  const [first, ...rest] = resolved;
  return { ...first, fallbacks: rest };
}
