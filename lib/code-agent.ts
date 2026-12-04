import { addMemory, bumpSkillUse, brainPrompt, loadBrain, reflect, type Brain } from "@/lib/brain";
import { listChats, updateChatPc } from "@/lib/chats";
import { touch } from "@/lib/computers";
import { codeSystemPrompt, parseTools, type ToolCall } from "@/lib/code-prompts";
import {
  getActiveProjectId, isPristine, listCodeProjects, newCodeProject, projectIdFor, removeCodeProject, saveCodeProject, setActiveProject,
  watchCodeProject, type CodeLog, type CodeProject, type RunnerJob,
} from "@/lib/code-store";
import { runCodeViaRunner, RunnerStartError } from "@/lib/runner-client";
import type { ProviderId } from "@/lib/providers";

export type CodeEnv = {
  uid: string; token: () => Promise<string>; e2bKey: string;
  apiKeys: Partial<Record<ProviderId, string>>; provider: ProviderId; model: string;
  chatId: string; sandboxId?: string;
};
export type DiffLine = { t: "+" | "-" | " "; n?: number; text: string };
export type CodeEvent = {
  kind: "info" | "thought" | "tool" | "result" | "term" | "todo" | "error" | "checkpoint" | "done" | "user" | "diff";
  text: string; depth?: number; lines?: DiffLine[]; path?: string;
};
export type CodeHooks = {
  event: (e: CodeEvent) => void;
  ask: (q: string, options: string[]) => Promise<string>;
  cancelled: () => boolean;
};

type Msg = { role: "user" | "assistant"; content: string; image?: { mediaType: string; data: string } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function readJson(res: Response) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: `Server returned ${res.status}: ${text.slice(0, 200) || "(empty response)"}` }; }
}

export async function wsCall(env: CodeEnv, action: string, extra: Record<string, unknown> = {}) {
  const send = async (sandboxId?: string) => {
    const res = await fetch("/api/code/ws", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await env.token()) },
      body: JSON.stringify({ action, uid: env.uid, e2bKey: env.e2bKey, ...(sandboxId ? { sandboxId } : {}), ...extra }),
    });
    const data = await readJson(res);
    return { res, data };
  };

  const current = typeof extra.sandboxId === "string" ? extra.sandboxId : env.sandboxId;
  let { res, data } = await send(current);
  if (res.ok) {
    if (current) touch(current, env.e2bKey);
    return data;
  }

  const message = String(data?.error || "Workspace request failed.");
  // A deleted/expired E2B machine should not kill a long coding job. Create a fresh
  // machine, restore the durable workspace on the next ensure call, and retry once.
  if (/SANDBOX_GONE|expired|not found|does not exist/i.test(message)) {
    const create = await fetch("/api/e2b/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: env.e2bKey, uid: env.uid, recoveryPath: typeof extra.backupPath === "string" ? extra.backupPath : undefined }),
    });
    const created = await readJson(create);
    if (create.ok && created?.sandboxId) {
      const next = String(created.sandboxId);
      env.sandboxId = next;
      await updateChatPc(env.uid, env.chatId, next, false, { persistence: created.persistence, recoveryPath: typeof extra.backupPath === "string" ? extra.backupPath : undefined, recovery: true }).catch(() => {});
      ({ res, data } = await send(next));
      if (res.ok) { touch(next, env.e2bKey); return data; }
    }
  }
  throw new Error(message);
}

/** Venus Apps runs on its own computer (the dashboard passes it in as env.sandboxId). */
export async function resolveSandbox(env: CodeEnv): Promise<string> {
  if (env.sandboxId) return env.sandboxId;
  const c = (await listChats(env.uid)).find((x) => x.id === env.chatId);
  const id = (c as unknown as { computers?: Record<string, string> } | undefined)?.computers?.code ?? c?.pcSandboxId ?? undefined;
  if (!id) throw new Error("This chat has no coding computer yet. Ask for code in the chat and it starts automatically.");
  return id;
}

async function ensureCodeTools(env: CodeEnv, sid: string, hooks: CodeHooks): Promise<string> {
  const s = await wsCall(env, "status", { sandboxId: sid });
  const actual = env.sandboxId ?? sid;
  if (s.state === "ready") return actual;
  if (s.state !== "installing") {
    hooks.event({ kind: "info", text: "Installing coding tools on the computer (one time, a few minutes)…" });
    await wsCall(env, "setup", { sandboxId: env.sandboxId ?? sid });
  }
  for (let i = 0; i < 160; i++) {
    if (hooks.cancelled()) throw new Error("Stopped.");
    await sleep(5000);
    const t = await wsCall(env, "status", { sandboxId: env.sandboxId ?? sid });
    const last = String(t.log || "").split("\n").filter(Boolean).slice(-1)[0];
    if (last) hooks.event({ kind: "info", text: "⚙️ " + last.slice(0, 120) });
    if (t.state === "ready") return env.sandboxId ?? sid;
    if (t.state === "failed") throw new Error("Coding tools setup failed:\n" + String(t.log).slice(-500));
  }
  throw new Error("Coding tools setup timed out.");
}


// ---------- Projects: one chat can hold several named projects ----------

const NEW_PROJECT_HINT = /\b(new|another|separate|different|alag|naya|nayi|naye|doosra|dusra|ek aur)\b[^.\n]{0,40}\b(project|website|site|app|application|page|game|bot|api|dashboard)\b/i;
const GENERIC_NAME = /(^|\s)codespace$|^new project$|^project$/i;

function cleanName(s: string): string {
  return s.replace(/[\r\n"'`*#:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}
function fallbackName(instruction: string): string {
  const words = instruction.replace(/https?:\/\/\S+/g, " ").replace(/[^A-Za-z0-9\u0900-\u097F\s-]/g, " ").split(/\s+/).filter(Boolean);
  const skip = /^(please|pls|bhai|kar|karo|krdo|kro|bana|banao|bnao|make|build|create|a|an|the|me|for|my|ek|mere|liye|ke|ka|ki)$/i;
  return cleanName(words.filter((w) => !skip.test(w)).slice(0, 4).join(" ")) || "New project";
}

async function askProjectName(env: CodeEnv, instruction: string): Promise<string> {
  try {
    const r = await llm(env, [{ role: "user", content: `Give a short project name (2 to 4 words, no quotes, no punctuation) for this coding request. Reply with the name only.\n\nREQUEST: ${instruction.slice(0, 600)}` }]);
    return cleanName(r.split("\n")[0]) || fallbackName(instruction);
  } catch { return fallbackName(instruction); }
}

/**
 * Decides which project of the chat a coding request belongs to: continue the active one, switch to another existing
 * project the request is about, or start a new named project. The dashboard always hands in the chat's main project;
 * this picks the real target (an empty main project is reused instead of leaving an empty shell behind).
 */
async function resolveProject(env: CodeEnv, base: CodeProject, instruction: string): Promise<{ project: CodeProject; note?: string }> {
  const text = instruction.replace(/^\s*\[mode:[a-z]+\]\s*/i, "").trim();
  const found = await listCodeProjects(env.uid, env.chatId).catch(() => [] as CodeProject[]);
  const byId = new Map(found.map((p) => [p.id, p]));
  if (!byId.has(base.id)) byId.set(base.id, base);
  const list = [...byId.values()];
  const activeId = await getActiveProjectId(env.uid, env.chatId).catch(() => null);
  const used = list.filter((p) => !isPristine(p)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const active = (activeId ? byId.get(activeId) : undefined) ?? used[0] ?? base;

  const activate = async (p: CodeProject, note?: string) => {
    await setActiveProject(env.uid, env.chatId, p.id).catch(() => {});
    // an empty auto-created shell that was not chosen would only clutter the list
    if (base.id !== p.id && isPristine(base)) await removeCodeProject(env.uid, base.id).catch(() => {});
    return { project: p, note };
  };
  const create = async (name: string) => {
    // an empty main project is reused for the new one; otherwise the new project gets its own workspace id
    const doc: CodeProject = isPristine(base) ? { ...base, name } : newCodeProject(env.chatId, name, projectIdFor(env.chatId));
    await saveCodeProject(env.uid, doc);
    return activate(doc, `📁 New project: ${doc.name}`);
  };

  // nothing built yet in the target: use it, and give it a real name when it still has the generic one
  if (isPristine(active)) {
    if (!GENERIC_NAME.test(active.name)) return activate(active);
    const named = { ...active, name: await askProjectName(env, text) };
    await saveCodeProject(env.uid, named);
    return activate(named, `📁 Project: ${named.name}`);
  }

  // there is earlier work: continue it, switch to the project the request is about, or start a new one
  let action: "continue" | "new" = NEW_PROJECT_HINT.test(text) ? "new" : "continue";
  let targetId = active.id;
  let name = "";
  try {
    const rows = list.map((p) => `- ${p.id} | ${p.name} | ${(p.ctx || "empty").trim().split("\n").slice(-1)[0].slice(0, 110)}`).join("\n");
    const raw = await llm(env, [{ role: "user", content:
      `You route a coding request inside a chat that can hold several separate projects.\n\nProjects (id | name | last work):\n${rows}\n\nActive project id: ${active.id}\n\nREQUEST: ${text.slice(0, 700)}\n\n` +
      `Reply with ONE JSON object only: {"action":"continue"|"new","id":"<project id to continue>","name":"<2-4 word name if new>"}\n` +
      `Rules: choose "continue" when the request changes, fixes or extends an existing project (default: the active one; pick another project only when the request clearly refers to it). ` +
      `Choose "new" only when the request asks for a different, separate thing (another website or app) or says new/another/alag/naya project. No quotes in the name.` }]);
    const m = /\{[\s\S]*\}/.exec(raw);
    if (m) {
      const j = JSON.parse(m[0]) as { action?: string; id?: string; name?: string };
      if (j.action === "new") { action = "new"; name = cleanName(String(j.name ?? "")); }
      else { action = "continue"; if (j.id && byId.has(String(j.id))) targetId = String(j.id); }
    }
  } catch { /* the keyword check above decides */ }

  if (action === "new") return create(name || (await askProjectName(env, text)));
  const target = byId.get(targetId) ?? active;
  return activate(target, target.id !== active.id ? `📁 Switched to project: ${target.name}` : undefined);
}

type Ctx = { env: CodeEnv; hooks: CodeHooks; project: CodeProject; sandboxId: string; brain: Brain; venusMd: string; tree: string; persona?: string };

async function llm(env: CodeEnv, messages: Msg[]): Promise<string> {
  const apiKey = env.apiKeys[env.provider];
  if (!apiKey) throw new Error("No API key saved for the selected model's provider.");
  const res = await fetch("/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: env.provider, apiKey, model: env.model, messages }),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data?.error || "Model request failed.");
  return String(data.reply ?? "");
}

const SERVER_TOOLS = new Set(["read", "ls", "glob", "grep", "write", "edit", "bash", "bash_output", "look"]);
const WRITE_TOOLS = new Set(["write", "edit", "bash"]);

function diffOf(c: ToolCall): DiffLine[] {
  if (c.name === "write") {
    return c.body.replace(/^\n/, "").replace(/\n$/, "").split("\n").slice(0, 80).map((l, i) => ({ t: "+" as const, n: i + 1, text: l }));
  }
  const o = (c.old ?? "").split("\n").slice(0, 40).map((l) => ({ t: "-" as const, text: l }));
  const n = (c.new ?? "").split("\n").slice(0, 40).map((l) => ({ t: "+" as const, text: l }));
  return [...o, ...n];
}

function parseTodo(body: string) {
  return body.split("\n")
    .map((l) => /^\s*[-*]\s*\[(.)\]\s*(.+)$/.exec(l))
    .filter(Boolean)
    .map((m) => `${m![1] === "x" ? "✓" : m![1] === "~" ? "…" : "○"} ${m![2].trim()}`)
    .join("\n");
}

function toolLabel(c: ToolCall): string {
  switch (c.name) {
    case "bash": return `$ ${c.body.trim().slice(0, 140)}${c.attrs.background === "true" ? "  (background)" : ""}`;
    case "grep": return `grep ${c.attrs.pattern ?? ""} ${c.attrs.path ?? ""}`;
    case "glob": return `glob ${c.attrs.pattern ?? ""}`;
    case "web_search": case "web_fetch": case "remember": return `${c.name} ${c.body.trim().slice(0, 100)}`;
    case "task": return `sub-agent (${c.attrs.type || "general"}): ${c.body.trim().slice(0, 100)}`;
    default: return `${c.name} ${c.attrs.path ?? c.attrs.url ?? c.attrs.name ?? ""}`.trim();
  }
}

async function agentLoop(ctx: Ctx, instruction: string, o: { readOnly: boolean; maxSteps: number; depth: number }): Promise<string> {
  const { env, hooks } = ctx;
  const d = o.depth;
  const scope = { uid: env.uid, chatId: env.chatId }; // memory and skills belong to THIS chat only
  const skillList = ctx.brain.skills.filter((s) => !s.disabled).map((s) => `- ${s.name}: ${s.description}`).join("\n");
  const system = codeSystemPrompt({
    readOnly: o.readOnly, ws: ctx.project.id, persona: ctx.persona,
    memory: brainPrompt(ctx.brain, instruction, { noSkills: true }),
    skills: skillList ? `## Skills (load one with <skill name="..."/> when it matches)\n${skillList}` : "",
    venusMd: ctx.venusMd, tree: ctx.tree,
  });
  const earlier = d === 0 && ctx.project.ctx ? `\n\n# Earlier work in this codespace\n${ctx.project.ctx.slice(-3500)}` : "";
  let messages: Msg[] = [{ role: "user", content: `${system}${earlier}\n\n# TASK\n${instruction}` }];
  let noTool = 0;
  const sigs: string[] = [];

  for (let step = 0; step < o.maxSteps; step++) {
    if (hooks.cancelled()) throw new Error("Stopped.");

    const size = messages.reduce((n, m) => n + m.content.length, 0);
    if (size > 90_000 && messages.length > 4) {
      const summary = await llm(env, [...messages, { role: "user", content: "Summarize the progress so far in under 400 words: goal, what is done, files changed, current state, open problems, next steps. No tool calls." }]).catch(() => "");
      messages = [messages[0], { role: "assistant", content: "Progress summary so far:\n" + (summary || "(summary unavailable)") }, { role: "user", content: "Continue from the summary. Re-read files before editing them." }];
      hooks.event({ kind: "info", text: "Context compacted.", depth: d });
    }

    const reply = await llm(env, messages);
    const { calls, thought } = parseTools(reply);
    if (thought) hooks.event({ kind: "thought", text: thought.slice(0, 700), depth: d });
    messages.push({ role: "assistant", content: reply });

    if (calls.length === 0) {
      if (++noTool >= 2) return thought || reply.slice(0, 2000);
      messages.push({ role: "user", content: "Use a tool, or call <finish>…</finish> if you are done." });
      continue;
    }
    noTool = 0;

    const sig = calls.map((c) => c.name + JSON.stringify(c.attrs) + c.body.slice(0, 60)).join("|");
    sigs.push(sig);
    if (sigs.length >= 3 && new Set(sigs.slice(-3)).size === 1) {
      messages.push({ role: "user", content: "You repeated the same tool calls 3 times. Change your approach." });
      continue;
    }

    const out: string[] = new Array(calls.length).fill("");
    let image: Msg["image"];
    let pending: Array<{ idx: number; call: ToolCall }> = [];
    let finish: string | null = null;

    const flush = async () => {
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      const r = await wsCall(env, "tools", {
        sandboxId: ctx.sandboxId, ws: ctx.project.id,
        calls: batch.map((p) => ({ name: p.call.name, attrs: p.call.attrs, body: p.call.body, old: p.call.old, new: p.call.new })),
      });
      (r.results as Array<{ text: string; image?: Msg["image"] }>).forEach((res, j) => {
        const c = batch[j].call;
        out[batch[j].idx] = res.text;
        if (res.image) image = res.image;
        hooks.event({ kind: c.name === "bash" ? "term" : "result", text: c.name === "bash" ? `$ ${c.body.trim()}\n${res.text}` : res.text.slice(0, 300), depth: d });
      });
      if (r.checkpoint) hooks.event({ kind: "checkpoint", text: String(r.checkpoint), depth: d });
    };

    for (let i = 0; i < calls.length && finish === null; i++) {
      const c = calls[i];
      hooks.event({ kind: "tool", text: toolLabel(c), depth: d });

      if (SERVER_TOOLS.has(c.name)) {
        if (WRITE_TOOLS.has(c.name) && o.readOnly) { out[i] = "Blocked: this is a read-only agent."; continue; }
        if (c.name === "write" || c.name === "edit") hooks.event({ kind: "diff", text: c.name, path: c.attrs.path, lines: diffOf(c), depth: d });
        // instant render: the open app shows the page the moment the model has written it, without waiting for the computer
        if ((c.name === "write" || c.name === "edit") && c.attrs.path && typeof window !== "undefined") {
          try {
            window.dispatchEvent(new CustomEvent("venus:app-file", { detail: { ws: ctx.project.id, path: c.attrs.path, ...(c.name === "write" ? { content: c.body.replace(/^\n/, "").replace(/\n$/, "") } : { old: c.old, new: c.new }) } }));
          } catch { /* only a nicety */ }
        }
        pending.push({ idx: i, call: c });
        continue;
      }
      await flush();

      if (c.name === "todo") {
        hooks.event({ kind: "todo", text: parseTodo(c.body), depth: d });
        out[i] = "Todo list updated.";
      } else if (c.name === "ask") {
        const [q, ...opts] = c.body.split("|").map((x) => x.trim()).filter(Boolean);
        out[i] = `User answered: ${await hooks.ask(q || "Need your input", opts)}`;
      } else if (c.name === "skill") {
        const s = ctx.brain.skills.find((x) => x.name.toLowerCase() === (c.attrs.name ?? "").toLowerCase());
        if (s) { out[i] = `# Skill: ${s.name}\n${s.instructions.slice(0, 12000)}`; bumpSkillUse(scope, s); }
        else out[i] = `ERROR: no skill named "${c.attrs.name}". Available: ${ctx.brain.skills.map((x) => x.name).join(", ") || "none"}`;
      } else if (c.name === "remember") {
        out[i] = (await addMemory(scope, c.body, true)) ? "Saved to memory." : "Not saved (duplicate or not allowed).";
      } else if (c.name === "web_search" || c.name === "web_fetch") {
        try {
          out[i] = String((await wsCall(env, "web", c.name === "web_search" ? { query: c.body.trim() } : { url: c.body.trim() })).text);
        } catch (e) { out[i] = "ERROR: " + (e instanceof Error ? e.message : "failed"); }
      } else if (c.name === "task") {
        if (d >= 2) out[i] = "ERROR: sub-agents cannot start more sub-agents.";
        else {
          const readOnly = (c.attrs.type ?? "explore") === "explore" || o.readOnly;
          try { out[i] = await agentLoop(ctx, c.body.trim(), { readOnly, maxSteps: 30, depth: d + 1 }); }
          catch (e) { out[i] = "Sub-agent failed: " + (e instanceof Error ? e.message : "error"); }
        }
      } else if (c.name === "finish") {
        finish = c.body.trim() || "Done.";
      }
    }
    await flush();
    if (finish !== null) return finish;

    const results = calls.map((c, i) => `<result tool="${c.name}"${c.attrs.path ? ` path="${c.attrs.path}"` : ""}>\n${out[i].slice(0, 14_000)}\n</result>`).join("\n");
    messages.push({ role: "user", content: `<results>\n${results.slice(0, 40_000)}\n</results>\nContinue. Call <finish> when the task is complete and verified.`, ...(image ? { image } : {}) });
  }
  return "Reached the step limit before finishing — see the todo list and files for progress.";
}

/**
 * One codespace per chat: the workspace id is the chat id. Events are saved live so Apps can follow along.
 * The agent loop itself runs INSIDE the computer as a background runner (keeps working with the tab closed).
 * If the runner cannot start, it falls back to the old in-tab loop.
 */
export async function runCodeAgent(
  env: CodeEnv, hooks: CodeHooks, project: CodeProject, instruction: string,
  opts: { brain?: Brain; maxSteps?: number; persona?: string } = {}
): Promise<{ ok: boolean; summary: string; project: CodeProject }> {
  let chosen = project;
  let projectNote = "";
  try {
    const r = await resolveProject(env, project, instruction);
    chosen = r.project;
    projectNote = r.note ?? "";
  } catch { /* keep the chat's main project */ }
  let p: CodeProject = { ...chosen, running: true, stop: false };
  const log: CodeLog[] = [...(p.log ?? [])];
  const scope = { uid: env.uid, chatId: env.chatId };
  let last = 0;
  let stopped = false;
  const flush = async (force = false) => {
    if (!force && Date.now() - last < 2500) return;
    last = Date.now();
    await saveCodeProject(env.uid, { ...p, log, updatedAt: Date.now() }).catch(() => {});
  };
  const emit = (e: CodeEvent) => {
    hooks.event(e);
    if (e.kind === "todo") p.todo = e.text;
    log.push({ kind: e.kind, text: e.text.slice(0, e.kind === "term" ? 1200 : 800), depth: e.depth, path: e.path, lines: e.lines?.slice(0, 40) });
    void flush();
  };
  const wrapped: CodeHooks = { ...hooks, event: emit, cancelled: () => stopped || hooks.cancelled() };
  const setJob = (j: RunnerJob | null) => {
    p = { ...p, runnerJob: j ?? undefined };
    void flush();
  };
  await flush(true);
  const unsub = watchCodeProject(env.uid, p.id, (d) => { if (d?.stop) stopped = true; if (d?.name && d.name !== p.name) p = { ...p, name: d.name }; });

  try {
    emit({ kind: "user", text: instruction });
    if (projectNote) emit({ kind: "info", text: projectNote });
    const initialSandboxId = await resolveSandbox(env);
    const sandboxId = await ensureCodeTools(env, initialSandboxId, wrapped);
    env.sandboxId = sandboxId;
    const brain = opts.brain ?? (await loadBrain(scope));
    const ensured = await wsCall(env, "ensure", { sandboxId, ws: p.id, backupPath: p.backupPath });
    if (ensured.restored) emit({ kind: "info", text: "Codespace restored from your backup." });
    const ctx: Ctx = { env, hooks: wrapped, project: p, sandboxId, brain, venusMd: ensured.venusMd, tree: ensured.tree, persona: opts.persona };

    let summary: string;
    try {
      summary = await runCodeViaRunner({
        env, hooks: wrapped, emit, project: p, sandboxId, brain, instruction,
        maxSteps: opts.maxSteps, persona: opts.persona, setJob,
      });
    } catch (e) {
      if (!(e instanceof RunnerStartError)) throw e;
      emit({ kind: "info", text: `Background runner unavailable (${e.message.slice(0, 120)}) — running in this tab instead.` });
      summary = await agentLoop(ctx, instruction, { readOnly: false, maxSteps: opts.maxSteps ?? 80, depth: 0 });
    }
    emit({ kind: "done", text: summary });
    p = { ...p, ctx: (p.ctx + `\n- ${instruction.slice(0, 120)} → ${summary.slice(0, 300)}`).slice(-4000) };
    try { p = { ...p, backupPath: (await wsCall(env, "backup", { sandboxId, ws: p.id })).path }; } catch { /* best-effort */ }

    reflect(scope, { apiKeys: env.apiKeys, provider: env.provider, model: env.model }, brain, { task: instruction, outcome: summary })
      .then((l) => { if (l.length) hooks.event({ kind: "info", text: "🧠 Learned: " + l.join("; ") }); })
      .catch(() => {});
    unsub();
    p = { ...p, running: false, stop: false, runnerJob: undefined };
    await flush(true);
    return { ok: true, summary, project: p };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "The coding agent failed.";
    emit({ kind: "error", text: msg });
    unsub();
    p = { ...p, running: false, stop: false, runnerJob: undefined };
    await flush(true);
    return { ok: false, summary: msg, project: p };
  }
}
