// Pure chat/run state helpers (no React, no Firebase) so the race-prone bits are unit-tested.
//
// Why these exist:
// - A message is identified by its `at` time (reactions, reply quotes, the server-message merge).
//   Two messages stamped in the same millisecond (a user line + the agent line posted with it, two
//   runs finishing together) used to share an identity: reacting to one reacted to both, and the
//   merge dropped the second one until a reload.
// - Several owners can be working in one chat at once (the chat turn, a computer task, a team).
//   The run bar shows the newest, but ending one must not erase another that is still running.

export type TimedMessage = { role: string; content: string; at: number; reaction?: string; thread?: string };

/** Give every message a strictly increasing `at`, after everything already in the chat. */
export function uniqueMessageTimes<T extends { at: number }>(existing: Array<{ at: number }>, msgs: T[]): T[] {
  let prev = existing.reduce((m, x) => Math.max(m, Number.isFinite(x.at) ? x.at : 0), 0);
  return msgs.map((m) => {
    const at = Number.isFinite(m.at) && m.at > prev ? m.at : prev + 1;
    prev = at;
    return at === m.at ? m : { ...m, at };
  });
}

const mergeKey = (m: TimedMessage) => `${m.at}|${m.role}|${m.content}`;

/**
 * Fold the server's copy of the chat into what is on screen: messages this screen does not have
 * yet are added (even when another message shares their millisecond), and a reaction changed on
 * another device is taken over. Local-only messages (still streaming) are kept.
 */
export function mergeServerMessages<T extends TimedMessage>(local: T[], server: T[]): { messages: T[]; changed: boolean } {
  const byKey = new Map<string, T>();
  for (const m of local) byKey.set(mergeKey(m), m);
  let changed = false;
  for (const m of server) {
    if (!m || typeof m.at !== "number" || typeof m.content !== "string") continue;
    const key = mergeKey(m);
    const here = byKey.get(key);
    if (!here) { byKey.set(key, m); changed = true; }
    else if (here.reaction !== m.reaction) {
      const next = { ...here };
      if (m.reaction) next.reaction = m.reaction; else delete next.reaction;
      byKey.set(key, next);
      changed = true;
    }
  }
  if (!changed) return { messages: local, changed: false };
  // stable order: by time, and for equal times keep the order they were first seen in
  const seen = new Map<string, number>();
  [...local, ...server].forEach((m, i) => { const k = mergeKey(m); if (!seen.has(k)) seen.set(k, i); });
  const messages = [...byKey.values()].sort((a, b) => a.at - b.at || (seen.get(mergeKey(a)) ?? 0) - (seen.get(mergeKey(b)) ?? 0));
  return { messages, changed: true };
}

export type WorkEntry = { label: string; startedAt: number; steps: string[]; owner: string };

/** Start (or restart) one owner's work without hiding another owner's work underneath it. */
export function pushWork(stack: WorkEntry[], entry: WorkEntry): WorkEntry[] {
  return [...stack.filter((w) => w.owner !== entry.owner), entry];
}

/** Update one owner's label wherever it sits in the stack. */
export function setWorkLabel(stack: WorkEntry[], owner: string, label: string): WorkEntry[] {
  let changed = false;
  const next = stack.map((w) => {
    if (w.owner !== owner) return w;
    changed = true;
    const last = w.steps[w.steps.length - 1];
    return { ...w, label, steps: last === label ? w.steps : [...w.steps.slice(-60), label] };
  });
  return changed ? next : stack;
}

/** End one owner's work. `empty` is true only when nothing at all is working in the chat any more. */
export function endWork(stack: WorkEntry[], owner: string): { stack: WorkEntry[]; empty: boolean } {
  const next = stack.filter((w) => w.owner !== owner);
  return { stack: next, empty: next.length === 0 };
}

/** The longest chat message the agent will take whole (the server run keeps the same limit). */
export const MAX_CHAT_MESSAGE_CHARS = 12_000;
