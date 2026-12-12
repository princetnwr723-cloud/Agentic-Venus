// Server only. The I/O around the auto-review gate (review-core.ts): the owner's rules, the independent reviewer model, the review log.
// The rules are written only by the signed-in owner through /api/rules. No agent tool can change them, so an agent (or text that
// steered it) can never loosen its own limits.
import { getAdminDb } from "@/lib/firebase-admin";
import { callProvider } from "@/lib/ai-providers-server";
import type { ProviderId } from "@/lib/providers";
import { cleanRules, gate, type GateDecision, type ReviewFn, type Rule } from "./review-core.ts";
import { cleanRoute, type RouteSetting } from "./route-core.ts";
import { scanSensitive } from "./risk.ts";

const db = () => getAdminDb();
const gateDoc = (uid: string, name: string) => db().collection("users").doc(uid).collection("gate").doc(name);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export async function loadRules(uid: string): Promise<Rule[]> {
  const d = (await gateDoc(uid, "rules").get()).data() as { rules?: unknown } | undefined;
  return cleanRules(d?.rules);
}
export async function saveRules(uid: string, raw: unknown): Promise<Rule[]> {
  const rules = cleanRules(raw);
  await gateDoc(uid, "rules").set({ rules, updatedAt: Date.now() });
  return rules;
}
export async function loadRoute(uid: string): Promise<RouteSetting> {
  return cleanRoute(((await gateDoc(uid, "routing").get()).data() ?? {}) as unknown);
}
export async function saveRoute(uid: string, raw: unknown): Promise<RouteSetting> {
  const r = cleanRoute(raw);
  await gateDoc(uid, "routing").set({ ...r, updatedAt: Date.now() });
  return r;
}

export type ReviewerCand = { provider: ProviderId; model: string; apiKey: string };

/** The reviewer is another model when the owner has one (another provider), otherwise the same model in a separate call with its own prompt and no shared history. */
export function pickReviewer(cands: ReviewerCand[], primaryProvider: string): ReviewerCand | null {
  return cands.find((c) => c.provider !== primaryProvider) ?? cands[0] ?? null;
}

export function reviewerFor(c: ReviewerCand | null, timeoutMs = 25_000): ReviewFn | null {
  if (!c) return null;
  return async (system, prompt) => {
    const call = callProvider({ provider: c.provider, apiKey: c.apiKey, model: c.model, maxTokens: 300, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] });
    return await Promise.race([call, new Promise<string>((_, rej) => setTimeout(() => rej(new Error("reviewer timeout")), timeoutMs))]);
  };
}

export type ReviewCtx = { uid: string; runId: string; chatId: string; rules: Rule[]; reviewer: ReviewFn | null; readOnly: boolean };

/** One review. Always returns a decision (a reviewer error means "ask"); the log write never blocks or fails the run. */
export async function reviewAction(c: ReviewCtx, a: { name: string; summary: string; args: Record<string, unknown>; task: string; tainted: boolean }): Promise<GateDecision> {
  const d = await gate({ ...a, rules: c.rules, readOnly: c.readOnly }, c.reviewer);
  // the log keeps the tool, the kind of action and the reasons, never the arguments (they can hold private text)
  const safeSummary = scanSensitive(a.summary).some((f) => f.secret) ? a.name : clip(a.summary, 160);
  void db().collection("users").doc(c.uid).collection("gateLog").add({
    t: Date.now(), runId: c.runId, chatId: c.chatId, name: a.name, category: d.category, decision: d.decision, by: d.by, reasons: d.reasons.map((r) => clip(r, 300)),
    ...(d.ruleId ? { ruleId: d.ruleId } : {}), summary: safeSummary,
  }).catch(() => {});
  return d;
}

export async function listReviews(uid: string, limit = 60): Promise<Array<Record<string, unknown>>> {
  const s = await db().collection("users").doc(uid).collection("gateLog").orderBy("t", "desc").limit(Math.min(200, Math.max(1, limit))).get();
  return s.docs.map((d) => ({ id: d.id, ...(d.data() as object) }));
}
