"use client";
import { openWorkspaceChat, setWorkspaceView } from "@/lib/workspace-view";
// Workflows: saved recipes (taught tasks, replayed with no AI model via lib/recipes)
// and routines (scheduled work, run now via the same server route as the dashboard panel).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckCircle2, Loader2, Play, Store, Trash2, XCircle } from "lucide-react";
import SurfaceShell, { EmptyState, ErrorState, Loading } from "@/components/surfaces/SurfaceShell";
import { runRoutineNow, useAllRoutines, useChats, useRecipes } from "@/components/surfaces/data";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { deleteRecipe, describeStep, markRecipe, replayRecipe, type Recipe } from "@/lib/recipes";
import { effectiveSchedule } from "@/lib/routines-core";
import { describeSchedule } from "@/lib/schedule";
import type { Routine } from "@/lib/routines";

export default function WorkflowsView() {
  const router = useRouter();
  const { user } = useAuth();
  const { e2bKey, pcSandboxId } = useKeys();
  const recipes = useRecipes();
  const routines = useAllRoutines();
  const chats = useChats();
  const [chatId, setChatId] = useState("");
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState("");

  const liveChats = (chats.data ?? []).filter((c) => !c.archived);
  const runChat = liveChats.find((c) => c.id === chatId) ?? liveChats[0];
  const chatName = (id: string) => chats.data?.find((c) => c.id === id)?.agentName || "Coworker";
  const chatColor = (id: string) => chats.data?.find((c) => c.id === id)?.agentColor ?? "teal";

  const runRecipe = async (r: Recipe) => {
    if (!user || !runChat) { setMsg("Create a coworker in chat first — a recipe runs inside one."); return; }
    setBusy("recipe:" + r.id); setMsg("");
    setLog((p) => ({ ...p, [r.id]: [`Running “${r.name}” (${r.steps.length} steps) — no AI model used.`] }));
    try {
      const out = await replayRecipe({
        uid: user.uid, chatId: runChat.id, connectors: runChat.connectors ?? {},
        token: () => user.getIdToken(), recipe: r,
        onLine: (l) => setLog((p) => ({ ...p, [r.id]: [...(p[r.id] ?? []), l] })),
        shell: async (command) => {
          if (!e2bKey || !pcSandboxId) return { ok: false, text: "This step needs the cloud computer, which is not started yet. Open chat and give the coworker a computer task first." };
          const res = await fetch("/api/e2b/shell", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ e2bKey, sandboxId: pcSandboxId, command }),
          });
          const d = await res.json().catch(() => ({}));
          return { ok: !d.error && (d.done ? d.exitCode === 0 : true), text: String(d.error ?? d.output ?? "") };
        },
        approve: async (summary) => window.confirm(`Approve this recipe action?\n\n${summary}`),
      });
      await markRecipe(user.uid, r, out.ok);
      setLog((p) => ({ ...p, [r.id]: [...(p[r.id] ?? []), out.ok ? "Finished." : `Broke at step ${(out.failedAt ?? 0) + 1}: ${out.failedStep ?? ""} ${out.failedReason ?? ""}`.trim()] }));
      recipes.reload();
    } catch (e) {
      setLog((p) => ({ ...p, [r.id]: [...(p[r.id] ?? []), e instanceof Error ? e.message : "Recipe failed."] }));
    } finally { setBusy(""); }
  };

  const runRoutine = async (r: Routine) => {
    if (!user) return;
    setBusy("routine:" + r.id); setMsg("");
    try { await runRoutineNow(() => user.getIdToken(), r.id); setMsg(`“${r.name}” is running now. Its result lands in ${chatName(r.chatId)}'s chat.`); routines.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Could not run it."); }
    finally { setBusy(""); }
  };

  const removeRecipe = async (r: Recipe) => {
    if (!user || !window.confirm(`Delete the recipe “${r.name}”? The coworker can re-learn it from a fresh task.`)) return;
    await deleteRecipe(user.uid, r.id).catch(() => {});
    recipes.reload();
  };

  const loading = !recipes.data || !routines.data;
  const error = recipes.error || routines.error;
  const empty = recipes.data?.length === 0 && routines.data?.length === 0;

  return (
    <SurfaceShell title="Workflows" sub="Work that repeats: recipes your coworkers learned, and routines that run on a schedule. Run any of them right now.">
      {msg && <p className="mb-4 rounded-2xl border border-line bg-panel px-4 py-3 text-sm text-ink">{msg}</p>}
      {error ? <ErrorState message={error} onRetry={() => { recipes.reload(); routines.reload(); }} />
      : loading ? <Loading />
      : empty ? (
        <EmptyState title="No workflows yet"
          body="Finish a task on the computer and the coworker saves it as a recipe. Or set a routine and it repeats on its own."
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              <button onClick={() => setWorkspaceView("planning")} className="rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Create a routine</button>
              <button onClick={() => setWorkspaceView("marketplace")} className="rounded-full border border-line px-5 py-2 text-sm text-ink hover:bg-panel2">Browse ready-made routines</button>
            </div>
          )} />
      ) : (
        <>
          <section>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold text-ink">Recipes</h2>
              <span className="text-xs text-faint">learned tasks, replayed step by step with no AI model</span>
              {liveChats.length > 0 && (recipes.data?.length ?? 0) > 0 && (
                <label className="ml-auto flex items-center gap-2 text-xs text-muted">Run as
                  <select value={runChat?.id ?? ""} onChange={(e) => setChatId(e.target.value)}
                    className="rounded-full border border-line bg-panel px-3 py-1.5 text-[13px] text-ink focus:border-gold focus:outline-none">
                    {liveChats.map((c) => <option key={c.id} value={c.id}>{c.agentName || "Agent"}</option>)}
                  </select>
                </label>
              )}
            </div>
            {(recipes.data?.length ?? 0) === 0
              ? <p className="rounded-3xl border border-dashed border-line bg-panel/60 px-5 py-8 text-center text-sm text-muted">No recipes yet. When a coworker finishes a task on the computer, it is saved here automatically.</p>
              : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {recipes.data!.map((r) => (
                    <article key={r.id} className="flex flex-col rounded-3xl border border-line bg-panel p-4">
                      <div className="flex items-start gap-3">
                        <BotAvatar color={runChat?.agentColor ?? "teal"} size={38} />
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-semibold text-ink">{r.name}</h3>
                          <p className="mt-0.5 line-clamp-2 text-xs text-muted">{r.task}</p>
                          <p className="mt-1 text-[11px] text-faint">
                            {r.steps.length} steps{r.site ? ` · ${r.site}` : ""} · ran {r.runs}×{r.fails ? ` · ${r.fails} broke` : ""}
                            {r.lastOk ? ` · last worked ${new Date(r.lastOk).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}
                          </p>
                        </div>
                      </div>
                      <details className="mt-3 rounded-2xl border border-line bg-bg px-3 py-2">
                        <summary className="cursor-pointer text-xs text-muted">Steps</summary>
                        <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-muted">
                          {r.steps.map((s, i) => <li key={i}>{describeStep(s)}</li>)}
                        </ol>
                      </details>
                      {log[r.id] && (
                        <div className="mt-3 space-y-1 rounded-2xl bg-bg px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
                          {log[r.id].map((l, i) => <p key={i}>{l}</p>)}
                        </div>
                      )}
                      <div className="mt-4 flex gap-2">
                        <button onClick={() => void runRecipe(r)} disabled={busy === "recipe:" + r.id}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
                          {busy === "recipe:" + r.id ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Run recipe
                        </button>
                        <button onClick={() => void removeRecipe(r)} aria-label={`Delete ${r.name}`}
                          className="rounded-full border border-line p-2 text-muted hover:bg-panel2 hover:text-ink"><Trash2 size={15} /></button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
          </section>

          <section className="mt-10">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold text-ink">Routines</h2>
              <span className="text-xs text-faint">scheduled work</span>
              <button onClick={() => setWorkspaceView("planning")} className="ml-auto flex items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-[13px] text-ink hover:bg-panel2">
                <CalendarDays size={14} /> Open planning
              </button>
              <button onClick={() => setWorkspaceView("marketplace")} className="flex items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-[13px] text-ink hover:bg-panel2">
                <Store size={14} /> Ready-made
              </button>
            </div>
            {(routines.data?.length ?? 0) === 0
              ? <p className="rounded-3xl border border-dashed border-line bg-panel/60 px-5 py-8 text-center text-sm text-muted">No routines yet. Create one in Planning, or add a ready-made one from the Marketplace.</p>
              : (
                <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-panel">
                  {routines.data!.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <BotAvatar color={chatColor(r.chatId)} size={34} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink">{r.name} {!r.enabled && <span className="ml-1 rounded-full bg-panel2 px-2 py-0.5 text-[11px] text-muted">paused</span>}</p>
                        <p className="truncate text-xs text-muted">{describeSchedule(effectiveSchedule(r), r.tz || "UTC")} · {chatName(r.chatId)}
                          {r.lastStatus ? ` · last run ${r.lastStatus}` : r.lastRunAt ? " · ran before" : " · never ran yet"}</p>
                      </div>
                      {r.lastStatus === "ok" && <CheckCircle2 size={16} className="text-emerald-400" />}
                      {r.lastStatus === "error" && <XCircle size={16} className="text-red-400" />}
                      <button onClick={() => void runRoutine(r)} disabled={busy === "routine:" + r.id}
                        className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50">
                        {busy === "routine:" + r.id ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run now
                      </button>
                    </div>
                  ))}
                </div>
              )}
          </section>
        </>
      )}
    </SurfaceShell>
  );
}
