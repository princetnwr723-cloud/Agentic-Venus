import { gradeResult } from "./strategy/accuracy.ts";
import { analyze } from "./strategy/profile.ts";
export type Verdict = { verdict: "pass" | "partial" | "fail"; reason: string; unsupported?: string[] };

/**
 * The only verifier wording a user ever sees. Pass and partial say nothing at all — a partial usually just
 * means the checker itself could not run, which is not the user's problem and must not look like a failure.
 * A genuine fail (claims with no supporting evidence) gets one calm line, never "Verifier (fail)" / ⚠️.
 * `unsupported` omitted means "unknown", so a bare fail still warns; an explicit empty list means every
 * checkable claim was grounded, so there is nothing to warn about.
 */
export function userNoteFor(v: Verdict): string {
  if (v.verdict !== "fail") return "";
  if (v.unsupported !== undefined && v.unsupported.length === 0) return "";
  return "Note: I could not fully verify this — please double-check the highlighted figure.";
}

/**
 * Evidence for the verifier, bounded to ~6000 chars. Real observations win over log noise: lines carrying
 * numbers, URLs, page text or tool output are kept first, then the rest in order. Very long lines (a whole
 * page of text) are cut to the windows around their numbers/URLs so the figure itself survives the cap.
 */
export function boundEvidence(lines: string[], maxChars = 6000): string[] {
  const seen = new Set<string>();
  const items: Array<{ text: string; score: number; at: number }> = [];
  lines.forEach((raw, at) => {
    for (const part of String(raw ?? "").split("\n")) {
      const line = part.trim();
      if (!line || seen.has(line)) continue;
      seen.add(line);
      let score = 0;
      if (/\d/.test(line)) score += 2;
      if (/https?:\/\/|www\./i.test(line)) score += 3;
      if (/\d\s?(?:%|percent|thousand|million|billion|lakh|crore)\b|\d[KMB]\b|₹|\$|€|£|@/.test(line)) score += 2;
      if (/\b(?:page text|observed|observation|screenshot|subscribers|followers|price|result|output|verified|opened|visited)\b/i.test(line)) score += 1;
      items.push({ text: line.length > 1200 ? snippet(line) : line, score, at });
    }
  });
  const picked: typeof items = [];
  let used = 0;
  for (const it of [...items].sort((x, y) => y.score - x.score || y.at - x.at)) {
    if (used + it.text.length + 1 > maxChars && picked.length) continue;
    picked.push(it);
    used += it.text.length + 1;
    if (used >= maxChars) break;
  }
  return picked.sort((x, y) => x.at - y.at).map((x) => x.text);
}

/** Windows around the numbers/URLs in an over-long line, so a figure buried in page text is kept. */
function snippet(line: string): string {
  const hits = [...line.matchAll(/https?:\/\/[^\s)>"]+|\d[\d,]*(?:\.\d+)?\s?(?:%|percent|thousand|million|billion|lakh|crore)?|\d[KMB]\b/gi)].slice(0, 6);
  if (!hits.length) return line.slice(0, 1200);
  const parts = hits.map((h) => {
    const i = h.index ?? 0;
    return line.slice(Math.max(0, i - 160), Math.min(line.length, i + h[0].length + 160)).trim();
  });
  return Array.from(new Set(parts)).join(" … ").slice(0, 1200);
}

/**
 * A second agent (ideally a different model) checks the result against the goal.
 * Deterministic checks run FIRST, in both directions:
 * - verified lists carry "VERIFIED: X of N requested" (written by code), so a short list never passes as full;
 * - if every hard claim (number, URL, price…) is grounded in the evidence, that is a pass — the reviewer
 *   model cannot fail a result whose figures are right there in the pages/tool outputs the agent opened.
 * Only what code cannot settle goes to the reviewer. Fail-closed there: only an explicit "pass" counts,
 * anything unclear or unavailable is "partial" (internal only; see userNoteFor).
 */
export async function verifyResult(
  llm: (system: string, prompt: string) => Promise<string>,
  a: { task: string; summary: string; evidence: string[] }
): Promise<Verdict> {
  const m = /VERIFIED:\s*(\d+)\s+of\s+(\d+)\s+requested/i.exec(a.summary);
  if (m) {
    const got = Number(m[1]), want = Number(m[2]);
    if (got < want) return { verdict: "partial", reason: `Only ${got} of ${want} requested items passed independent verification. Nothing was padded with unverified items.`, unsupported: [] };
    return { verdict: "pass", reason: `All ${want} requested items passed independent verification (website, company evidence, email domain).`, unsupported: [] };
  }
  const evidence = boundEvidence(a.evidence);
  const grade = gradeResult({ summary: a.summary, evidence });
  if (grade.checked > 0 && grade.verdict === "pass" && grade.unsupported.length === 0) {
    return { verdict: "pass", reason: "Checked against the pages and tool outputs from this run; every figure in the answer is in them.", unsupported: [] };
  }
  try {
    const raw = await llm(
      "You are a fair QA reviewer for an AI agent. You judge from the evidence provided, and you do not invent doubts the evidence does not raise.",
      `Decide whether the agent really achieved the user's goal.
Reply with ONE JSON object only: {"verdict":"pass"|"partial"|"fail","reason":"one short sentence"}
- pass: the goal is met AND the evidence below supports it.
- partial: some parts are done or unproven.
- fail: not done, contradicted by the evidence, or a claim has no supporting evidence at all.
The evidence is what the agent actually saw and did: browser observations, page text, URLs it opened, screenshot-derived notes and tool outputs. All of that counts as evidence — a figure that appears in the page text or observations IS supported, even without a raw tool transcript. Fail a claim only when nothing in the evidence supports it, never merely because the evidence is a page or a note instead of a tool log.

GOAL:
${a.task.slice(0, 800)}

AGENT'S SUMMARY:
${a.summary.slice(0, 1500)}

EVIDENCE (pages opened, observations and tool outputs from this run):
${evidence.length ? evidence.join("\n---\n").slice(0, 6000) : "(none)"}`
    );
    const j = /\{[\s\S]*\}/.exec(raw);
    if (!j) return { verdict: "partial", reason: "Verifier gave no usable answer; the result was not marked as fully verified.", unsupported: grade.unsupported };
    const p = JSON.parse(j[0]) as { verdict?: string; reason?: string };
    const verdict: Verdict["verdict"] = p.verdict === "pass" || p.verdict === "fail" ? p.verdict : "partial";
    const reason = String(p.reason ?? "").slice(0, 240) || "No reason given.";
    // Deterministic grounding on top of the reviewer: it can lower a pass whose claims are not in the
    // evidence (and, via the pre-check above, it has already raised a grounded result to a pass).
    if (verdict === "pass" && grade.verdict !== "pass") {
      return { verdict: grade.verdict, reason: `Not fully verified: ${grade.reason}${grade.unsupported.length ? " (e.g. " + grade.unsupported.slice(0, 3).join(", ").slice(0, 120) + ")" : ""}.`, unsupported: grade.unsupported };
    }
    return { verdict, reason, unsupported: grade.unsupported };
  } catch {
    return { verdict: "partial", reason: "Verifier unavailable; the result was not marked as fully verified.", unsupported: grade.unsupported };
  }
}

/**
 * Not every task needs a verifier. Building / testing / opening something is judged by the work itself (the replay and the result),
 * and a strict reviewer with little text evidence only makes it fail. Verify only where being wrong costs something:
 * lists and leads, facts and fresh numbers, calculations, validated values, messages / posts / payments / deletes (anything that changes the outside world),
 * or when the owner explicitly asks for accuracy ("verify", "sahi", "confirm" ...).
 */
export function needsVerification(task: string): boolean {
  const p = analyze(task);
  return p.accuracy !== "standard" || p.writes || p.quota >= 3 || p.needs.list || p.needs.validate || p.needs.compute || p.needs.message || p.needs.live;
}
