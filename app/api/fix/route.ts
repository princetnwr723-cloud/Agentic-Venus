import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { readBody, requestStatus, RequestError, publicError } from "@/lib/request";
import { audit } from "@/lib/audit";
import { buildCatalog, callTool } from "@/lib/tools/registry";
import { makeCtx, resolveConnectorsSafe } from "@/lib/tools/connectors";
import { appBaseUrl } from "@/lib/voice-server";
import { callProvider } from "@/lib/ai-providers-server";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { kick, store } from "@/lib/agent/worker";
import { latchReason } from "@/lib/agent/latch-server";
import { parseLooseJson } from "@/lib/agent/tool-repair";
import { diagnose, retryAfterOf, backoff, scrub } from "@/lib/autorepair/core";
import { fixTool, repairBrief, type FixDeps, type FixOutput } from "@/lib/autorepair/fixer";
import { ledger } from "@/lib/autorepair/server";
import { assertPaidAccess } from "@/lib/paid-access-server";

// The "Fix it" button talks to this route. POST { action: "fix" | "approve" | "stats", ... }.
export const runtime = "nodejs";
export const maxDuration = 60;

const PROVIDER_IDS = new Set<string>(PROVIDERS.map((p) => p.id));
const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const newId = () => "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clean = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (typeof val === "string") out[k] = val;
  return out;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The tools of this chat, ready to run (connectors come from the server's copy, never from the browser). */
async function toolEnv(uid: string, chatId: string, req: Request, model?: { provider: string; model: string }) {
  const chatRef = getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);
  const stored = clean(((await chatRef.get()).data() as { connectors?: unknown } | undefined)?.connectors);
  const { connectors } = await resolveConnectorsSafe(uid, stored);
  let baseUrl: string | undefined;
  try { baseUrl = appBaseUrl(req); } catch { baseUrl = undefined; }
  const ctx = makeCtx(uid, chatId, { baseUrl, origin: new URL(req.url).origin, ...(model ? { model } : {}) });
  const cat = await buildCatalog(connectors, ctx);
  return { connectors, ctx, specs: new Map(cat.specs.map((s) => [s.name, s])) };
}

function askFor(body: Record<string, any>): FixDeps["ask"] | undefined {
  const provider = str(body.provider, 40), model = str(body.model, 120), apiKey = typeof body.apiKey === "string" ? body.apiKey : "";
  if (!PROVIDER_IDS.has(provider) || !model || !apiKey || apiKey.startsWith("vault:")) return undefined;
  return (system, user) => callProvider({ provider: provider as ProviderId, apiKey, model, maxTokens: 900, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
}

async function fixToolCall(uid: string, chatId: string, req: Request, body: Record<string, any>, f: { name: string; args: Record<string, unknown>; text: string }): Promise<FixOutput> {
  if (!chatId) throw new RequestError("chatId is required.", 400);
  const env = await toolEnv(uid, chatId, req, PROVIDER_IDS.has(str(body.provider, 40)) ? { provider: str(body.provider, 40), model: str(body.model, 120) } : undefined);
  const deps: FixDeps = {
    uid, chatId, newId, ask: askFor(body), ledger: ledger(),
    runTool: (name, args, approved) => callTool(env.connectors, name, args, approved, { ctx: env.ctx }),
    spec: (n) => env.specs.get(n),
    names: () => [...env.specs.keys()],
  };
  return fixTool(f, deps);
}

type Ev = { t: number; kind: string; text: string; data?: Record<string, unknown> };

/** Run / chat failure: wake a paused run, or re-run the step that failed, or send the agent down another route with a brief. */
async function fixRun(uid: string, chatId: string, runId: string, req: Request, body: Record<string, any>): Promise<FixOutput> {
  const S = store();
  const runs = await S.listRuns(uid, 30);
  const run = runId ? runs.find((r) => r.id === runId) ?? (await S.getRun(uid, runId)) : runs.find((r) => r.chatId === chatId);
  if (!run) return { status: "resend", message: "I could not find the failed run, so I will send the task again.", steps: ["no saved run: resending the task"], followUp: "" };
  const steps: string[] = [];
  const origin = run.origin || new URL(req.url).origin;

  // a run held by a limit: wake it (the same rule as the open chat's own nudge)
  if (run.status === "budget") {
    const l = await latchReason(uid);
    if (l) return { status: "needs_you", message: l.text || "The provider is limiting requests. The task continues by itself when the limit resets.", steps: ["waiting for a limit to reset"], action: { kind: "wait", label: "Wait a little" } };
    if (run.error?.code !== "cost") {
      await S.patchRun(uid, run.id, { status: "queued", error: null, resumeAt: null, stopRequested: false });
      await S.setQueue(uid, run.id, "run", Date.now() + 90_000);
      kick(uid, run.id, run.chatId, origin);
      return { status: "fixed", message: "I woke the task up. It continues now.", steps: ["woke the paused task"] };
    }
  }
  if (run.status === "queued" || run.status === "running") {
    if (!(run.lease && run.lease.until > Date.now()) && Date.now() - run.updatedAt > 20_000) {
      await S.setQueue(uid, run.id, "run", Date.now() + 90_000);
      kick(uid, run.id, run.chatId, origin);
      return { status: "fixed", message: "The task had stopped moving. I started it again.", steps: ["restarted a stuck task"] };
    }
    return { status: "fixed", message: "The task is still working. Nothing is broken.", steps: [] };
  }

  // what failed inside the run
  const snap = await getAdminDb().collection("users").doc(uid).collection("runs").doc(run.id).collection("events").orderBy("t", "desc").limit(80).get();
  const events = (snap.docs.map((d) => d.data() as Ev)).reverse();
  const failedAt = [...events].map((e, i) => ({ e, i })).filter(({ e }) => e.kind === "result" && e.data?.ok === false).pop();
  const failedTools: Array<{ name: string; text: string }> = events.filter((e) => e.kind === "result" && e.data?.ok === false).map((e) => ({ name: String(e.data?.name ?? "tool"), text: e.text }));
  const errorText = run.error?.message || events.filter((e) => e.kind === "error").pop()?.text || "";

  // an error that only the owner can fix (key, credit, login) is said plainly
  const d = diagnose(errorText || failedTools.map((t) => t.text).join(" "));
  if ((run.status === "error" || run.status === "stopped") && d.userAction && ["add_key", "add_credit", "reconnect"].includes(d.userAction.kind)) {
    return { status: "needs_you", message: `${d.summary} ${d.userAction.label}, then press Fix it again.`, steps: [`diagnosed: ${d.category}`], action: { kind: d.userAction.kind as "reconnect", label: d.userAction.label }, diagnosis: d.summary };
  }

  // the failed step is re-run right now when its arguments were saved whole
  if (failedAt) {
    const tool = [...events.slice(0, failedAt.i)].reverse().find((e) => e.kind === "tool" && e.data?.name === failedAt.e.data?.name);
    const parsed = typeof tool?.data?.args === "string" && !/\[… \d+ characters cut/.test(tool.data.args) ? parseLooseJson(tool.data.args) : { ok: false as const };
    if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
      const out = await fixToolCall(uid, run.chatId, req, body, { name: String(failedAt.e.data?.name), args: parsed.value as Record<string, unknown>, text: failedAt.e.text });
      steps.push(...out.steps);
      if (out.status === "fixed") {
        return { status: "resend", message: "I repaired the failing step. The agent continues with its result.", steps, followUp: `Auto-repair: the step "${failedAt.e.data?.name}" failed before, and I repaired and re-ran it. Its result:\n${scrub(out.result ?? "", 1500)}\n\nContinue the same job with this result and finish it.\nThe job: ${run.task.slice(0, 400)}` };
      }
      if (out.status === "approval" || out.status === "needs_you") return out;
      steps.push("the step could not be repaired alone: sending the agent down another route");
    }
  }
  return { status: "resend", message: "I gave the agent a repair brief with a different route. It continues the job.", steps, diagnosis: d.summary, followUp: repairBrief({ errorText, failedTools, task: run.task }) };
}

function fixOutside(kind: string, body: Record<string, any>): FixOutput {
  if (kind === "http") {
    const h = obj(body.http);
    const text = `${str(h.status, 8)} ${str(h.text, 600)}`;
    const d = diagnose(text);
    if (d.category === "auth") return { status: "client", message: "Your session may have expired. I am refreshing it and trying again.", steps: ["diagnosed: login expired"], action: { kind: "refresh_session" }, diagnosis: d.summary };
    if (d.category === "chunk") return { status: "client", message: d.summary, steps: [], action: { kind: "reload" }, diagnosis: d.summary };
    if (d.transient) return { status: "client", message: `${d.summary} I will try again in a moment.`, steps: [`diagnosed: ${d.category}`], action: { kind: "retry_request", afterMs: backoff(1, retryAfterOf(text)) }, diagnosis: d.summary };
    if (d.userAction && ["reconnect", "add_credit", "add_key"].includes(d.userAction.kind)) return { status: "needs_you", message: `${d.summary} ${d.userAction.label}.`, steps: [`diagnosed: ${d.category}`], action: { kind: d.userAction.kind as "reconnect", label: d.userAction.label }, diagnosis: d.summary };
    return { status: "gave_up", message: `${d.summary} This one needs a code change on the server. The error details are saved so it can be fixed.`, steps: [`diagnosed: ${d.category}`], diagnosis: d.summary };
  }
  // render: a crashed screen
  const r = obj(body.render);
  const d = diagnose(`${str(r.message, 300)} ${str(r.stack, 300)}`);
  return d.category === "chunk"
    ? { status: "client", message: "A part of the app was out of date. Reloading the latest version.", steps: ["diagnosed: stale app files"], action: { kind: "reload" }, diagnosis: d.summary }
    : { status: "client", message: "I cleared the temporary data this screen uses and reopened it.", steps: ["cleared temporary data"], action: { kind: "clear_cache" }, diagnosis: d.summary };
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "");

    if (action === "stats") return NextResponse.json({ ok: true, stats: await ledger().stats(uid) });
    await assertPaidAccess(uid); // trial-only: repair runs need a plan/trial (stats stay readable)

    if (action === "approve") {
      const p = await ledger().takeProposal(uid, str(body.repairId, 60));
      if (!p) throw new RequestError("This repair expired or was already used. Press Fix it again.", 410);
      const env = await toolEnv(uid, p.chatId, req);
      const r = await callTool(env.connectors, p.name, p.args, true, { ctx: env.ctx });
      await audit(uid, { kind: "tool_write", chatId: p.chatId, text: `${p.name} ${scrub(JSON.stringify(p.args), 220)} approved=true via=fix-it` }).catch(() => undefined);
      await ledger().bump(uid, "approved_" + p.name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60), { kind: "tool", where: p.name, category: "approved", text: r.text, outcome: r.ok ? "fixed" : "failed" }).catch(() => undefined);
      return NextResponse.json({ ok: r.ok, status: r.ok ? "fixed" : "gave_up", message: r.ok ? "Done. The repaired action ran." : "The action still failed.", result: scrub(r.text, 1200) });
    }

    if (action !== "fix") throw new RequestError("Unknown action.", 400);
    const kind = str(body.kind, 20);
    const chatId = str(body.chatId, 200);
    let out: FixOutput;
    if (kind === "tool") {
      const t = obj(body.tool);
      out = await fixToolCall(uid, chatId, req, body, { name: str(t.name, 120), args: obj(t.args), text: str(t.text, 4000) });
    } else if (kind === "run" || kind === "chat") {
      out = await fixRun(uid, chatId, str(obj(body.run).runId, 40), req, body);
      if (out.status !== "resend" && out.status !== "fixed") await ledger().bump(uid, "run_" + str(out.diagnosis, 20).replace(/[^A-Za-z0-9]/g, "_"), { kind: "run", where: "run", category: "run", text: publicError(out), outcome: "failed" }).catch(() => undefined);
    } else if (kind === "http" || kind === "render") {
      out = fixOutside(kind, body);
    } else throw new RequestError("Unknown failure kind.", 400);
    return NextResponse.json({ ok: out.status !== "gave_up", ...out });
  } catch (err) {
    return NextResponse.json({ ok: false, status: "gave_up", message: publicError(err, "The repair request failed."), steps: [] }, { status: requestStatus(err) });
  }
}
