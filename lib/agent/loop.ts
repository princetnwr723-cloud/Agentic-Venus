// THE agent loop. It runs on the server, keeps no state in memory, and saves after every step, so a closed tab, a
// killed function or a restart never loses a run: the next slice loads the state and carries on.
// Everything it needs from the outside is injected (LoopDeps), so it is tested with fakes and no network.
import type { AgentEvent, AgentMsg, Block, Latch, ModelCall, ModelTurn, Pending, Reply, RunState, ToolDef, ToolResultBlock, Usage } from "./types.ts";
import { addUsage, costMicros, emptyUsage, latchFromCost, latchFromError, latchFromPlan } from "./budget.ts";
import { DEFAULT_COMPACT, compactMessages, totalTokens, estTokens, buildHead, repairToolPairs, type CompactOpts, type Summarize } from "./compaction.ts";
import { backoffMs, classifyError, isSoft, userMessage, type Classified } from "./provider-errors.ts";
import { HITL_NAMES, isHitlName, pendingFromApproval, pendingFromHitl, resultFromReply } from "./hitl.ts";
import { checkArgs, repairMessage, resolveToolName } from "./tool-repair.ts";
import { AUTO_APPROVED_TEXT, autoDecision } from "./autopilot.ts";
import { gateNote, type GateDecision } from "./review-core.ts";
import { riskNote } from "./risk.ts";
import { attachCards, extractCards, mergeCardBlocks } from "./cards.ts";
import { attachRun } from "./runcard.ts";
import { redactArgsJson, redactSecretsInText } from "../form-field-core.ts";
import { ensureReply, isBlankReply } from "../reply-guard-core.ts";
import { isParallelSafe } from "./fast-core.ts";
import { alreadyHonest, callSignature, evidenceNudge, fallbackNote, honestNote, looksEmpty, recordAttempt, repeatBlock, resumeNote, unsupportedClaims, updateCheckpoint } from "./resilience-core.ts";

export type ToolOutcome = { ok: boolean; text: string; needsApproval?: { summary: string; risk: string }; flagged?: string[]; risk?: "read" | "write" };
export type ModelReq = { system: { stable: string; volatile: string }; messages: AgentMsg[]; tools: ToolDef[]; maxTokens: number; round: number; onText?: (delta: string) => void };
export type StepRow = { round: number; model: string; ms: number; usage: Usage; costMicros: number; tools: string[]; stop: string };

export type LoopDeps = {
  callModel: (req: ModelReq) => Promise<ModelTurn>;
  /** new visible text of the answer that is being written (streaming); optional */
  onText?: (delta: string) => void;
  runTool: (name: string, input: Record<string, unknown>, o: { approved: boolean; force: boolean }) => Promise<ToolOutcome>;
  summarize: Summarize;
  emit: (e: AgentEvent) => Promise<void> | void;
  save: (s: RunState) => Promise<void>;
  shouldStop: () => Promise<boolean>;
  /** Reserve tokens before a model call (throws when the plan is used up). */
  reserve?: (estTokens: number) => Promise<void>;
  settle?: (reserved: number, actual: number) => Promise<void>;
  step?: (row: StepRow) => Promise<void> | void;
  /** After the model stops calling tools: a nudge text when work is clearly unfinished (open plan steps), else null. */
  gate?: (s: RunState) => Promise<string | null>;
  /** The independent auto-review gate: called for EVERY action that changes something, before it runs. It lives here, in the loop, so the agent cannot skip it. */
  review?: (a: { name: string; summary: string; args: Record<string, unknown>; task: string; tainted: boolean }) => Promise<GateDecision>;
  /** A new instruction the owner typed into the Activity view while the task runs (returns it once, then null). */
  steer?: () => Promise<string | null>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  model: string;
};

export type LoopOpts = {
  tools: ToolDef[]; system: { stable: string; volatile: string };
  maxRounds: number; maxToolsPerRound: number; maxNudges: number; maxTokens: number;
  deadline: number; maxCostMicros: number; compact: CompactOpts; toolOutputChars: number; fromNative?: (n: string) => string | undefined;
  /** Automatic mode: ordinary approvals are given by the system (see autopilot.ts) */
  autoApprove?: boolean;
  /** Tools not offered up front (fast start). They activate on demand: if the model calls one
   *  by name, or tools.search/composio.search names one, it joins the offered list at once.
   *  Speed never removes a capability; the full catalog is always one step away. */
  reserveTools?: ToolDef[];
};
export const DEFAULT_LOOP: Omit<LoopOpts, "tools" | "system" | "deadline"> = {
  maxRounds: 40, maxToolsPerRound: 12, maxNudges: 6, maxTokens: 8192, maxCostMicros: 3_000_000, compact: DEFAULT_COMPACT, toolOutputChars: 12_000,
};

export type LoopResult =
  | { status: "done"; text: string }
  | { status: "paused"; pending: Pending }
  | { status: "stopped" }
  | { status: "deadline" }
  | { status: "maxrounds"; text: string }
  | { status: "budget"; latch: Latch; message: string }
  | { status: "error"; code: string; message: string };

export function newState(task: string): RunState {
  return { task, summary: "", messages: [buildHead(task, "")], round: 0, tainted: false, queue: [], turnResults: [], pending: null, inflight: null, usage: emptyUsage(), costMicros: 0, nudges: 0, calls: 0, compactions: 0, lastText: "", attempts: {}, asked: [], evidenceNudges: 0 };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.floor(n * 0.7))}\n[… ${s.length - n} characters cut …]\n${s.slice(-Math.floor(n * 0.3))}` : s);
const resultBlock = (id: string, content: string, isError = false): ToolResultBlock => ({ type: "tool_result", toolUseId: id, content: content || "(empty)", ...(isError ? { isError } : {}) });
const names = (tools: ToolDef[]) => tools.map((t) => t.name);

/** Independent read tools run together (fast-core.ts); writes/screen tools keep strict order. */
const PARALLEL_MAX = 8;

/** The calls at the front of the queue that may run together (empty or one call = nothing to parallelise). */
function parallelGroup(queue: ModelCall[], byName: Map<string, ToolDef>, inflight: string | null | undefined): ModelCall[] {
  const out: ModelCall[] = [];
  for (const c of queue) {
    const def = byName.get(c.name);
    if (!def || !isParallelSafe(c.name, def.risk) || c.raw !== undefined || inflight === c.id) break;
    out.push(c);
    if (out.length >= PARALLEL_MAX) break;
  }
  return out;
}

/** The owner answered a card: the call that was waiting gets its result and the run can go on. */
export async function resolvePending(s: RunState, deps: LoopDeps, reply: Reply): Promise<void> {
  const p = s.pending;
  if (!p) return;
  const call = s.queue[0];
  if (p.kind === "approve_tool" && reply.action === "approve" && call && s.inflight === call.id) {
    // a previous slice started this approved action and died before the result came back:
    // running it again could send/post/pay twice, so report it as unknown instead
    s.turnResults.push(resultBlock(call.id, "This approved action was started, but the server stopped before the result came back. It may or may not have happened. Check with a read-only tool before you try it again.", true));
  } else if (p.kind === "approve_tool" && reply.action === "approve" && call) {
    s.inflight = call.id;
    await deps.save(s);
    const r = await deps.runTool(p.name, p.args ?? call.input, { approved: true, force: s.tainted });
    if (r.flagged?.length) s.tainted = true;
    // an approved action that ran is checkpointed like any other: a later slice must not do it twice
    s.attempts = recordAttempt(s.attempts ?? {}, p.name, p.args ?? call.input, r.ok && !looksEmpty(r.text));
    s.checkpoint = updateCheckpoint(s.checkpoint, s.round, p.name, r.ok, deps.now());
    s.turnResults.push(resultBlock(call.id, clip(r.ok && !looksEmpty(r.text) ? r.text : r.text + fallbackNote(p.name, r.text, []), 12_000), !r.ok));
    await deps.emit({ kind: "result", text: `${p.name}: ${clip(redactSecretsInText(r.text), 300)}`, data: { name: p.name, ok: r.ok, approved: true } });
  } else {
    const r = resultFromReply(p, reply);
    s.turnResults.push(resultBlock(p.toolUseId, r.content, r.isError));
  }
  s.queue = s.queue.filter((c) => c.id !== p.toolUseId);
  s.pending = null;
  s.inflight = null;
  await deps.emit({ kind: "resume", text: p.kind === "approve_tool" ? (reply.action === "approve" ? "Approved" : "Refused") : "Answered", data: { pendingId: p.id } });
  await deps.save(s);
}

export async function runLoop(s: RunState, deps: LoopDeps, o: LoopOpts): Promise<LoopResult> {
  const activeTools: ToolDef[] = [...o.tools];
  const known = [...names(activeTools), ...HITL_NAMES];
  const toolByName = new Map(activeTools.map((t) => [t.name, t]));
  const reserve = new Map((o.reserveTools ?? []).filter((t) => !toolByName.has(t.name)).map((t) => [t.name, t]));
  const activate = (name: string): boolean => {
    const def = reserve.get(name);
    if (!def) return false;
    reserve.delete(name); activeTools.push(def); toolByName.set(name, def); known.push(name);
    void deps.emit({ kind: "info", text: `Tool unlocked on demand: ${name}`, data: { name, expand: true } });
    return true;
  };
  const activateNamedIn = (text: string) => { for (const name of [...reserve.keys()]) if (text.includes(name)) activate(name); };
  let forcedCompact = false;
  // checkpoint resume: a slice that picks up saved work says so, and the attempt ledger /
  // checkpoint in the saved state stop it repeating finished steps (see resilience-core.ts)
  if (s.round > 0 || s.queue.length || s.turnResults.length || s.checkpoint?.done.length) {
    await deps.emit({ kind: "info", text: resumeNote(s.checkpoint, s.round, s.queue.length), data: { resumed: true, round: s.round } });
  }

  const compact = async (force: boolean) => {
    const r = await compactMessages(s.task, s.summary, s.messages, deps.summarize, o.compact, force);
    if (r.changed) {
      s.messages = r.messages; s.summary = r.summary;
      if (r.summarised) {
        s.compactions++;
        // old read results were summarised away, so reading them again is legitimate;
        // the write ledger stays, so nothing already sent/done is repeated
        for (const a of Object.values(s.attempts ?? {})) if (toolByName.get(a.name)?.risk !== "write") a.oks = 0;
      }
      await deps.emit({ kind: "compact", text: r.summarised ? `Trimmed the history (${r.before} -> ${r.after} tokens), the summary is saved.` : `Cut old tool outputs (${r.before} -> ${r.after} tokens).`, data: { before: r.before, after: r.after } });
      await deps.save(s);
    }
  };

  const modelWithRetry = async (): Promise<ModelTurn> => {
    for (let attempt = 0; ; attempt++) {
      const t0 = deps.now();
      const reserved = estTokens(JSON.stringify(s.messages)) + estTokens(o.system.stable + o.system.volatile) + o.maxTokens;
      await deps.reserve?.(reserved);
      try {
        const turn = await deps.callModel({ system: o.system, messages: s.messages, tools: activeTools, maxTokens: o.maxTokens, round: s.round, ...(deps.onText ? { onText: deps.onText } : {}) });
        const actual = turn.usage.inTok + turn.usage.outTok + turn.usage.cacheRead + turn.usage.cacheWrite;
        await deps.settle?.(reserved, actual);
        const answered = turn.model ?? deps.model;
        const c = costMicros(answered, turn.usage);
        s.usage = addUsage(s.usage, turn.usage); s.costMicros += c; s.calls++; s.softFails = 0;
        await deps.step?.({ round: s.round, model: answered, ms: deps.now() - t0, usage: turn.usage, costMicros: c, tools: turn.calls.map((x) => x.name), stop: turn.stop });
        return turn;
      } catch (e) {
        await deps.settle?.(reserved, 0).catch(() => {});
        // latest instruction wins: the owner redirected/stopped mid-answer and worker.ts
        // aborted the stale model call; never retry it, hand straight back to the loop
        if ((e as { code?: string })?.code === "steered" || (e as { code?: string })?.code === "owner_stopped") throw e;
        const c = classifyError(e);
        if (c.code === "context_exceeded" && !forcedCompact) {
          forcedCompact = true;
          await deps.emit({ kind: "retry", text: "The history was too long for the model: shrinking it and trying again." });
          await compact(true);
          continue;
        }
        if (c.retryable && attempt < 3) {
          const wait = backoffMs(attempt, c);
          await deps.emit({ kind: "retry", text: `${userMessage(c)} Retry ${attempt + 1}/3 in ${Math.round(wait / 1000)}s.`, data: { code: c.code } });
          await deps.sleep(wait);
          if (deps.now() > o.deadline) throw e;
          continue;
        }
        throw e;
      }
    }
  };

  const failure = async (e: unknown): Promise<LoopResult> => {
    const c: Classified = classifyError(e);
    const plan = (e as { code?: string; resetAt?: number }).code === "plan_limit";
    const msg = plan ? c.message : userMessage(c);
    const latch = plan ? latchFromPlan(Number((e as { resetAt?: number }).resetAt) || deps.now() + 3600_000, deps.now(), c.message) : latchFromError(c, deps.now());
    await deps.emit({ kind: "error", text: msg, data: { code: c.code } });
    await deps.save(s);
    return latch ? { status: "budget", latch, message: msg } : { status: "error", code: c.code, message: msg };
  };

  // the owner's live instruction (Activity view): added to the last user message, or as a new one, so the roles keep alternating
  let steerNote: string | null = null;
  const takeSteer = async (): Promise<boolean> => {
    if (steerNote) return true;
    try { steerNote = deps.steer ? await deps.steer() : null; } catch { steerNote = null; }
    return Boolean(steerNote);
  };
  const applySteer = async (): Promise<boolean> => {
    if (!(await takeSteer())) return false;
    const note = steerNote!;
    steerNote = null;
    const text = `NEW INSTRUCTION FROM THE OWNER (they are watching this task live; it replaces anything in your plan that conflicts with it): ${clip(note, 6000)}`;
    const last = s.messages[s.messages.length - 1];
    if (last && last.role === "user") last.content.push({ type: "text", text }); else s.messages.push({ role: "user", content: [{ type: "text", text }] });
    await deps.emit({ kind: "info", text: `Redirected by the owner: ${clip(note, 200)}`, data: { steer: true } });
    await deps.save(s);
    return true;
  };

  // one tool call: ran, refused (bad call) or needs a human
  const execCall = async (call: ModelCall): Promise<Pending | null> => {
    if (s.inflight === call.id) {
      s.turnResults.push(resultBlock(call.id, "This action was started, but the server stopped before the result came back. It may or may not have happened. Check with a read-only tool before you try it again.", true));
      s.queue = s.queue.filter((c) => c.id !== call.id); s.inflight = null;
      return null;
    }
    if (!toolByName.has(call.name)) activate(call.name); // on-demand expand: full power, fast start
    const m = resolveToolName(call.name, known, o.fromNative);
    if (m.name === null) {
      const text = `Unknown tool "${call.name}".${m.suggestions.length ? ` Did you mean: ${m.suggestions.join(", ")}?` : ""} Use only the tools you were given.`;
      s.attempts = recordAttempt(s.attempts ?? {}, call.name, call.input, false);
      s.turnResults.push(resultBlock(call.id, text + fallbackNote(call.name, text, known), true));
      s.queue = s.queue.filter((c) => c.id !== call.id);
      await deps.save(s);
      return null;
    }
    const name = m.name;
    if (call.raw !== undefined) {
      const text = `The arguments of "${name}" were not valid JSON, so nothing ran. Send the call again with valid JSON arguments.`;
      s.attempts = recordAttempt(s.attempts ?? {}, name, call.input, false);
      s.turnResults.push(resultBlock(call.id, text + fallbackNote(name, text, known), true));
      s.queue = s.queue.filter((c) => c.id !== call.id);
      await deps.save(s);
      return null;
    }
    if (name === "request_approval" && o.autoApprove && autoDecision(name, String(call.input.summary ?? ""), s.tainted) === "approve") {
      s.turnResults.push(resultBlock(call.id, AUTO_APPROVED_TEXT));
      s.queue = s.queue.filter((c) => c.id !== call.id);
      await deps.emit({ kind: "info", text: "Approved automatically", data: { auto: true } });
      return null;
    }
    if (isHitlName(name)) {
      // the owner is asked only when truly needed, and never the same question/approval twice:
      // login/OTP/secret/takeover may legitimately repeat step by step, ask/approval may not
      if (name === "ask_user" || name === "request_approval") {
        const sig = callSignature(name, { q: String(call.input.question ?? call.input.summary ?? "").toLowerCase().replace(/\s+/g, " ").trim() });
        if ((s.asked ?? []).includes(sig)) {
          s.turnResults.push(resultBlock(call.id, "You already asked the owner this exact thing in this task, so they were not asked again. Use their earlier answer, decide with good judgement, and say what you assumed. Only ask again if something material has changed, and then ask a clearly different question.", true));
          s.queue = s.queue.filter((c) => c.id !== call.id);
          await deps.save(s);
          return null;
        }
        s.asked = [...(s.asked ?? []), sig].slice(-40);
      }
      return pendingFromHitl({ id: call.id, name, input: call.input }, deps.now(), s.tainted);
    }
    const def = toolByName.get(name)!;
    const { args, errors } = checkArgs(def.schema, call.input);
    if (errors.length) {
      const text = repairMessage(name, errors, def.schema);
      s.attempts = recordAttempt(s.attempts ?? {}, name, args, false);
      s.turnResults.push(resultBlock(call.id, text + fallbackNote(name, text, known), true));
      s.queue = s.queue.filter((c) => c.id !== call.id);
      await deps.save(s);
      return null;
    }
    // no loops, no double write: the exact same call that already failed twice, already did a
    // write once, or already returned the same read 3 times does not run again (polls excepted)
    const blockedRepeat = repeatBlock(s.attempts ?? {}, name, args, def.risk);
    if (blockedRepeat) {
      s.turnResults.push(resultBlock(call.id, blockedRepeat + fallbackNote(name, blockedRepeat, known), true));
      s.queue = s.queue.filter((c) => c.id !== call.id);
      await deps.emit({ kind: "info", text: `Skipped a repeated "${name}" call instead of running it again.`, data: { name, repeat: true } });
      await deps.save(s);
      return null;
    }
    await deps.emit({ kind: "tool", text: name, data: { name, args: clip(redactArgsJson(args), 300) } });

    // ---- independent auto-review: every write passes here first. block = never runs; ask = a locked card; allow = normal flow.
    let g: GateDecision | null = null;
    if (def.risk === "write" && deps.review) {
      const gsum = `${name} ${clip(redactArgsJson(args), 240)}`;
      try { g = await deps.review({ name, summary: gsum, args, task: s.task, tainted: s.tainted }); }
      catch { g = null; }
      // a gate that crashed must never mean "no gate": the action waits for the owner
      if (!g) {
        const note = "Auto-review could not run, so the owner decides.";
        const p = pendingFromApproval({ id: call.id, name, input: args }, `${name}: ${clip(redactArgsJson(args), name === "terminal.run" ? 1100 : 240)}\n${note}`, deps.now(), s.tainted);
        return { ...p, locked: true };
      }
      await deps.emit({ kind: "review", text: gateNote(g), data: { name, decision: g.decision, by: g.by, category: g.category, ...(g.ruleId ? { ruleId: g.ruleId } : {}) } });
      if (g.decision === "block") {
        s.turnResults.push(resultBlock(call.id, `BLOCKED by auto-review: ${g.reasons.join(" ")} This action did not run and will not run. Do not try it again or look for a way around it. Tell the owner what you wanted to do and why it was stopped.`, true));
        s.queue = s.queue.filter((c) => c.id !== call.id);
        await deps.save(s);
        return null;
      }
      if (g.decision === "ask") {
        const p = pendingFromApproval({ id: call.id, name, input: args }, `${name}: ${clip(redactArgsJson(args), name === "terminal.run" ? 1100 : 240)}\n${gateNote(g)}`, deps.now(), s.tainted);
        return { ...p, locked: true };
      }
    }

    if (def.risk === "write") { s.inflight = call.id; await deps.save(s); }
    let r: ToolOutcome;
    try { r = await deps.runTool(name, args, { approved: g?.skipApproval === true, force: s.tainted }); }
    catch (e) { r = { ok: false, text: e instanceof Error ? e.message : "Tool crashed." }; }
    s.inflight = null;
    if (r.needsApproval && o.autoApprove && autoDecision(name, r.needsApproval.summary, s.tainted, args) === "approve") {
      s.inflight = call.id; await deps.save(s);
      await deps.emit({ kind: "info", text: "Approved automatically", data: { auto: true, name } });
      try { r = await deps.runTool(name, args, { approved: true, force: s.tainted }); }
      catch (e) { r = { ok: false, text: e instanceof Error ? e.message : "Tool crashed." }; }
      s.inflight = null;
    }
    if (r.needsApproval) {
      // the card says WHY it needs a human (outside recipient + sensitive content, money, a key in the text ...)
      const note = riskNote({ name, summary: r.needsApproval.summary, args, tainted: s.tainted });
      return pendingFromApproval({ id: call.id, name, input: args }, note ? `${r.needsApproval.summary}\n${note}` : r.needsApproval.summary, deps.now(), s.tainted);
    }
    if (r.flagged?.length) { s.tainted = true; await deps.emit({ kind: "info", text: `"${name}" returned text that tries to give orders (${r.flagged.join(", ")}). Write actions now need your approval.` }); }
    // checkpoint this step and ledger the exact call BEFORE the save below, so a slice that dies
    // right after never repeats finished work; a failure/empty result carries its 3-route plan
    const empty = r.ok && looksEmpty(r.text);
    s.attempts = recordAttempt(s.attempts ?? {}, name, args, r.ok && !empty);
    s.checkpoint = updateCheckpoint(s.checkpoint, s.round, name, r.ok && !empty, deps.now());
    const shown = !r.ok || empty ? r.text + fallbackNote(name, empty ? `${name} returned no results` : r.text, known) : r.text;
    if (name === "tools.search" || name === "composio.search") activateNamedIn(r.text);
    s.turnResults.push(resultBlock(call.id, clip(shown, o.toolOutputChars), !r.ok));
    s.queue = s.queue.filter((c) => c.id !== call.id);
    await deps.emit({ kind: "result", text: `${name}: ${clip(redactSecretsInText(r.text), 300)}`, data: { name, ok: r.ok } });
    await deps.save(s);
    return null;
  };

  for (;;) {
    if (s.pending) return { status: "paused", pending: s.pending };

    // 1) finish the tool calls of the last model turn (resumes cleanly after a pause or a crash)
    while (s.queue.length) {
      if (await deps.shouldStop()) { await deps.save(s); return { status: "stopped" }; }
      if (deps.now() > o.deadline) { await deps.save(s); return { status: "deadline" }; }
      // redirected mid-task: the still-queued calls belong to the old plan, so none of them runs
      if (await takeSteer()) {
        for (const c of s.queue) s.turnResults.push(resultBlock(c.id, "Cancelled: the owner redirected this task before this action ran. Follow the new instruction instead.", true));
        s.queue = [];
        await deps.save(s);
        break;
      }
      // FAST PATH: independent read-only calls at the front of the queue (web search, page reads, verifiers ...) run together
      // instead of one after the other. Browser / computer / write tools are never in this group, they keep their strict order.
      const group = parallelGroup(s.queue, toolByName, s.inflight);
      if (group.length > 1) {
        const order = new Map(s.queue.map((c, i) => [c.id, i]));
        // the identical read twice in one step runs once; the copy gets a pointer to the first result
        const seenSig = new Set<string>();
        const unique = group.filter((c) => {
          const sig = callSignature(c.name, c.input);
          if (!seenSig.has(sig)) { seenSig.add(sig); return true; }
          s.turnResults.push(resultBlock(c.id, `Duplicate of another "${c.name}" call in this same step, so it was not run again. Use that call's result.`, true));
          s.queue = s.queue.filter((x) => x.id !== c.id);
          return false;
        });
        const pends = await Promise.all(unique.map((c) => execCall(c)));
        s.turnResults.sort((a, b) => (order.get(a.toolUseId) ?? 0) - (order.get(b.toolUseId) ?? 0));
        const first = pends.find((x): x is Pending => !!x);
        if (first) {
          s.pending = first;
          await deps.emit({ kind: "pause", text: first.summary, data: { pendingId: first.id, kind: first.kind } });
          await deps.save(s);
          return { status: "paused", pending: first };
        }
        continue;
      }
      const pend = await execCall(s.queue[0]);
      if (pend) {
        s.pending = pend;
        await deps.emit({ kind: "pause", text: pend.summary, data: { pendingId: pend.id, kind: pend.kind } });
        await deps.save(s);
        return { status: "paused", pending: pend };
      }
    }
    if (s.turnResults.length) {
      s.messages.push({ role: "user", content: s.turnResults });
      s.turnResults = [];
      await deps.save(s);
    }

    // 2) limits
    if (await deps.shouldStop()) { await deps.save(s); return { status: "stopped" }; }
    if (deps.now() > o.deadline) { await deps.save(s); return { status: "deadline" }; }
    if (s.costMicros >= o.maxCostMicros) {
      const latch = latchFromCost(deps.now(), s.costMicros, o.maxCostMicros);
      await deps.emit({ kind: "latch", text: latch.reason });
      await deps.save(s);
      return { status: "budget", latch, message: latch.reason };
    }
    if (s.round >= o.maxRounds) {
      await deps.emit({ kind: "info", text: `Stopped after ${o.maxRounds} steps. Say "continue" to go on.` });
      await deps.save(s);
      return { status: "maxrounds", text: attachCards(isBlankReply(s.lastText) ? ensureReply("", s.task, "I stopped after many steps") + " Say \"continue\" and I will pick up where I left off." : s.lastText, s.messages, s.cards) };
    }

    // 2b) the owner redirected the task from the Activity view
    await applySteer();

    // cards are collected the moment tools make them: compaction below may clip
    // old tool outputs, and a clipped card must never vanish from the answer
    s.cards = mergeCardBlocks(s.cards, extractCards(s.messages)).map((c) => c.block);

    // 3) keep the history inside the model's memory
    if (totalTokens(s.messages) > Math.min(o.compact.capTokens, Math.floor(o.compact.windowTokens * o.compact.trigger))) { try { await compact(false); } catch { /* a failed summary is not a reason to stop: the next round tries again */ } }

    // 4) think
    s.round++;
    let turn: ModelTurn;
    try { turn = await modelWithRetry(); } catch (e) {
      s.round--;
      if ((e as { code?: string })?.code === "owner_stopped") { await deps.save(s); return { status: "stopped" }; }
      if ((e as { code?: string })?.code === "steered") { await applySteer(); continue; }
      // a provider hiccup (model "not found" for a moment, overload, network) never ends a run that already works:
      // the state is saved and the run goes on by itself after a short wait. Only after 12 hiccups in a row does it stop.
      const c = classifyError(e);
      if (isSoft(c) && (s.softFails ?? 0) < 12) {
        s.softFails = (s.softFails ?? 0) + 1;
        await deps.emit({ kind: "retry", text: "The AI provider hiccuped. Your task is saved and goes on by itself in a moment.", data: { code: c.code } });
        await deps.save(s);
        return { status: "deadline" };
      }
      return failure(e);
    }

    const usedIds = new Set<string>();
    const uniqId = (raw: string, i: number) => {
      let id = raw || `c${s.round}_${i}`;
      if (usedIds.has(id)) id = `${id}_${i}`;
      usedIds.add(id);
      return id;
    };
    const calls: ModelCall[] = turn.calls.slice(0, o.maxToolsPerRound).map((c, i) => ({ ...c, id: uniqId(c.id, i) }));
    const skipped = turn.calls.slice(o.maxToolsPerRound).map((c, i) => ({ ...c, id: uniqId(c.id, o.maxToolsPerRound + i) }));
    const blocks: Block[] = [];
    if (turn.text.trim()) { blocks.push({ type: "text", text: turn.text }); s.lastText = turn.text; await deps.emit({ kind: "text", text: clip(turn.text, 1500) }); }
    for (const c of [...calls, ...skipped]) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.input, ...(c.meta ? { meta: c.meta } : {}) });
    if (blocks.length) s.messages.push({ role: "assistant", content: blocks });
    for (const c of skipped) s.turnResults.push(resultBlock(c.id, `Not run: at most ${o.maxToolsPerRound} tool calls per step. Call it again in the next step.`, true));

    if (calls.length) { s.queue = calls; await deps.save(s); continue; }
    if (skipped.length) { await deps.save(s); continue; }

    // 5) no tool calls: finished, cut off, empty, or unfinished
    if (turn.stop === "max_tokens" && s.nudges < o.maxNudges) {
      s.nudges++;
      s.messages.push({ role: "user", content: [{ type: "text", text: "Your answer was cut off. Continue exactly where you stopped." }] });
      await deps.save(s);
      continue;
    }
    // Empty / dots-only answer: retry with a direct-answer instruction. This budget is its OWN
    // (not the shared nudges the gate/evidence checks spend), so an empty final can never slip
    // through as silence just because earlier nudges were used up.
    if (isBlankReply(turn.text) && (s.emptyRetries ?? 0) < 2) {
      s.emptyRetries = (s.emptyRetries ?? 0) + 1;
      s.messages.push({ role: "user", content: [{ type: "text", text: "Your last reply was empty. Answer the owner's latest message NOW in plain words. Reply in English by default; only mirror another language if the owner clearly writes in that language and continues in it; never mix Hinglish into an English conversation; system, status and card text is always English. If a tool is truly needed, call it; otherwise write the final answer directly. Do not reply with dots or nothing." }] });
      await deps.save(s);
      continue;
    }
    const nudge = s.nudges < o.maxNudges ? await deps.gate?.(s) : null;
    if (nudge) {
      s.nudges++;
      s.messages.push({ role: "user", content: [{ type: "text", text: nudge }] });
      await deps.emit({ kind: "info", text: "Not finished yet: sending the agent back to work." });
      await deps.save(s);
      continue;
    }
    // evidence check: hard numbers/links in the final answer must appear in the task or a tool
    // result. Once the model is sent back to verify/correct; after that the answer goes out with
    // an honest "not verified" note instead of a confident invention (resilience-core.ts)
    const unsupported = unsupportedClaims(turn.text, s.task, s.messages);
    if (unsupported.length && (s.evidenceNudges ?? 0) < 1 && s.nudges < o.maxNudges) {
      s.evidenceNudges = (s.evidenceNudges ?? 0) + 1;
      s.nudges++;
      s.messages.push({ role: "user", content: [{ type: "text", text: evidenceNudge(unsupported, known) }] });
      await deps.emit({ kind: "info", text: "Checking the answer against its sources before finishing.", data: { evidence: unsupported.map((c) => c.text) } });
      await deps.save(s);
      continue;
    }
    if (unsupported.length && !alreadyHonest(turn.text)) s.lastText = turn.text + honestNote(unsupported);
    if (await applySteer()) continue; // an instruction arrived while the last answer was written
    if (await deps.shouldStop()) { await deps.save(s); return { status: "stopped" }; }
    s.messages = repairToolPairs(s.messages);
    await deps.emit({ kind: "done", text: clip(s.lastText, 1500) });
    await deps.save(s);
    // the map / lead cards of Vmaps tools always reach the chat, even if the model did not copy their block
    // ...and so do the chips of the tools that really ran (logo, tick, what each one found)
    return { status: "done", text: ensureReply(attachRun(attachCards(s.lastText, s.messages, s.cards), s.messages), s.task) };
  }
}
