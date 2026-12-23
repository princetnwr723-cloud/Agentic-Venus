// Instant chat list on reopen + a load that can never hang.
// The cache is only a first paint: the live fetch always replaces it, and a
// failed fetch keeps the cached chats on screen with a calm note + retry.
import type { Chat } from "./chats";

export const chatsCacheKey = (uid: string) => `av:chats-cache:${uid}`;

/** Keep the cache small: newest chats, recent messages only, no giant payloads. */
export function serializeChatsCache(chats: Chat[]): string {
  const slim = chats.slice(0, 60).map((c) => ({
    ...c,
    messages: (c.messages ?? []).slice(-30).map((m) => ({ ...m, content: String(m.content ?? "").slice(0, 4000) })),
  }));
  return JSON.stringify({ v: 1, at: Date.now(), chats: slim });
}

export function parseChatsCache(raw: string | null | undefined): Chat[] {
  try {
    const j = JSON.parse(String(raw ?? ""));
    if (!j || !Array.isArray(j.chats)) return [];
    return j.chats.filter((c: unknown) => c && typeof c === "object" && typeof (c as Chat).id === "string") as Chat[];
  } catch {
    return [];
  }
}

export function readChatsCache(uid: string): Chat[] {
  try { return parseChatsCache(window.localStorage.getItem(chatsCacheKey(uid))); } catch { return []; }
}

export function writeChatsCache(uid: string, chats: Chat[]): void {
  try { window.localStorage.setItem(chatsCacheKey(uid), serializeChatsCache(chats)); } catch { /* storage full/blocked: cache is optional */ }
}

/**
 * Run `fn` with a per-attempt timeout and retry with backoff. The promise
 * always settles: success, or the last error after the final attempt.
 * `sleep`/`now` are injectable for tests.
 */
export async function withTimeoutRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { timeoutMs?: number; attempts?: number; backoffMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const attempts = Math.max(1, opts.attempts ?? 3);
  const base = opts.backoffMs ?? 800;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown = new Error("That took too long to answer. Please try again in a moment.");
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await Promise.race([
        fn(attempt),
        sleep(timeoutMs).then(() => { throw new Error("timeout: the chat list took too long to load"); }),
      ]);
    } catch (e) {
      last = e;
      if (attempt < attempts - 1) await sleep(base * 2 ** attempt);
    }
  }
  throw last;
}
