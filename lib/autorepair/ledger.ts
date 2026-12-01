// The repair ledger (server only; the Db is injected, so it runs against a fake in tests).
//   users/{uid}/repairs/{signature}   one document per KIND of problem: counts, last error (secrets removed), a learned fix,
//                                     and - for a repair that needs the owner's OK - the proposed call.
//   users/{uid}/repairs/_stats        healed / failed / fixed counters: the real "error rate" of the self-repair
// The browser never reads or writes these (firestore.rules has no rule for them, so only the Admin SDK can).
import type { DbLike } from "../agent/store.ts";
import { scrub, type Category } from "./core.ts";

export type Proposal = { name: string; args: Record<string, unknown>; summary: string; chatId: string };
export type RepairDoc = {
  sig: string; kind: string; where: string; category: Category | string; count: number; healed: number; fixed: number; failed: number;
  firstAt: number; lastAt: number; lastError: string; lesson?: string; proposal?: Proposal | null; proposalAt?: number;
};
export type Stats = { healed: number; failed: number; fixed: number; updatedAt: number };

export function createLedger(db: DbLike) {
  const col = (uid: string) => db.collection("users").doc(uid).collection("repairs");

  async function bump(uid: string, sig: string, patch: { kind: string; where: string; category: string; text: string; outcome: "healed" | "failed" | "fixed"; lesson?: string }, now = Date.now()): Promise<void> {
    const ref = col(uid).doc(sig), stats = col(uid).doc("_stats");
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref), st = await tx.get(stats);
      const cur = (s.exists ? s.data() : null) as RepairDoc | null;
      const next: RepairDoc = {
        sig, kind: patch.kind, where: patch.where.slice(0, 80), category: patch.category,
        count: (cur?.count ?? 0) + 1, healed: (cur?.healed ?? 0) + (patch.outcome === "healed" ? 1 : 0), fixed: (cur?.fixed ?? 0) + (patch.outcome === "fixed" ? 1 : 0), failed: (cur?.failed ?? 0) + (patch.outcome === "failed" ? 1 : 0),
        firstAt: cur?.firstAt ?? now, lastAt: now, lastError: scrub(patch.text, 400),
        ...(patch.lesson ? { lesson: scrub(patch.lesson, 300) } : cur?.lesson ? { lesson: cur.lesson } : {}),
        ...(cur?.proposal ? { proposal: cur.proposal, proposalAt: cur.proposalAt } : {}),
      };
      tx.set(ref, next);
      const old = (st.exists ? st.data() : null) as Stats | null;
      tx.set(stats, { healed: (old?.healed ?? 0) + (patch.outcome === "healed" ? 1 : 0), fixed: (old?.fixed ?? 0) + (patch.outcome === "fixed" ? 1 : 0), failed: (old?.failed ?? 0) + (patch.outcome === "failed" ? 1 : 0), updatedAt: now });
    });
  }

  const lesson = async (uid: string, sig: string): Promise<string | undefined> => {
    const s = await col(uid).doc(sig).get();
    return s.exists ? ((s.data() as RepairDoc).lesson || undefined) : undefined;
  };

  /** Park a proposed call that needs the owner's approval. Approving it later runs exactly this, nothing the browser sends. */
  async function propose(uid: string, id: string, p: Proposal, now = Date.now()): Promise<void> {
    await col(uid).doc("p_" + id).set({ sig: "p_" + id, proposal: p, proposalAt: now });
  }
  async function takeProposal(uid: string, id: string, now = Date.now(), maxAgeMs = 30 * 60_000): Promise<Proposal | null> {
    const ref = col(uid).doc("p_" + id);
    const s = await ref.get();
    if (!s.exists) return null;
    const d = s.data() as { proposal?: Proposal; proposalAt?: number };
    await ref.delete().catch(() => undefined); // one use
    if (!d.proposal || now - (d.proposalAt ?? 0) > maxAgeMs) return null;
    return d.proposal;
  }

  /** The owner-visible number: how many failures were repaired without any help. */
  async function stats(uid: string): Promise<Stats & { autoRate: number | null }> {
    const s = await col(uid).doc("_stats").get();
    const d = (s.exists ? s.data() : { healed: 0, failed: 0, fixed: 0, updatedAt: 0 }) as Stats;
    const total = d.healed + d.failed + d.fixed;
    return { ...d, autoRate: total ? Math.round(((d.healed + d.fixed) / total) * 1000) / 10 : null };
  }

  return { bump, lesson, propose, takeProposal, stats };
}
export type Ledger = ReturnType<typeof createLedger>;
