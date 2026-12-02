// STEP 4: accuracy. (a) acceptance contract decided BEFORE the work, (b) deterministic grading AFTER it: every hard claim in the answer
// (URL, email, money, percent, big number) must appear in the tool outputs the agent really got. Fail-closed, never upgrades a verdict.
import type { Profile } from "./profile.ts";
import type { RouteId } from "./select.ts";

export type Acceptance = { criteria: string[]; verifiers: string[]; evidenceRequired: boolean; recompute: boolean; secondSource: boolean };

export function acceptanceFor(p: Profile, route: RouteId): Acceptance {
  const criteria: string[] = ["Every fact, number, link and name in the final answer comes from a tool result of this run."];
  const verifiers: string[] = [];
  const strict = p.accuracy !== "standard";
  if (p.quota >= 3) { criteria.push(`Exactly ${p.quota} items delivered, each verified; fewer is reported honestly as fewer.`); verifiers.push("verify.leads"); }
  if (p.needs.live || route === "web") { criteria.push("Each fresh fact has a source URL that was actually opened."); verifiers.push("verify.facts", "verify.urls"); }
  if (p.needs.compute) { criteria.push("Numbers are computed by a tool (math.calc / finance.*), then re-checked a second way."); verifiers.push("math.calc"); }
  if (p.needs.validate) { criteria.push("Each value is validated by the matching validate.* tool."); verifiers.push("validate.*"); }
  if (p.writes) criteria.push("Say 'done' only after the tool result confirms it (✓ / link / id). Retry only the failed part.");
  if (p.needs.file) criteria.push("The file exists, opens, and holds the requested content (check name + size/rows).");
  return { criteria, verifiers: Array.from(new Set(verifiers)), evidenceRequired: strict || p.writes, recompute: p.needs.compute && strict, secondSource: p.accuracy === "critical" && (p.needs.live || p.needs.compute) };
}

const URL_RE = /https?:\/\/[^\s)>\]"']+/gi;
const MAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const MONEY_RE = /(?:₹|\$|€|£|rs\.?|inr|usd)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:%|percent|rupees|lakh|crore|usd|inr)/gi;
const BIGNUM_RE = /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{4,}(?:\.\d+)?\b/g;
const norm = (s: string) => s.toLowerCase().replace(/(?<=\d),(?=\d)/g, "").replace(/\s+/g, " ");
const trimUrl = (u: string) => u.replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase();

export type Grade = { verdict: "pass" | "partial" | "fail"; groundedness: number; checked: number; unsupported: string[]; reason: string };

/** Claims that can be checked mechanically. Years (1900-2100) and plain small numbers are skipped on purpose (no false alarms). */
export function hardClaims(summary: string): string[] {
  const s = summary.slice(0, 6000);
  const all = [...(s.match(URL_RE) ?? []), ...(s.match(MAIL_RE) ?? []), ...(s.match(MONEY_RE) ?? []), ...(s.match(BIGNUM_RE) ?? []).filter((x) => !/^(19|20)\d\d$/.test(x))];
  return Array.from(new Set(all.map((x) => x.trim()))).slice(0, 40);
}

export function gradeResult(a: { summary: string; evidence: string[]; accuracy?: Profile["accuracy"] }): Grade {
  const claims = hardClaims(a.summary);
  const ev = norm(a.evidence.join("\n"));
  if (!claims.length) return { verdict: "pass", groundedness: 1, checked: 0, unsupported: [], reason: "no mechanically checkable claims" };
  const bad = claims.filter((c) => {
    const n = norm(c);
    if (/^https?:/.test(n)) return !ev.includes(trimUrl(c));
    const digits = n.replace(/[^\d.]/g, "");
    return !(ev.includes(n) || (digits.length >= 2 && ev.includes(digits)));
  });
  const g = Math.round(((claims.length - bad.length) / claims.length) * 100) / 100;
  const strict = a.accuracy === "critical" ? 1 : a.accuracy === "high" ? 0.85 : 0.6;
  if (!a.evidence.length) return { verdict: "partial", groundedness: 0, checked: claims.length, unsupported: claims.slice(0, 8), reason: "the answer states checkable facts but no tool evidence was kept" };
  if (g >= strict && (bad.length === 0 || a.accuracy !== "critical")) return { verdict: bad.length && g < 1 ? "partial" : "pass", groundedness: g, checked: claims.length, unsupported: bad.slice(0, 8), reason: bad.length ? `${bad.length} of ${claims.length} claims not found in tool results` : "all claims found in tool results" };
  return { verdict: g < 0.4 ? "fail" : "partial", groundedness: g, checked: claims.length, unsupported: bad.slice(0, 8), reason: `${bad.length} of ${claims.length} claims have no support in tool results` };
}
