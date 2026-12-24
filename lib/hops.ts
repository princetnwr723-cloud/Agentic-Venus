// A chain of calls from this server to itself must stay shallow: some hosts
// refuse deep self-call chains, and a loop would burn the agent's budget.
// Our own kicks carry the depth in x-venus-hops; a step that is already deep
// starts the next step from outside instead (see lib/kick-relay.ts).
import { AsyncLocalStorage } from "node:async_hooks";

/** Hard cap on chained self-calls. */
export const MAX_HOPS = 5;
/** A step that is this deep (or deeper) must not call the next step directly: that step makes calls of its own, so it needs 1-2 spare hops. */
export const SAFE_KICK_HOPS = 3;

const als = new AsyncLocalStorage<{ hops: number }>();

/** Hop depth from an x-venus-hops value (a number, or colon-joined chain). Unknown counts as 1. */
export function hopsOf(id: string | null | undefined): number {
  if (!id) return 1;
  const n = Number(id);
  if (Number.isFinite(n) && n > 0) return Math.min(99, Math.floor(n));
  const first = String(id).slice(0, 400).split("::")[0];
  return Math.max(1, first.split(":").filter(Boolean).length);
}

/** Call at the top of a step route: everything that runs inside that request now knows how deep it is. */
export function enterHops(req: Request): number {
  const hops = hopsOf(req.headers.get("x-venus-hops"));
  als.enterWith({ hops });
  return hops;
}

/** Depth of the request we are running in. Outside a request that called enterHops it is assumed to be 2 (a normal single hop plus the call itself). */
export function currentHops(): number {
  return als.getStore()?.hops ?? 2;
}

/** True when a step at this depth may call the next step directly. */
export const canKickDirect = (hops = currentHops()): boolean => hops <= SAFE_KICK_HOPS;
