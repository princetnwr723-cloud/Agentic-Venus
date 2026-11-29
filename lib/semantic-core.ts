// Semantic memory: the pure part. No network, no database (tested with node --test).
//
// Keyword search (lib/bm25.ts) finds "monthly spend limit 30000" only when the words overlap. Embeddings find it for
// "mera budget kam hai" too. This file holds everything that needs no I/O:
//   - small vectors: 256 numbers per text, stored as int8 base64 (~344 characters) so hundreds fit in one Firestore document
//   - the provider requests (OpenAI text-embedding-3-small and Gemini gemini-embedding-001, both asked for 256 dimensions)
//   - a cache with a size cap, and the ranking that MIXES keyword score and meaning score
// Keyword-only documents never disappear: a document without a vector keeps its keyword score, so nothing gets worse.
import { cosine, parseVectors, textKey } from "./embed.ts";
import { hybrid } from "./bm25.ts";

export type EmbedProvider = "openai" | "gemini";
export const DIMS = 256;
export const MODELS: Record<EmbedProvider, string> = { openai: "text-embedding-3-small", gemini: "gemini-embedding-001" };
export const CACHE_MAX = 900;

// ---------------------------------------------------------------- compact vectors
/** Unit length, then int8 (-127..127), then base64. Cosine similarity survives this with an error far below 1%. */
export function packVec(v: number[]): string {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round((v[i] / n) * 127)));
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength).toString("base64");
}

export function unpackVec(s: string): number[] | null {
  try {
    const b = Buffer.from(String(s ?? ""), "base64");
    if (b.length < 8 || b.length > 4096) return null;
    const i8 = new Int8Array(b.buffer, b.byteOffset, b.byteLength);
    const out: number[] = new Array(i8.length);
    for (let i = 0; i < i8.length; i++) out[i] = i8[i] / 127;
    return out;
  } catch { return null; }
}

// ---------------------------------------------------------------- the provider calls
export type EmbedKind = "query" | "doc";
type Req = { url: string; init: { method: string; headers: Record<string, string>; body: string } };

export function requestFor(provider: EmbedProvider, key: string, texts: string[], kind: EmbedKind = "doc"): Req {
  const clip = texts.map((t) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 4000) || " ");
  if (provider === "openai") {
    return {
      url: "https://api.openai.com/v1/embeddings",
      init: { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ model: MODELS.openai, input: clip, dimensions: DIMS }) },
    };
  }
  const task = kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT";
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.gemini}:batchEmbedContents`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ requests: clip.map((t) => ({ model: `models/${MODELS.gemini}`, content: { parts: [{ text: t }] }, taskType: task, outputDimensionality: DIMS })) }),
    },
  };
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Up to 64 texts per call. null on ANY problem (the caller then uses keyword ranking only). Never throws. */
export async function embedTexts(fetchImpl: FetchLike, provider: EmbedProvider, key: string, texts: string[], kind: EmbedKind = "doc", timeoutMs = 9000): Promise<number[][] | null> {
  try {
    if (!key || !texts.length || texts.length > 64) return null;
    const r = requestFor(provider, key, texts, kind);
    const res = await fetchImpl(r.url, { ...r.init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return parseVectors(provider, await res.json(), texts.length);
  } catch { return null; }
}

// ---------------------------------------------------------------- the cache (one small document per chat)
export type VecCache = Record<string, { v: string; at: number }>;
/** The cache key belongs to the provider too: vectors of two providers must never be compared with each other. */
export const cacheKey = (provider: EmbedProvider, text: string): string => `${provider[0]}${DIMS}_${textKey(String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 4000))}`;

export function missing(cache: VecCache, provider: EmbedProvider, texts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of texts) {
    const k = cacheKey(provider, t);
    if (!cache[k] && !seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

/** Adds vectors and keeps only the newest `max` entries. */
export function mergeCache(cache: VecCache, provider: EmbedProvider, texts: string[], vecs: number[][], now: number, max = CACHE_MAX): VecCache {
  const next: VecCache = { ...cache };
  texts.forEach((t, i) => { if (vecs[i]) next[cacheKey(provider, t)] = { v: packVec(vecs[i]), at: now }; });
  const keys = Object.keys(next);
  if (keys.length <= max) return next;
  keys.sort((a, b) => next[b].at - next[a].at);
  const keep: VecCache = {};
  for (const k of keys.slice(0, max)) keep[k] = next[k];
  return keep;
}

/** Cache hit = the entry's time moves forward (used vectors stay, unused old ones fall out first). */
export function touch(cache: VecCache, keys: string[], now: number): VecCache {
  const next: VecCache = { ...cache };
  for (const k of keys) if (next[k]) next[k] = { v: next[k].v, at: now };
  return next;
}

// ---------------------------------------------------------------- ranking
/** Cosine is about 0.1..0.3 for unrelated texts and 0.5+ for related ones; this maps that to 0..1 and cuts the noise floor. */
export const semScore = (cos: number, floor = 0.22): number => Math.max(0, Math.min(1, (cos - floor) / (1 - floor)));

/**
 * Keyword score (hybrid, 0..1) mixed with the meaning score. A document with NO shared word can still win when its
 * meaning score is high, which is the whole point. With no query vector the result is exactly the old keyword ranking.
 */
export function rankSemantic<T>(
  docs: T[], getText: (d: T) => string, query: string, qVec: number[] | null, vecOf: (d: T) => number[] | null,
  o: { alpha?: number; limit?: number; minScore?: number } = {}
): Array<{ doc: T; score: number }> {
  const limit = o.limit ?? 50;
  if (!qVec || !qVec.length) return hybrid(docs, getText, query, { limit });
  const alpha = Math.min(1, Math.max(0, o.alpha ?? 0.55));
  const lex = new Map<T, number>();
  for (const h of hybrid(docs, getText, query, { limit: Math.max(limit, 200), minScore: 0 })) lex.set(h.doc, h.score);
  const min = o.minScore ?? 0.08;
  const out: Array<{ doc: T; score: number }> = [];
  for (const d of docs) {
    const l = lex.get(d) ?? 0;
    const v = vecOf(d);
    const score = v && v.length ? (1 - alpha) * l + alpha * semScore(cosine(qVec, v)) : l * (1 - alpha * 0.5);
    if (score >= min) out.push({ doc: d, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}