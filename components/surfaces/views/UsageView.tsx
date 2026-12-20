"use client";
import { openWorkspaceChat, setWorkspaceView } from "@/lib/workspace-view";
// Usage: counted from your real chats and recorded runs — never invented.
// Messages come from saved chat history; cost is the existing estimate (lib/trace) over the
// last 50 recorded runs, and is labelled as an estimate everywhere it appears.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Coins, MessageSquare, MonitorSmartphone, Play } from "lucide-react";
import SurfaceShell, { EmptyState, ErrorState, Loading } from "@/components/surfaces/SurfaceShell";
import { useChats, useTraces } from "@/components/surfaces/data";
import BotAvatar from "@/components/BotAvatar";
import { estimateCost } from "@/lib/trace";
import { fetchAccess, type AccessInfo } from "@/lib/billing-client";
import { useAuth } from "@/lib/auth-context";
import { money, usageByBot, usageByDay } from "@/lib/surfaces-core";

type Metric = "messages" | "cost";
const RANGES = [7, 30, 90] as const;
const costOf = (u: Record<string, { inChars: number; outChars: number }> | undefined) => estimateCost(u ?? {});

export default function UsageView() {
  const router = useRouter();
  const { user } = useAuth();
  const chats = useChats();
  const traces = useTraces();
  const [bot, setBot] = useState("all");
  const [metric, setMetric] = useState<Metric>("messages");
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [access, setAccess] = useState<AccessInfo | null>(null);

  useEffect(() => { if (user) void fetchAccess(user.uid).then(setAccess); }, [user]);

  const now = Date.now();
  const from = now - days * 86400000;
  const allChats = chats.data ?? [];
  const selChats = bot === "all" ? allChats : allChats.filter((c) => c.id === bot);
  const selTraces = (traces.data ?? []).filter((t) => bot === "all" || t.chatId === bot);
  const rows = useMemo(
    () => (chats.data ? usageByBot(allChats, traces.data ?? [], from, now + 1, costOf) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chats.data, traces.data, days],
  );
  const series = useMemo(
    () => (chats.data ? usageByDay(selChats, selTraces, days, now, costOf) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chats.data, traces.data, bot, days],
  );
  const totals = rows.filter((r) => bot === "all" || r.chatId === bot)
    .reduce((a, r) => ({ sent: a.sent + r.sent, replies: a.replies + r.replies, runs: a.runs + r.runs, cost: a.cost + r.cost }), { sent: 0, replies: 0, runs: 0, cost: 0 });
  const peak = Math.max(1, ...series.map((d) => (metric === "cost" ? d.cost : d.sent + d.replies)));
  const nothing = chats.data !== null && totals.sent + totals.replies + totals.runs === 0;
  const colorOf = (id: string) => allChats.find((c) => c.id === id)?.agentColor ?? "teal";

  const stat = (Icon: typeof Bot, label: string, value: string, note: string) => (
    <div className="rounded-3xl border border-line bg-panel p-4">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-faint"><Icon size={13} /> {label}</p>
      <p className="mt-2 text-3xl font-semibold text-ink">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );

  return (
    <SurfaceShell title="Usage" sub="Real counts from your chats and recorded runs. Cost is an estimate from text size and list prices — not a bill.">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <select value={bot} onChange={(e) => setBot(e.target.value)} aria-label="Coworker"
          className="rounded-full border border-line bg-panel px-4 py-2 text-sm text-ink focus:border-gold focus:outline-none">
          <option value="all">All bots</option>
          {allChats.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.agentName || "Agent"}</option>)}
        </select>
        <div className="flex rounded-full border border-line bg-panel p-1">
          {([["messages", "Messages"], ["cost", "Cost"]] as Array<[Metric, string]>).map(([k, label]) => (
            <button key={k} onClick={() => setMetric(k)} className={`rounded-full px-4 py-1.5 text-sm ${metric === k ? "bg-white font-medium text-bg" : "text-muted hover:text-ink"}`}>{label}</button>
          ))}
        </div>
        <div className="flex rounded-full border border-line bg-panel p-1">
          {RANGES.map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`rounded-full px-4 py-1.5 text-sm ${days === d ? "bg-white font-medium text-bg" : "text-muted hover:text-ink"}`}>{d} days</button>
          ))}
        </div>
      </div>

      {chats.error || traces.error ? (
        <ErrorState message={chats.error || traces.error} onRetry={() => { chats.reload(); traces.reload(); }} />
      ) : !chats.data || !traces.data ? <Loading />
      : nothing ? (
        <EmptyState title={`No usage in the last ${days} days`}
          body={bot === "all"
            ? "Nothing is counted yet because no messages or runs are recorded in this window. Give a coworker a task and it shows up here."
            : "This coworker has no messages or recorded runs in this window. Try All bots or a longer window."}
          action={<button onClick={() => setWorkspaceView("chat")} className="rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Open chat</button>} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stat(MessageSquare, "Messages you sent", String(totals.sent), `last ${days} days`)}
            {stat(Bot, "Replies received", String(totals.replies), `last ${days} days`)}
            {stat(Play, "Recorded runs", String(totals.runs), "from the last 50 runs kept")}
            {stat(Coins, "Estimated cost", money(totals.cost), "estimate, not a bill")}
          </div>

          {access?.pc && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-3xl border border-line bg-panel p-4">
              <MonitorSmartphone size={18} className="text-gold" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">Cloud computer</p>
                <p className="text-xs text-muted">
                  {(access.pc.usedSeconds / 3600).toFixed(1)} hours used
                  {access.pc.limitSeconds ? ` of ${(access.pc.limitSeconds / 3600).toFixed(0)} hours on your plan` : " · no hour limit on your plan"}
                  {access.pc.alwaysOn ? " · always on" : ""}
                </p>
              </div>
              {access.pc.limitSeconds ? (
                <div className="h-2 w-40 overflow-hidden rounded-full bg-panel2">
                  <div className="h-full rounded-full bg-gold" style={{ width: `${Math.min(100, access.pc.pct)}%` }} />
                </div>
              ) : null}
            </div>
          )}

          <section className="mt-3 rounded-3xl border border-line bg-panel p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold text-ink">{metric === "cost" ? "Estimated cost per day" : "Messages per day"}</h2>
              <span className="text-xs text-faint">last {days} days{bot === "all" ? " · all bots" : ""}</span>
            </div>
            <div className="mt-5 flex h-36 items-end gap-[3px]" role="img" aria-label={`${metric} chart, last ${days} days`}>
              {series.map((d) => {
                const v = metric === "cost" ? d.cost : d.sent + d.replies;
                const label = `${new Date(d.day).toLocaleDateString(undefined, { day: "numeric", month: "short" })}: ${metric === "cost" ? money(d.cost) + " est." : `${d.sent} sent, ${d.replies} replies`}`;
                return (
                  <div key={d.day} title={label} className="group relative flex-1 rounded-t-md bg-gradient-to-t from-violet-500/70 to-fuchsia-400/80 transition-opacity hover:opacity-80"
                    style={{ height: `${Math.max(v > 0 ? 4 : 1.5, (v / peak) * 100)}%`, opacity: v > 0 ? 1 : 0.25 }} />
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-faint">
              <span>{new Date(series[0]?.day ?? now).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
              <span>Today</span>
            </div>
          </section>

          <h2 className="mb-3 mt-10 text-lg font-semibold text-ink">By coworker</h2>
          <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-panel">
            {rows.filter((r) => r.sent + r.replies + r.runs > 0).map((r) => (
              <button key={r.chatId} onClick={() => setBot(bot === r.chatId ? "all" : r.chatId)}
                className={`flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-panel2 ${bot === r.chatId ? "bg-panel2" : ""}`}>
                <BotAvatar color={colorOf(r.chatId)} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{r.name}</span>
                  <span className="block text-xs text-muted">{r.sent} sent · {r.replies} replies · {r.runs} runs</span>
                </span>
                <span className="text-sm font-medium text-ink">{money(r.cost)} <span className="text-xs font-normal text-faint">est.</span></span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-faint">
            How this is counted: messages from your saved chat history in the window; runs and cost from the last 50 recorded
            agent runs, priced with the same estimate as the Runs page. Older runs beyond those 50 are not in the cost figure.
          </p>
        </>
      )}
    </SurfaceShell>
  );
}
