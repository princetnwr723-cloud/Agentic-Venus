// Server side of the plan engine. The official CLI runs ONLY inside the signed-in
// user's own isolated cloud computer (their E2B sandbox, their HOME). Plan
// credentials are never pooled, never logged, never sent to another user.
import { getAdminDb } from "@/lib/firebase-admin";
import { vaultGet, vaultPut, vaultDelete } from "@/lib/vault";
import { e2bKeyOfUser } from "@/lib/e2b-key-server";
import { connect, createSandbox, exec, shellStart, shellCheck } from "@/lib/e2b-server";
import { finalText, parsePlanOutput, planRunCommand, scrubPlanOutput, type PlanEngine, type PlanEvent } from "@/lib/plan-engine-core";

const userRef = (uid: string) => getAdminDb().collection("users").doc(uid);

export async function planStatus(uid: string) {
  const [claude, data] = await Promise.all([
    vaultGet(uid, "provider.claudeplan").catch(() => null),
    userRef(uid).get().then((s) => s.data() as Record<string, any> | undefined).catch(() => undefined),
  ]);
  return {
    claudePlan: Boolean(claude),
    chatgptPlan: Boolean(data?.planEngine?.codexConnected),
    sandboxId: (data?.planEngine?.sandboxId as string) ?? null,
  };
}

/** Save the user's own Claude setup-token (from `claude setup-token`) encrypted in their vault. */
export async function connectClaudePlan(uid: string, token: string) {
  await vaultPut(uid, "provider.claudeplan", token.trim());
  return { ok: true };
}
export async function disconnectPlan(uid: string, engine: PlanEngine) {
  if (engine === "claude-plan") await vaultDelete(uid, "provider.claudeplan").catch(() => {});
  else await userRef(uid).set({ planEngine: { codexConnected: false } }, { merge: true }).catch(() => {});
  return { ok: true };
}

async function userSandbox(uid: string): Promise<{ e2bKey: string; sandboxId: string }> {
  const e2bKey = await e2bKeyOfUser(uid);
  if (!e2bKey) throw new Error("Plan coworkers run on your cloud computer. Add your free E2B key in Settings, or use a paid plan where the computer is included.");
  const data = (await userRef(uid).get()).data() as Record<string, any> | undefined;
  const existing = data?.planEngine?.sandboxId as string | undefined;
  if (existing) {
    try { const sb = await connect(e2bKey, existing); await exec(sb, "echo ok", 10_000); return { e2bKey, sandboxId: existing }; }
    catch { /* gone: create a fresh one below */ }
  }
  const created = await createSandbox(e2bKey, { provision: false });
  await userRef(uid).set({ planEngine: { sandboxId: created.sandboxId } }, { merge: true });
  return { e2bKey, sandboxId: created.sandboxId };
}

/** Start Codex device sign-in inside the user's computer; returns the URL + code to approve. */
export async function startCodexSignIn(uid: string) {
  const { e2bKey, sandboxId } = await userSandbox(uid);
  const cmd = [
    "export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:$PATH\"",
    "command -v codex >/dev/null 2>&1 || npm install -g @openai/codex >/dev/null 2>&1",
    "timeout 600 codex login --device-auth",
  ].join("\n");
  const r = await shellStart(e2bKey, sandboxId, cmd, 25_000);
  const out = scrubPlanOutput(r.output);
  const url = out.match(/https:\/\/[^\s]+/)?.[0] ?? "";
  const code = out.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,}\b/)?.[0] ?? "";
  return { jobId: r.jobId, url, code, output: out.slice(0, 600) };
}

export async function finishCodexSignIn(uid: string, jobId: string) {
  const { e2bKey, sandboxId } = await userSandbox(uid);
  const r = await shellCheck(e2bKey, sandboxId, jobId, 25_000);
  if (!r.done) return { connected: false, waiting: true };
  const sb = await connect(e2bKey, sandboxId);
  const st = await exec(sb, "export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:$PATH\"; codex login status 2>&1 | head -c 300", 20_000).catch(() => null);
  const connected = Boolean(st && /logged in|chatgpt/i.test(st.stdout) && !/not logged/i.test(st.stdout));
  if (connected) await userRef(uid).set({ planEngine: { codexConnected: true } }, { merge: true });
  return { connected, waiting: false, detail: scrubPlanOutput(st?.stdout ?? r.output).slice(0, 300) };
}

export type PlanRunResult = { text: string; events: PlanEvent[]; sessionId?: string };

/** Run one coworker command on the user's plan. Streams events via onEvent as they arrive. */
export async function runPlanCommand(
  uid: string,
  engine: PlanEngine,
  prompt: string,
  opts: { model?: string; sessionId?: string; onEvent?: (e: PlanEvent) => void; timeoutMs?: number } = {}
): Promise<PlanRunResult> {
  const { e2bKey, sandboxId } = await userSandbox(uid);
  const sb = await connect(e2bKey, sandboxId);
  const b64 = Buffer.from(prompt.slice(0, 24_000), "utf8").toString("base64");
  await exec(sb, `echo ${b64} | base64 -d > /tmp/venus-plan-prompt.txt && chmod 600 /tmp/venus-plan-prompt.txt`, 15_000);

  let envLine = "";
  if (engine === "claude-plan") {
    const token = await vaultGet(uid, "provider.claudeplan").catch(() => null);
    if (!token) throw new Error("Claude plan is not connected yet. Connect it in Settings → AI providers → Claude plan.");
    // Token goes into a 0600 file inside the user's own computer and is read into env there.
    // It is never printed, logged, or returned to the browser.
    const tb64 = Buffer.from(token, "utf8").toString("base64");
    await exec(sb, `umask 077; echo ${tb64} | base64 -d > /tmp/.venus-claude-token`, 15_000);
    envLine = "export CLAUDE_CODE_OAUTH_TOKEN=\"$(cat /tmp/.venus-claude-token)\"; unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN; ";
  }

  const cmd = envLine + planRunCommand(engine, opts) + "; rm -f /tmp/.venus-claude-token /tmp/venus-plan-prompt.txt";
  const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
  let r = await shellStart(e2bKey, sandboxId, cmd, 28_000);
  const seen = new Set<string>();
  const emitNew = (raw: string) => {
    for (const e of parsePlanOutput(engine, raw)) {
      const k = JSON.stringify(e);
      if (!seen.has(k)) { seen.add(k); opts.onEvent?.(e); }
    }
  };
  emitNew(r.output);
  while (!r.done && Date.now() < deadline) {
    r = await shellCheck(e2bKey, sandboxId, r.jobId, 28_000);
    emitNew(r.output);
  }
  if (!r.done) throw new Error("Your plan coworker is taking too long and was stopped. Try a smaller task.");
  const events = parsePlanOutput(engine, r.output);
  const err = events.find((e) => e.kind === "error") as Extract<PlanEvent, { kind: "error" }> | undefined;
  const text = finalText(events);
  if (err && !text) throw new Error(scrubPlanOutput(err.text));
  if (!text) throw new Error(scrubPlanOutput(r.output).slice(-400) || "The plan engine returned no answer.");
  const sessionId = [...events].reverse().find((e) => e.kind === "done" && e.sessionId)?.kind === "done"
    ? ([...events].reverse().find((e) => e.kind === "done" && e.sessionId) as { sessionId?: string }).sessionId
    : undefined;
  return { text, events, sessionId };
}
