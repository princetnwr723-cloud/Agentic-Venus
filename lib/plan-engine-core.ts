// Plan engine (Rerun-style): coworkers run through the OFFICIAL Claude Code / Codex CLI
// inside the user's OWN isolated cloud computer, signed in with the user's own plan.
// Pure code: event parsing, connect state machine, fallback choice, scrubbing, commands.

export type PlanEngine = "claude-plan" | "chatgpt-plan";
export type PlanEvent =
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string; detail?: string }
  | { kind: "done"; text: string; sessionId?: string }
  | { kind: "error"; text: string; limit?: boolean };

export const PLAN_ENGINES: Record<PlanEngine, { label: string; plan: string; cli: string; install: string }> = {
  "claude-plan": { label: "Claude plan", plan: "Claude Pro or Max", cli: "claude", install: "npm install -g @anthropic-ai/claude-code" },
  "chatgpt-plan": { label: "ChatGPT plan", plan: "ChatGPT Plus or Pro", cli: "codex", install: "npm install -g @openai/codex" },
};

/** ChatGPT Go only includes light Codex in the desktop app; the CLI engine needs Plus or higher. */
export const GO_PLAN_NOTE = "ChatGPT Go includes only light Codex in the desktop app, so it cannot power coworkers here. ChatGPT Plus or Pro can.";

const SECRET_RE = /(sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|CLAUDE_CODE_OAUTH_TOKEN=\S+|Bearer\s+[A-Za-z0-9._-]{16,}|eyJ[A-Za-z0-9._-]{20,})/g;
export function scrubPlanOutput(s: string): string {
  return String(s ?? "").replace(SECRET_RE, "[hidden]");
}

export function isLimitError(text: string): boolean {
  return /(usage limit|rate.?limit|limit (reached|resets)|quota|too many requests|429|plan limit|out of credits)/i.test(text);
}
export function isAuthError(text: string): boolean {
  return /(not logged in|login required|unauthorized|401|invalid.*token|authentication|sign in)/i.test(text);
}

/** Parse one Claude Code stream-json line into chat events. Unknown lines are skipped, never fatal. */
export function parseClaudeLine(line: string): PlanEvent[] {
  let d: any; try { d = JSON.parse(line); } catch { return []; }
  const out: PlanEvent[] = [];
  if (d?.type === "assistant" && Array.isArray(d.message?.content)) {
    for (const b of d.message.content) {
      if (b?.type === "text" && b.text) out.push({ kind: "text", text: scrubPlanOutput(String(b.text)) });
      if (b?.type === "tool_use") out.push({ kind: "tool", name: String(b.name ?? "tool"), detail: scrubPlanOutput(JSON.stringify(b.input ?? {}).slice(0, 160)) });
    }
  }
  if (d?.type === "result") {
    const text = scrubPlanOutput(String(d.result ?? ""));
    if (d.is_error) out.push({ kind: "error", text: text || "Claude plan run failed.", limit: isLimitError(text) });
    else out.push({ kind: "done", text, sessionId: d.session_id ? String(d.session_id) : undefined });
  }
  return out;
}

/** Parse one Codex exec --json line into chat events. */
export function parseCodexLine(line: string): PlanEvent[] {
  let d: any; try { d = JSON.parse(line); } catch { return []; }
  const out: PlanEvent[] = [];
  const item = d?.item ?? d;
  if (d?.type === "item.completed" || d?.type === "item.started") {
    if (item?.type === "agent_message" && item.text) out.push({ kind: "text", text: scrubPlanOutput(String(item.text)) });
    if (item?.type === "command_execution") out.push({ kind: "tool", name: "terminal", detail: scrubPlanOutput(String(item.command ?? "").slice(0, 160)) });
    if (item?.type === "file_change") out.push({ kind: "tool", name: "files", detail: scrubPlanOutput(JSON.stringify(item.changes ?? []).slice(0, 160)) });
    if (item?.type === "mcp_tool_call") out.push({ kind: "tool", name: String(item.tool ?? "tool"), detail: scrubPlanOutput(JSON.stringify(item.arguments ?? {}).slice(0, 160)) });
  }
  if (d?.type === "turn.completed") out.push({ kind: "done", text: "" });
  if (d?.type === "turn.failed" || d?.type === "error") {
    const text = scrubPlanOutput(String(d.error?.message ?? d.message ?? "ChatGPT plan run failed."));
    out.push({ kind: "error", text, limit: isLimitError(text) });
  }
  if (d?.type === "thread.started" && d.thread_id) out.push({ kind: "done", text: "", sessionId: String(d.thread_id) });
  return out;
}

export function parsePlanOutput(engine: PlanEngine, raw: string): PlanEvent[] {
  const parse = engine === "claude-plan" ? parseClaudeLine : parseCodexLine;
  return String(raw ?? "").split("\n").flatMap((l) => parse(l.trim()));
}

/** Final answer text from events: done text wins, else joined text events. */
export function finalText(events: PlanEvent[]): string {
  const done = [...events].reverse().find((e) => e.kind === "done" && e.text);
  if (done && done.kind === "done") return done.text;
  return events.filter((e) => e.kind === "text").map((e) => (e as { text: string }).text).join("\n").trim();
}

export type ConnectStep = "idle" | "starting" | "awaiting-code" | "verifying" | "connected" | "error";
export function connectNext(step: ConnectStep, ev: "start" | "url" | "code" | "ok" | "fail" | "retry"): ConnectStep {
  if (ev === "retry") return "idle";
  if (ev === "fail") return "error";
  if (step === "idle" && ev === "start") return "starting";
  if (step === "starting" && ev === "url") return "awaiting-code";
  if (step === "awaiting-code" && ev === "code") return "verifying";
  if (step === "verifying" && ev === "ok") return "connected";
  return step;
}

/** Rerun-style backup: plan limit/auth failure falls to a saved API-key provider, never silent. */
export function chooseFallback<T extends { provider: string }>(errorText: string, backups: T[]): { use: T | null; reason: string } {
  if (!isLimitError(errorText) && !isAuthError(errorText)) return { use: null, reason: "not-a-plan-limit" };
  const b = backups.find((x) => !x.provider.endsWith("-plan")) ?? null;
  return { use: b, reason: b ? "plan-limit-backup" : "plan-limit-no-backup" };
}

export function looksLikeClaudeToken(v: string): boolean {
  const t = v.trim();
  return t.length >= 30 && !/\s/.test(t) && !t.startsWith("sk-ant-api");
}

/** Shell command run inside the user's computer. Prompt travels via a file, never as argv text. */
export function planRunCommand(engine: PlanEngine, opts: { model?: string; sessionId?: string }): string {
  const model = opts.model && /^[A-Za-z0-9._/-]{1,60}$/.test(opts.model) ? opts.model : "";
  if (engine === "claude-plan") {
    return [
      "export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:$PATH\"",
      "command -v claude >/dev/null 2>&1 || npm install -g @anthropic-ai/claude-code >/dev/null 2>&1",
      `claude -p --output-format stream-json --verbose --permission-mode acceptEdits ${model ? `--model ${model} ` : ""}${opts.sessionId && /^[A-Za-z0-9-]{8,64}$/.test(opts.sessionId) ? `--resume ${opts.sessionId} ` : ""}< /tmp/venus-plan-prompt.txt`,
    ].join("\n");
  }
  return [
    "export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:$PATH\"",
    "command -v codex >/dev/null 2>&1 || npm install -g @openai/codex >/dev/null 2>&1",
    `codex exec --json --sandbox workspace-write ${model ? `-m ${model} ` : ""}- < /tmp/venus-plan-prompt.txt`,
  ].join("\n");
}
