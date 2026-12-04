// The Tool Strategist: command -> analysis -> candidate routes -> best route + concrete tools -> acceptance contract -> verification.
import { analyze, type Profile } from "./profile.ts";
import { rankRoutes, pickTools, type Avail, type Candidate, type Stats, type ToolLite, type RouteId } from "./select.ts";
import { acceptanceFor, type Acceptance } from "./accuracy.ts";

export type Plan = { profile: Profile; ranked: Candidate[]; primary: Candidate; fallbacks: Candidate[]; tools: ToolLite[]; acceptance: Acceptance; margin: number };

export function strategize(text: string, specs: ToolLite[], opts: { hasComputer: boolean; stats?: Stats } ): Plan {
  const connected = Array.from(new Set(specs.map((s) => s.source ?? "").filter((s) => /^(mcp|oauth|api):/.test(s))));
  const profile = analyze(text, connected);
  const avail: Avail = { tools: specs.map((s) => s.name), hasComputer: opts.hasComputer };
  const ranked = rankRoutes(profile, avail, opts.stats);
  const primary = ranked[0];
  const tools = pickTools(profile, specs);
  primary.tools = tools.slice(0, 5).map((t) => t.name);
  return { profile, ranked, primary, fallbacks: ranked.slice(1, 3), tools, acceptance: acceptanceFor(profile, primary.id), margin: ranked.length > 1 ? Math.round((primary.score - ranked[1].score) * 1000) / 1000 : primary.score };
}

/** Routes that must never be downgraded to a chat tool route: the work really needs them. */
const HEAVY: RouteId[] = ["pc", "code", "video", "team"];
/** True when the strategist found a lighter, more checkable tool route than the computer / coding studio the model chose. */
export function preferLighter(plan: Plan, chosen: "pc" | "code" | "video" | "team"): boolean {
  const best = plan.primary;
  if (HEAVY.includes(best.id) || best.id === "chat") return false;
  if (chosen === "code" || chosen === "video") return false;     // software / video need their studios
  return best.fit >= 0.8 && plan.margin >= 0.05 && plan.profile.steps < 2;
}

/** The note added to the agent's prompt: which route, which tools first, and what "done and correct" means. */
export function strategyPrompt(plan: Plan): string {
  const p = plan.primary, a = plan.acceptance;
  const alt = plan.fallbacks.map((f) => f.label).join("; ");
  return `\n\nSTRATEGY (chosen by code from the request + your real tools; follow it unless a tool result proves it wrong):\n` +
    `- Best route: ${p.label}. Why: ${p.reasons.join("; ") || "best fit"}.${p.tools.length ? ` Try first: ${p.tools.join(", ")}.` : ""}\n` +
    (alt ? `- If it fails: ${alt}.\n` : "") +
    `- Use the computer / browser ONLY when the job needs a real screen. Prefer a tool that gives exact, checkable output over a guess.\n` +
    `- Accuracy level: ${plan.profile.accuracy}. DONE means:\n${a.criteria.map((c) => `  • ${c}`).join("\n")}\n` +
    (a.verifiers.length ? `- Run these checks before answering: ${a.verifiers.join(", ")}.\n` : "") +
    (a.recompute ? `- Re-compute every important number a second way and compare.\n` : "") +
    (a.secondSource ? `- Confirm key facts with a second independent source.\n` : "") +
    `- If something could not be confirmed, say so plainly. Never fill gaps with guesses.`;
}
export { analyze, refineProfile } from "./profile.ts";
export { gradeResult, hardClaims, acceptanceFor } from "./accuracy.ts";
export { rankRoutes, pickTools, ROUTES } from "./select.ts";
