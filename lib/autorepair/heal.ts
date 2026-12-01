// Silent self-healing around ANY tool call. The owner never sees the failures this layer fixes.
//   - a wrong tool name        -> renamed to the one real tool it clearly means
//   - bad / sloppy arguments   -> cleaned (urls, wrappers, aliases, "null" strings) and run again
//   - busy / slow / dropped    -> run again with a growing pause (reads always; writes only when nothing could have run yet)
// A write action is NEVER repeated after an error that may have happened half-way. If it still fails, the model gets the
// diagnosis and a known fix from earlier, and the owner gets the "Fix it" button. No imports from the app: tested with fakes.
import { backoff, diagnose, looksRead, normalizeArgs, parseSuggestions, repairNote, resolveName, retryAfterOf, signature, scrub, type Category, type Diagnosis } from "./core.ts";

export type Res = { ok: boolean; text: string; risk?: "read" | "write"; needsApproval?: unknown; flagged?: string[] };

export type HealEvent = {
  name: string; ok: boolean; healed: boolean; category: Category; sig: string; steps: string[]; text: string; ms: number;
};

export type HealDeps = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** total time this layer may spend (a server slice is ~40 s, so the default is small) */
  budgetMs?: number;
  maxTries?: number;
  /** a known fix from an earlier repair of the same problem */
  lesson?: (name: string, sig: string) => Promise<string | undefined>;
  /** fire-and-forget: the failure / heal ledger */
  record?: (e: HealEvent) => void | Promise<void>;
};

const kill = (p: unknown) => { void Promise.resolve(p).catch(() => undefined); };

export async function healCall<R extends Res>(
  run: (name: string, args: Record<string, unknown>) => Promise<R>,
  name: string,
  args: Record<string, unknown>,
  deps: HealDeps = {},
): Promise<R> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const budget = deps.budgetMs ?? 14_000;
  const maxTries = deps.maxTries ?? 4;
  const t0 = now();

  const safe = async (n: string, a: Record<string, unknown>): Promise<R> => {
    try { return await run(n, a); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : "Tool crashed." } as R; }
  };

  let curName = name, curArgs = args;
  let r = await safe(curName, curArgs);
  if (r.ok || r.needsApproval) return r;

  const first = diagnose(r.text);
  if (first.category === "approval") return r;
  const steps: string[] = [];
  const seen = new Set<string>([JSON.stringify([curName, curArgs])]);
  let transientTries = 0;
  let d: Diagnosis = first;

  for (let i = 0; i < maxTries; i++) {
    d = diagnose(r.text);
    const read = r.risk === "read" || (r.risk === undefined && looksRead(curName));
    let next: { name: string; args: Record<string, unknown>; why: string; wait: number } | null = null;

    if (d.category === "unknown_tool") {
      const m = resolveName(curName, parseSuggestions(r.text));
      if (m && m !== curName) next = { name: m, args: curArgs, why: `renamed tool to ${m}`, wait: 0 };
    } else if (d.category === "bad_args" || d.category === "bad_url" || ((d.category === "not_found" || d.category === "unknown") && read)) {
      // a refusal before anything ran may be repaired even for a write; an unclear error only for a read
      const n = normalizeArgs(curArgs, r.text);
      if (n.changes.length) next = { name: curName, args: n.args, why: n.changes.join(", "), wait: 0 };
    } else if (d.transient && transientTries < 3 && (read || d.preflight)) {
      transientTries++;
      next = { name: curName, args: curArgs, why: `retried after ${d.category}`, wait: backoff(transientTries - 1, retryAfterOf(r.text)) };
    } else if (d.category === "dns") {
      // nothing was sent: a typo in the address is the usual cause
      const n = normalizeArgs(curArgs, r.text);
      if (n.changes.length) next = { name: curName, args: n.args, why: n.changes.join(", "), wait: 0 };
    }

    if (!next) break;
    const key = JSON.stringify([next.name, next.args]);
    if (seen.has(key) && next.wait === 0) break; // nothing new to try
    if (now() - t0 + next.wait > budget) { steps.push("ran out of time for more retries"); break; }
    seen.add(key);
    steps.push(next.why);
    if (next.wait) await sleep(next.wait);
    curName = next.name; curArgs = next.args;
    r = await safe(curName, curArgs);
    if (r.ok || r.needsApproval) {
      const sig = signature("tool", name, first.category + "|" + scrub(first.summary, 60));
      if (deps.record) kill(deps.record({ name, ok: true, healed: true, category: first.category, sig, steps, text: scrub(r.text, 200), ms: now() - t0 }));
      return r;
    }
  }

  // still failing: tell the model exactly what was tried, add a known fix, and let the record count it
  const sig = signature("tool", name, d.category + "|" + scrub(d.summary, 60));
  let lesson: string | undefined;
  if (deps.lesson) { try { lesson = await deps.lesson(name, sig); } catch { lesson = undefined; } }
  if (deps.record) kill(deps.record({ name, ok: false, healed: false, category: d.category, sig, steps, text: scrub(r.text, 400), ms: now() - t0 }));
  return { ...r, ok: false, text: r.text + repairNote(d, steps, lesson) } as R;
}
