// The repair AGENT behind the "Fix it" button. Everything it needs comes in through FixDeps, so it is tested with fakes.
//   1. diagnose, 2. say honestly when only the owner can fix it (reconnect, credit ...), 3. run the call again with every
//   deterministic repair, 4. when that is not enough, let the model read the error and propose corrected arguments or another
//   tool (up to 3 rounds, each checked against the tool's schema), 5. a WRITE is never run behind the owner's back: it comes back
//   as an approval card that runs exactly the stored proposal.
import { diagnose, normalizeArgs, scrub, signature, type Diagnosis, type UserAction } from "./core.ts";
import type { Res } from "./heal.ts";
import { parseLooseJson, checkArgs } from "../agent/tool-repair.ts";
import { paramsToSchema } from "../agent/tool-schema.ts";
import type { Ledger, Proposal } from "./ledger.ts";

export type ClientAction =
  | { kind: "refresh_session" }
  | { kind: "retry_request"; afterMs: number }
  | { kind: "reload" }
  | { kind: "clear_cache" }
  | { kind: "reconnect"; label: string }
  | { kind: "add_key" }
  | { kind: "add_credit"; label: string }
  | { kind: "wait"; label: string };

export type FixOutput = {
  status: "fixed" | "needs_you" | "approval" | "client" | "resend" | "gave_up";
  message: string;
  steps: string[];
  result?: string;
  approval?: { repairId: string; summary: string };
  action?: ClientAction;
  /** the task text to send to the agent again (status "resend"); empty = send the original again */
  followUp?: string;
  diagnosis?: string;
};

export type Spec = { name: string; params: string; risk: "read" | "write"; description: string };
export type FixDeps = {
  uid: string; chatId: string;
  runTool: (name: string, args: Record<string, unknown>, approved: boolean) => Promise<Res>;
  spec: (name: string) => Spec | undefined;
  names: () => string[];
  /** the model, as a plain "prompt in, text out" function; absent when the owner has no key */
  ask?: (system: string, user: string) => Promise<string>;
  ledger: Pick<Ledger, "bump" | "propose">;
  newId: () => string;
};

const needsOwner = (d: Diagnosis): UserAction | undefined => (["reconnect", "add_key", "add_credit"].includes(d.userAction?.kind ?? "") ? d.userAction : undefined);
const excerpt = (t: string, n = 700) => scrub(t, n);

const AI_SYSTEM = `You are the repair engine of an AI agent app. A tool call failed. Find the cause and fix it.
Reply with ONLY one JSON object:
{"diagnosis":"one sentence","action":"retry"|"other_tool"|"ask_owner"|"give_up","tool":"tool name for retry/other_tool","args":{...},"ask":"one question for the owner if action is ask_owner"}
Rules: change the arguments for "retry" so the SAME error cannot happen again. Use "other_tool" only with a name from the list. Never invent facts, ids, emails or urls the owner did not give. Never include secrets. If the owner must reconnect an account or give a missing fact, use "ask_owner".`;

export type AiPlan = { diagnosis: string; action: "retry" | "other_tool" | "ask_owner" | "give_up"; tool: string; args: Record<string, unknown>; ask: string };

export function parseAiPlan(text: string): AiPlan | null {
  const r = parseLooseJson(text);
  if (!r.ok || !r.value || typeof r.value !== "object" || Array.isArray(r.value)) return null;
  const o = r.value as Record<string, unknown>;
  const action = String(o.action ?? "");
  if (!["retry", "other_tool", "ask_owner", "give_up"].includes(action)) return null;
  const args = o.args && typeof o.args === "object" && !Array.isArray(o.args) ? (o.args as Record<string, unknown>) : {};
  return { diagnosis: String(o.diagnosis ?? "").slice(0, 300), action: action as AiPlan["action"], tool: String(o.tool ?? "").slice(0, 120), args, ask: String(o.ask ?? "").slice(0, 300) };
}

/** Repair one failed tool call. */
export async function fixTool(f: { name: string; args: Record<string, unknown>; text: string }, deps: FixDeps): Promise<FixOutput> {
  const steps: string[] = [];
  const d = diagnose(f.text);
  const sig = signature("tool", f.name, d.category + "|" + scrub(d.summary, 60));
  const done = async (o: FixOutput, outcome: "fixed" | "failed", lesson?: string): Promise<FixOutput> => {
    await deps.ledger.bump(deps.uid, sig, { kind: "tool", where: f.name, category: d.category, text: f.text, outcome, ...(lesson ? { lesson } : {}) }).catch(() => undefined);
    return { ...o, steps, diagnosis: d.summary };
  };

  const owner = needsOwner(d);
  if (owner) {
    steps.push(`diagnosed: ${d.category}`);
    return done({ status: "needs_you", message: `${d.summary} Only you can fix this part: ${owner.label}. After that, press Fix it again and I will finish the job.`, steps, action: { kind: owner.kind as "reconnect", label: owner.label } as ClientAction }, "failed");
  }

  const spec = deps.spec(f.name);
  const attempted = new Set<string>();
  let name = f.name, args = f.args, lastText = f.text;

  // a repaired call: read tools run now, write tools wait for the owner's OK
  const attempt = async (n: string, a: Record<string, unknown>, why: string): Promise<FixOutput | null> => {
    const key = JSON.stringify([n, a]);
    if (attempted.has(key)) return null;
    attempted.add(key);
    steps.push(why);
    const sp = deps.spec(n);
    if (sp?.risk === "write") {
      const id = deps.newId();
      const summary = `${n}\n${scrub(JSON.stringify(a), 400)}`;
      const p: Proposal = { name: n, args: a, summary, chatId: deps.chatId };
      await deps.ledger.propose(deps.uid, id, p);
      return { status: "approval", message: "I repaired the call. It changes something, so it needs your OK before it runs.", steps, approval: { repairId: id, summary } };
    }
    const r = await deps.runTool(n, a, false);
    if (r.needsApproval) {
      const id = deps.newId();
      const summary = `${n}\n${scrub(JSON.stringify(a), 400)}`;
      await deps.ledger.propose(deps.uid, id, { name: n, args: a, summary, chatId: deps.chatId });
      return { status: "approval", message: "Repaired. This action needs your OK before it runs.", steps, approval: { repairId: id, summary } };
    }
    if (r.ok) return { status: "fixed", message: "Fixed. The step now works.", steps, result: excerpt(r.text, 1200) };
    lastText = r.text; name = n; args = a;
    return null;
  };

  // 1) the deterministic repairs
  const norm = normalizeArgs(args, lastText);
  if (norm.changes.length) {
    const r = await attempt(name, norm.args, `cleaned the arguments (${norm.changes.join(", ")})`);
    if (r) return done(r, "fixed", norm.changes.join(", "));
  }
  const plain = await attempt(name, f.args, "ran it again");
  if (plain) return done(plain, "fixed", "plain retry worked (it was a temporary problem)");

  // 2) the model reads the error and proposes a repair
  if (!deps.ask) {
    steps.push("no AI key available for a deeper repair");
    return done({ status: "gave_up", message: `${diagnose(lastText).summary} I could not repair it automatically. Add an AI key in Settings so the repair agent can think about it, or rephrase the task.`, steps }, "failed");
  }
  const names = deps.names();
  const near = names.filter((n) => n.split(".")[0] === name.split(".")[0]).slice(0, 40);
  const history: string[] = [];
  for (let round = 0; round < 3; round++) {
    const user = [
      `Tool: ${name}`, spec ? `Parameters: ${spec.params}\nDescription: ${spec.description.slice(0, 300)}` : "Parameters: unknown",
      `Arguments used: ${excerpt(JSON.stringify(args), 800)}`, `Error: ${excerpt(lastText, 900)}`,
      near.length ? `Other tools of the same family: ${near.join(", ")}` : "",
      history.length ? `Already tried (do not repeat):\n- ${history.join("\n- ")}` : "",
    ].filter(Boolean).join("\n");
    let plan: AiPlan | null;
    try { plan = parseAiPlan(await deps.ask(AI_SYSTEM, user)); } catch { plan = null; }
    if (!plan) { steps.push("the repair model gave no usable answer"); break; }
    steps.push(`model: ${plan.diagnosis || plan.action}`);
    if (plan.action === "ask_owner") return done({ status: "needs_you", message: plan.ask || plan.diagnosis || "I need one detail from you to finish this.", steps }, "failed");
    if (plan.action === "give_up") break;
    const target = plan.action === "other_tool" ? plan.tool : name;
    const sp = deps.spec(target);
    if (!sp) { history.push(`tool "${target}" does not exist`); continue; }
    const checked = checkArgs(paramsToSchema(sp.params), plan.args);
    if (checked.errors.length) { history.push(`arguments rejected: ${checked.errors.join("; ")}`); lastText = `Arguments rejected: ${checked.errors.join("; ")}`; continue; }
    history.push(`${target} ${excerpt(JSON.stringify(checked.args), 160)}`);
    const r = await attempt(target, checked.args, `${plan.action === "other_tool" ? "switched to " + target : "retried with corrected arguments"}`);
    if (r) return done(r, "fixed", plan.diagnosis);
  }
  return done({ status: "gave_up", message: `${diagnose(lastText).summary} I tried ${steps.length} repairs and none worked, so I stopped instead of guessing. The details are saved for you.`, steps }, "failed");
}

/** What a finished-with-error run tells the agent when the owner presses Fix it: a brief that sends it down another route. */
export function repairBrief(o: { errorText: string; failedTools: Array<{ name: string; text: string }>; task?: string }): string {
  const d = diagnose(o.errorText || o.failedTools.map((t) => t.text).join(" "));
  const lines = o.failedTools.slice(-3).map((t) => `- ${t.name}: ${scrub(t.text, 200)}`);
  return [
    "Auto-repair: my last attempt did not finish.",
    `What went wrong: ${d.summary} (${d.category}).`,
    lines.length ? `Failed steps:\n${lines.join("\n")}` : "",
    `Hint: ${d.hint}`,
    "Continue the same job now. Do not repeat the failing call unchanged: fix the arguments, use another tool or route, and finish. If only the owner can fix something, say exactly what.",
    o.task ? `The job: ${o.task.slice(0, 400)}` : "",
  ].filter(Boolean).join("\n");
}
