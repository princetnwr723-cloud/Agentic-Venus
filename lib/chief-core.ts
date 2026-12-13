// Chief of Staff: the pure part (tested with node --test). The team engine (team-server.ts) already plans, runs steps in parallel and reports.
// The Chief adds what a real chief of staff does: when a teammate fails, the step is not simply lost. It is handed to a DIFFERENT
// teammate (once), together with what went wrong, and only then is it given up. Steps that depend on it keep waiting meanwhile.
import type { Member, Tool } from "./team-catalog.ts";

export const MAX_ATTEMPTS = 2; // the first try and one hand-over

/** Which tools can stand in for which (a "pc" job can fall back to research, never the other way round to something that cannot browse). */
const FALLBACK: Record<Tool, Tool[]> = {
  pc: ["pc", "research", "think"],
  research: ["research", "think"],
  code: ["code", "think"],
  video: ["video", "think"],
  email: ["email", "think"],
  think: ["think", "research"],
};

/**
 * The best other teammate for a failed step: same kind of work first, then a stand-in; the Chief itself is the last resort.
 * Never the one that just failed, and only someone who is really in the team (the roster), so the owner's choice of team is respected.
 */
export function pickBackup(failed: Member | undefined, roster: Member[]): Member | null {
  const pool = roster.filter((m) => m.id !== failed?.id);
  if (!pool.length) return null;
  const order = FALLBACK[failed?.tool ?? "think"];
  for (const t of order) {
    const same = pool.filter((m) => m.tool === t && m.id !== "chief");
    if (same.length) return same.find((m) => m.cat === failed?.cat) ?? same[0];
  }
  return pool.find((m) => m.id === "chief") ?? pool[0];
}

export type StepLike = { member: string; task: string; status: string; attempts?: number; note?: string };

/** May this failed step be handed over? Only a real failure of an agent run (not a stop by the owner, not a timeout of the whole job) and only once. */
export function canHandOver(step: StepLike, why: { stopped?: boolean; tooOld?: boolean }): boolean {
  if (why.stopped || why.tooOld) return false;
  return (step.attempts ?? 1) < MAX_ATTEMPTS;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** The new task text: the old one plus an honest note on what went wrong, so the new teammate does not repeat it. */
export function handOverTask(task: string, fromName: string, toName: string, problem: string): string {
  return clip(`${task}\n\nHAND-OVER: ${fromName} could not finish this step (${clip(String(problem || "unknown problem").replace(/\s+/g, " "), 240)}). You are ${toName}, taking it over. Do not repeat what failed: find another way, and say in your result what you did differently.`, 1800);
}

/** One line for the chat when a step is handed over. */
export const handOverNote = (fromName: string, toName: string, stepNo: number): string => `🔁 Step ${stepNo}: ${fromName} got stuck, so Chief handed it to ${toName}.`;

/** Spending limit for one whole team goal, in micro-dollars (TEAM_BUDGET_USD, default 2 dollars). */
export const teamBudgetMicros = (env: string | undefined): number => (Number(env) > 0 ? Number(env) : 2) * 1_000_000;

export const REVIEW_SYSTEM = "You check a teammate's work. Fail it ONLY when it clearly does not deliver what the step asked: missing, unrelated, only a plan or a promise, or it says it could not do it. Reply with JSON only: {\"ok\":true|false,\"reason\":\"one short sentence\"}";

export const reviewPrompt = (task: string, expect: string | undefined, result: string): string =>
  `STEP\n${clip(task, 1800)}\n\nEXPECTED OUTPUT\n${expect || "what the step asks for"}\n\nRESULT\n${clip(result, 6000)}`;

/** null = the reviewer gave no usable answer, so the step is not judged either way. */
export function parseReview(raw: string): { ok: boolean; reason: string } | null {
  try {
    const j = JSON.parse(/\{[\s\S]*\}/.exec(raw)?.[0] ?? "") as { ok?: unknown; reason?: unknown };
    return typeof j.ok === "boolean" ? { ok: j.ok, reason: clip(String(j.reason ?? ""), 200) } : null;
  } catch { return null; }
}
