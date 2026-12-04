// Backup models for ANY provider. When the model the owner picked in the chat stops answering (wrong id for this key,
// retired, a bad minute at the provider), the work goes on with another model of the SAME provider and key, so the
// owner never has to stop and pick one. The list is read live from the provider (what this key can really use);
// the curated list of lib/providers.ts is the safety net when the provider has no listing.
import { fetchModels, NO_LISTING } from "../model-catalog-server.ts";
import { PROVIDERS, type ProviderId } from "../providers.ts";

// not chat models: never a backup for a chat
const NOT_CHAT = /(embed|tts|speech|audio|realtime|transcri|whisper|moderation|guard|rerank|imagen|image|dall-?e|veo|video|sora|vision-only|aqa|learnlm|robotics|computer-use|live|native|diffusion|ocr|search-preview|davinci|babbage|codex)/i;
// cheap and fast models are the most reliable backup
const LIGHT = /(^|[-_/:.])(flash|mini|haiku|small|lite|fast|instant|turbo|nano|chat)($|[-_/:.])/i;
// unstable names rank lower
const UNSTABLE = /(preview|exp|beta|alpha|deprecated|legacy)/i;

const norm = (id: string) => id.replace(/^models\//, "").trim();
const family = (id: string) => norm(id).toLowerCase().split(/[-_/:.]/).slice(0, 2).join("-");

/** Best backups first. Pure: no network. `listed` = what the key can use, `curated` = the fixed list of providers.ts. */
export function rankModels(current: string, listed: string[], curated: string[], max = 3): string[] {
  const cur = norm(current).toLowerCase();
  const fam = family(cur);
  const score = (id: string) => {
    const m = id.toLowerCase();
    let s = 0;
    if (family(m) === fam) s += 4;
    if (LIGHT.test(m)) s += 3;
    if (UNSTABLE.test(m)) s -= 3;
    if (/latest$/.test(m)) s += 1;
    return s;
  };
  const seen = new Set<string>([cur]);
  const pick = (ids: string[], sort: boolean) => {
    const ok = ids.map(norm).filter((id) => id && !seen.has(id.toLowerCase()) && !NOT_CHAT.test(id));
    return (sort ? [...ok].sort((a, b) => score(b) - score(a)) : ok);
  };
  const out: string[] = [];
  for (const id of [...pick(listed, true).slice(0, max), ...pick(curated, false)]) {
    if (!seen.has(id.toLowerCase())) { seen.add(id.toLowerCase()); out.push(id); }
    if (out.length >= max) break;
  }
  return out;
}

/** Backup models for this provider and key. Never throws: no list means the curated models only. */
export async function fallbackModels(provider: ProviderId, apiKey: string, model: string, max = 3): Promise<string[]> {
  const curated = PROVIDERS.find((p) => p.id === provider)?.models ?? [];
  let listed: string[] = [];
  try {
    const r = await Promise.race([
      fetchModels(provider, apiKey),
      new Promise<typeof NO_LISTING>((res) => setTimeout(() => res(NO_LISTING), 8000)),
    ]);
    if (r !== NO_LISTING) listed = r.map((m) => m.id);
  } catch { /* the listing itself failed: curated models are still tried */ }
  return rankModels(model, listed, curated, max);
}
