// Server-only. Connects the semantic engine (semantic-core.ts) to the memory: finds a key that can pay for embeddings,
// keeps the vectors of one chat in ONE small document, and ranks documents by keywords + meaning.
// EVERY failure falls back to the old keyword ranking, so a missing key, a timeout or a provider error never breaks a reply.
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import { hybrid } from "@/lib/bm25";
import {
  cacheKey, embedTexts, mergeCache, missing, rankSemantic, touch, unpackVec,
  type EmbedProvider, type VecCache,
} from "@/lib/semantic-core";

const cacheDoc = (uid: string, chatId: string) =>
  getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId).collection("brain").doc("vectors");

/** Only these two providers sell embeddings. The owner's OpenAI key is preferred, then Gemini. No key = no semantic search (free users keep keywords). */
export async function embedKeyOf(uid: string): Promise<{ provider: EmbedProvider; key: string } | null> {
  if (process.env.VENUS_SEMANTIC === "0") return null;
  try {
    const keys = ((await getAdminDb().collection("users").doc(uid).get()).data() as { apiKeys?: Record<string, string> } | undefined)?.apiKeys ?? {};
    for (const p of ["openai", "gemini"] as const) {
      if (keys[p]) {
        const key = await resolveValue(uid, keys[p]);
        if (key) return { provider: p, key };
      }
    }
  } catch { /* no key */ }
  return null;
}

const BATCH = 32;
const MAX_NEW_PER_CALL = 64; // bounds cost and delay: the cache fills up over a few calls, newest texts first

export type SemanticOpts<T> = {
  alpha?: number; limit?: number;
  /** The whole semantic path (key lookup, cache, embeddings) may take this long; after that the keyword ranking is returned. Default 5 seconds. */
  deadlineMs?: number;
  /** Which documents get embedded first when many are new (higher = first). Default: later documents first. */
  priority?: (d: T, index: number) => number;
};

/**
 * Drop-in async version of hybrid(): same inputs, same output shape, but it also understands meaning.
 * Returns the plain keyword ranking when semantic search is off, unavailable or fails.
 */
export async function semanticRank<T>(
  uid: string, chatId: string, docs: T[], getText: (d: T) => string, query: string, o: SemanticOpts<T> = {}
): Promise<Array<{ doc: T; score: number }>> {
  const limit = o.limit ?? 50;
  const plain = () => hybrid(docs, getText, query, { limit });
  if (docs.length < 6 || String(query ?? "").trim().length < 3) return plain();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Array<{ doc: T; score: number }>>((res) => { timer = setTimeout(() => res(plain()), o.deadlineMs ?? 5000); });
  try { return await Promise.race([semanticPath(uid, chatId, docs, getText, query, o, limit, plain), deadline]); }
  finally { if (timer) clearTimeout(timer); }
}

async function semanticPath<T>(
  uid: string, chatId: string, docs: T[], getText: (d: T) => string, query: string, o: SemanticOpts<T>, limit: number,
  plain: () => Array<{ doc: T; score: number }>
): Promise<Array<{ doc: T; score: number }>> {
  try {
    const ek = await embedKeyOf(uid);
    if (!ek) return plain();
    const ref = cacheDoc(uid, chatId);
    const raw = ((await ref.get()).data() as { items?: VecCache; provider?: string } | undefined);
    let cache: VecCache = raw?.provider && raw.provider !== ek.provider ? {} : raw?.items ?? {};

    const f: typeof fetch = (u, i) => fetch(u, i as RequestInit);
    const texts = docs.map(getText);
    const order = docs.map((_, i) => i).sort((a, b) => (o.priority ? o.priority(docs[b], b) - o.priority(docs[a], a) : b - a));
    const need = missing(cache, ek.provider, order.map((i) => texts[i])).slice(0, MAX_NEW_PER_CALL);

    const [qv] = (await embedTexts(f as never, ek.provider, ek.key, [query], "query", 4000)) ?? [];
    if (!qv) return plain();

    let dirty = false;
    const now = Date.now();
    for (let i = 0; i < need.length; i += BATCH) {
      const part = need.slice(i, i + BATCH);
      const vecs = await embedTexts(f as never, ek.provider, ek.key, part, "doc", 4000);
      if (!vecs) break; // keep what we have; the next call tries again
      cache = mergeCache(cache, ek.provider, part, vecs, now);
      dirty = true;
    }
    const used = texts.map((t) => cacheKey(ek.provider, t));
    cache = touch(cache, used, now);
    if (dirty || Math.random() < 0.15) {
      ref.set({ provider: ek.provider, items: cache, updatedAt: now }).catch(() => {});
    }
    const decoded = new Map<string, number[] | null>();
    const vecOf = (d: T): number[] | null => {
      const k = cacheKey(ek.provider, getText(d));
      if (!decoded.has(k)) decoded.set(k, cache[k] ? unpackVec(cache[k].v) : null);
      return decoded.get(k) ?? null;
    };
    return rankSemantic(docs, getText, query, qv, vecOf, { alpha: o.alpha, limit });
  } catch {
    return plain();
  }
}