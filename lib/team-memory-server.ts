// Server side of team memory v2 (rules: lib/team-memory-core.ts). One document per team chat:
// users/{uid}/teams/{chatId}/group/mem { items: Mem[] }  (at most 400 short items, far below the 1 MB document limit).
// Everything goes through a transaction, so members writing at the same moment never overwrite each other.
import { getAdminDb } from "@/lib/firebase-admin";
import { addMems, forgetMems, makeMem, recall, touch, type Mem, type MemKind, type MemSrc } from "@/lib/team-memory-core";
import { memoryBlock } from "@/lib/group-core";

const ref = (uid: string, chatId: string) => getAdminDb().collection("users").doc(uid).collection("teams").doc(chatId).collection("group").doc("mem");
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export async function listMems(uid: string, chatId: string): Promise<Mem[]> {
  try {
    const d = (await ref(uid, chatId).get()).data() as { items?: Mem[] } | undefined;
    return Array.isArray(d?.items) ? d!.items!.filter((m) => m && typeof m.text === "string") : [];
  } catch { return []; }
}

async function change(uid: string, chatId: string, fn: (list: Mem[]) => Mem[]): Promise<Mem[]> {
  const r = ref(uid, chatId);
  return getAdminDb().runTransaction(async (tx) => {
    const cur = ((await tx.get(r)).data() as { items?: Mem[] } | undefined)?.items ?? [];
    const next = fn(Array.isArray(cur) ? cur : []);
    tx.set(r, clean({ items: next, at: Date.now() }));
    return next;
  });
}

export type MemIn = { text: string; kind?: MemKind; who?: string; weight?: number; pinned?: boolean; src?: MemSrc };

/** Saves new memories (never throws: memory must not break a run). */
export async function remember(uid: string, chatId: string, items: MemIn[]): Promise<number> {
  const made = items.map((i) => makeMem(i.text, i)).filter((m): m is Mem => Boolean(m));
  if (!made.length) return 0;
  try { await change(uid, chatId, (l) => addMems(l, made)); return made.length; } catch { return 0; }
}

export async function forget(uid: string, chatId: string, what: string): Promise<number> {
  let n = 0;
  try { await change(uid, chatId, (l) => { const r = forgetMems(l, what); n = r.removed.length; return r.list; }); } catch { return 0; }
  return n;
}

export const removeMem = (uid: string, chatId: string, id: string) => change(uid, chatId, (l) => l.filter((m) => m.id !== id));
export const pinMem = (uid: string, chatId: string, id: string, on: boolean) => change(uid, chatId, (l) => l.map((m) => (m.id === id ? { ...m, pinned: on || undefined, weight: on ? 5 : m.weight } : m)));

/**
 * Everything a member should know before answering or starting work: the old notes and pins, plus the long-term memories that fit `query`.
 * Used by the group chat, the planned team runs and the agent runs they start.
 */
export async function recallFor(uid: string, chatId: string, memberId: string, query: string, legacy: { notes: string[]; pins: string[] }): Promise<string> {
  const old = memoryBlock(legacy.notes, legacy.pins);
  try {
    const list = await listMems(uid, chatId);
    const { picked, block } = recall(list, query, memberId);
    if (picked.length) void change(uid, chatId, (l) => touch(l, picked.map((m) => m.id))).catch(() => undefined);
    return [old, block].filter(Boolean).join("\n\n");
  } catch { return old; }
}
