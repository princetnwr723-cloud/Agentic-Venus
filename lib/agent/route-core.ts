// Per-subtask model routing. PURE (tested with node --test).
//
// Idea: a cheap, fast model does the planning and the reading (search, open a page, list files). The moment a turn would CHANGE something
// (send, pay, delete, push, write) or things start going wrong, that turn is thrown away and asked again from the strong model, so every
// critical step is decided by the best model and every routine step costs a fraction.
//
// Nothing is sent twice to the outside: a discarded cheap turn is only a proposal, no tool of it has run.
import type { AgentMsg, ModelTurn } from "./types.ts";

export type RouteMode = "off" | "balanced";
export type Tier = { strong: string; fast: string };
export type RouteSetting = { mode: RouteMode };

export const DEFAULT_ROUTE: RouteSetting = { mode: "balanced" };
export const cleanRoute = (raw: unknown): RouteSetting => ({ mode: (raw as { mode?: unknown } | null)?.mode === "off" ? "off" : "balanced" });

/**
 * Routing is only used when it is safe to promise a strong fallback:
 *  - the setting is not "off"
 *  - the provider has a fast tier that differs from the model the owner chose
 *  - the owner chose that provider's STRONG model (an owner who picked another model on purpose keeps it for every turn)
 */
export function routePlan(a: { mode: RouteMode; model: string; tier: Tier | undefined }): { fast: string } | null {
  if (a.mode === "off" || !a.tier) return null;
  if (!a.tier.fast || a.tier.fast === a.model) return null;
  if (a.model !== a.tier.strong) return null;
  return { fast: a.tier.fast };
}

/** How many tool results at the end of the history were errors, counted over the last turns (a streak of trouble means: use the strong model). */
export function recentErrorStreak(messages: AgentMsg[], maxTurns = 3): number {
  let streak = 0, seen = 0;
  for (let i = messages.length - 1; i >= 0 && seen < maxTurns; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const results = m.content.filter((b) => b.type === "tool_result") as Array<{ isError?: boolean }>;
    if (!results.length) continue;
    seen++;
    if (results.some((r) => r.isError)) streak++; else break;
  }
  return streak;
}

export type Why = "write" | "errors" | "bad-call" | "cut-off" | null;

/** Should this cheap turn be thrown away and asked again from the strong model? */
export function escalateReason(turn: ModelTurn, isWrite: (toolName: string) => boolean, errorStreak: number): Why {
  if (turn.calls.some((c) => c.raw !== undefined)) return "bad-call";
  if (turn.calls.some((c) => isWrite(c.name))) return "write";
  if (turn.stop === "max_tokens") return "cut-off";
  if (errorStreak >= 2 && turn.calls.length) return "errors";
  return null;
}

/** A trouble streak makes the strong model take over BEFORE the cheap one is even asked. */
export const startStrong = (errorStreak: number): boolean => errorStreak >= 2;

export const WHY_TEXT: Record<Exclude<Why, null>, string> = {
  write: "the next step changes something, so the strong model decides it",
  errors: "the last steps failed, so the strong model takes over",
  "bad-call": "the cheap model's tool call was malformed, so the strong model redoes it",
  "cut-off": "the cheap model's answer was cut off, so the strong model redoes it",
};
