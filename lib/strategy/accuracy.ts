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
// Scaled counts as pages and summaries actually write them: "531M", "531 million", "1.2B", "45K", "2.5 lakh".
const SCALED_WORD_RE = /\b\d[\d,]*(?:\.\d+)?\s?(?:thousand|million|billion|trillion|lakh|crore)\b/gi;
const SCALED_SUFFIX_RE = /\b\d[\d,]*(?:\.\d+)?[KMB]\b/g;
const norm = (s: string) => s.toLowerCase().replace(/(?<=\d),(?=\d)/g, "").replace(/\s+/g, " ");
const trimUrl = (u: string) => u.replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase();

const SCALE: Record<string, number> = {
  k: 1e3, thousand: 1e3, lakh: 1e5, m: 1e6, million: 1e6, crore: 1e7, b: 1e9, billion: 1e9, trillion: 1e12,
};
// One number with an optional scale word/suffix, in any format a page or summary might use.
const NUM_RE = /(\d[\d,]*(?:\.\d+)?)\s?(thousand|million|billion|trillion|lakh|crore|[KMB])?\b/gi;

/** Numeric value of a claim/evidence number plus its rounding unit (half of which is the match tolerance). */
function numValue(mantissa: string, scaleWord?: string): { value: number; unit: number } | null {
  const clean = mantissa.replace(/,/g, "");
  const n = Number(clean);
  if (!Number.isFinite(n)) return null;
  const scale = scaleWord ? SCALE[scaleWord.toLowerCase()] ?? 1 : 1;
  const decimals = clean.includes(".") ? clean.split(".")[1].length : 0;
  // "531,000,000" is stated to the unit; "531M" only to the nearest million, so 531.4M in evidence still grounds it.
  return { value: n * scale, unit: scale * Math.pow(10, -decimals) };
}

function claimNumber(claim: string): { value: number; unit: number } | null {
  const m = new RegExp(NUM_RE.source, "i").exec(claim);
  return m ? numValue(m[1], m[2]) : null;
}

/** Every number in the evidence, normalised to a plain value ("531M" and "531,000,000" become the same). */
function evidenceNumbers(evidence: string): number[] {
  const out: number[] = [];
  for (const m of evidence.matchAll(NUM_RE)) {
    const v = numValue(m[1], m[2]);
    if (v) out.push(v.value);
  }
  return out;
}

function urlGrounded(claim: string, evNorm: string, evUrls: string[]): boolean {
  if (evNorm.includes(trimUrl(claim))) return true;
  let host = "", path = "";
  try { const u = new URL(trimUrl(claim)); host = u.hostname.replace(/^www\./, ""); path = u.pathname.replace(/\/$/, ""); } catch { return false; }
  if (!host) return false;
  // Evidence naming the same page without the scheme ("youtube.com/@MrBeast") counts, and so does any
  // evidence URL on the same host: the agent really was on that site, even if the exact path differs.
  if (path.length > 1 && evNorm.includes(host + path)) return true;
  return evUrls.some((u) => {
    try { return new URL(trimUrl(u)).hostname.replace(/^www\./, "") === host; } catch { return false; }
  }) || evNorm.includes(host);
}

export type Grade = { verdict: "pass" | "partial" | "fail"; groundedness: number; checked: number; unsupported: string[]; reason: string };

/** Claims that can be checked mechanically. Years (1900-2100) and plain small numbers are skipped on purpose (no false alarms). */
export function hardClaims(summary: string): string[] {
  const s = summary.slice(0, 6000);
  const all = [
    ...(s.match(URL_RE) ?? []), ...(s.match(MAIL_RE) ?? []), ...(s.match(MONEY_RE) ?? []),
    ...(s.match(SCALED_WORD_RE) ?? []), ...(s.match(SCALED_SUFFIX_RE) ?? []),
    ...(s.match(BIGNUM_RE) ?? []).filter((x) => !/^(19|20)\d\d$/.test(x)),
  ];
  // A scaled claim also matches the plainer patterns ("531 million" / "531"); keep only the fullest form per number.
  const claims = Array.from(new Set(all.map((x) => x.trim())));
  return claims.filter((c) => !claims.some((o) => o !== c && o.toLowerCase().includes(c.toLowerCase()) && /(?:thousand|million|billion|trillion|lakh|crore|rupees|percent|%|[₹$€£]|[KMB]$)/.test(o.trim()))).slice(0, 40);
}

export function gradeResult(a: { summary: string; evidence: string[]; accuracy?: Profile["accuracy"] }): Grade {
  const claims = hardClaims(a.summary);
  const evText = a.evidence.join("\n");
  const ev = norm(evText);
  if (!claims.length) return { verdict: "pass", groundedness: 1, checked: 0, unsupported: [], reason: "no mechanically checkable claims" };
  const evNums = evidenceNumbers(evText);
  const evUrls = evText.match(URL_RE) ?? [];
  const bad = claims.filter((c) => {
    const n = norm(c);
    if (/^https?:/.test(n)) return !urlGrounded(c, ev, evUrls);
    if (ev.includes(n)) return false;
    if (n.includes("@")) return true; // an email is grounded only by itself, never by a stray digit in it
    const pct = /^(\d[\d,]*(?:\.\d+)?)\s?(?:%|percent)$/.exec(n);
    if (pct) return !new RegExp(`\\b${pct[1].replace(/,/g, "")}\\s?(?:%|percent\\b)`).test(ev);
    // Same figure in a different format grounds the claim: 531M == 531 million == 531,000,000.
    // Only for scaled or big figures, so a step number in the log can never "ground" a small claim.
    const cn = claimNumber(c);
    const scaled = /(?:thousand|million|billion|trillion|lakh|crore)\b|[KMB]$/.test(c.trim());
    if (cn && (scaled || cn.value >= 1000) && evNums.some((v) => Math.abs(v - cn.value) <= cn.unit / 2 + 1e-9)) return false;
    const digits = n.replace(/[^\d.]/g, "");
    return !(digits.length >= 4 && ev.includes(digits));
  });
  const g = Math.round(((claims.length - bad.length) / claims.length) * 100) / 100;
  const strict = a.accuracy === "critical" ? 1 : a.accuracy === "high" ? 0.85 : 0.6;
  if (!a.evidence.length || !evText.trim()) return { verdict: "partial", groundedness: 0, checked: claims.length, unsupported: claims.slice(0, 8), reason: "the answer states checkable facts but no tool evidence was kept" };
  if (g >= strict && (bad.length === 0 || a.accuracy !== "critical")) return { verdict: bad.length && g < 1 ? "partial" : "pass", groundedness: g, checked: claims.length, unsupported: bad.slice(0, 8), reason: bad.length ? `${bad.length} of ${claims.length} claims not found in tool results` : "all claims found in tool results" };
  return { verdict: g < 0.4 ? "fail" : "partial", groundedness: g, checked: claims.length, unsupported: bad.slice(0, 8), reason: `${bad.length} of ${claims.length} claims have no support in tool results` };
}
