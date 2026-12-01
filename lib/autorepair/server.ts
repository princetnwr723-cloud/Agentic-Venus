// Server glue: the ledger on the Admin Firestore, and the one function every tool call goes through (see lib/tools/registry.ts).
import { getAdminDb } from "@/lib/firebase-admin";
import type { DbLike } from "@/lib/agent/store";
import { createLedger, type Ledger } from "./ledger.ts";
import { healCall, type Res } from "./heal.ts";

let cached: Ledger | null = null;
export const ledger = (): Ledger => (cached ??= createLedger(getAdminDb() as unknown as DbLike));

/** AUTOREPAIR=off turns the silent layer off (the Fix it button stays). */
const enabled = () => process.env.AUTOREPAIR !== "off";

/** Runs a tool call with silent self-healing. `uid` is optional: without it nothing is recorded, healing still works. */
export function healedTool<R extends Res>(run: (name: string, args: Record<string, unknown>) => Promise<R>, name: string, args: Record<string, unknown>, uid?: string): Promise<R> {
  if (!enabled()) return run(name, args);
  return healCall(run, name, args, {
    ...(uid ? {
      lesson: (_n: string, sig: string) => ledger().lesson(uid, sig),
      record: (e) => ledger().bump(uid, e.sig, { kind: "tool", where: e.name, category: e.category, text: e.text, outcome: e.healed ? "healed" : "failed" }),
    } : {}),
  });
}
