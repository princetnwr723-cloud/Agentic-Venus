"use client";
import { openWorkspaceChat, setWorkspaceView } from "@/lib/workspace-view";
// Home: one glance at the whole team — coworkers, today's routines, usage, computer state.
// Every number is counted from the same real data the other surfaces use.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, FolderOpen, Gauge, MessageSquare, MonitorSmartphone, Store } from "lucide-react";
import SurfaceShell, { EmptyState, ErrorState, Loading } from "@/components/surfaces/SurfaceShell";
import { useAllRoutines, useChats, useTraces } from "@/components/surfaces/data";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { lastActivity } from "@/lib/chats";
import { collectArtifacts } from "@/lib/all-artifacts";
import { estimateCost } from "@/lib/trace";
import { fetchAccess, type AccessInfo } from "@/lib/billing-client";
import { money, occurrencesInRange, usageByBot } from "@/lib/surfaces-core";

const ago = (at: number) => {
  if (!at) return "never";
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function Card({ title, href, children }: { title: string; href: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-line bg-panel p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <Link href={href} className="flex items-center gap-1 text-xs text-muted hover:text-ink">Open <ArrowRight size={12} /></Link>
      </div>
      {children}
    </section>
  );
}

export default function HomeView() {
  const router = useRouter();
  const { user } = useAuth();
  const { pcSandboxId } = useKeys();
  const chats = useChats();
  const routines = useAllRoutines();
  const traces = useTraces();
  const [access, setAccess] = useState<AccessInfo | null>(null);
  useEffect(() => { if (user) void fetchAccess(user.uid).then(setAccess); }, [user]);

  const live = (chats.data ?? []).filter((c) => !c.archived);
  const today = useMemo(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const from = d.getTime(), to = from + 86400000;
    const out: Array<{ name: string; chatId: string; at: number }> = [];
    for (const r of routines.data ?? []) for (const at of occurrencesInRange(r, from, to)) out.push({ name: r.name, chatId: r.chatId, at });
    return out.sort((a, b) => a.at - b.at);
  }, [routines.data]);
  const nextRoutine = (routines.data ?? []).filter((r) => r.enabled && r.nextRunAt > Date.now()).sort((a, b) => a.nextRunAt - b.nextRunAt)[0];
  const usage = useMemo(() => {
    if (!chats.data) return null;
    const now = Date.now();
    const rows = usageByBot(chats.data, traces.data ?? [], now - 30 * 86400000, now + 1, (u) => estimateCost(u ?? {}));
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const todayRows = usageByBot(chats.data, [], d.getTime(), now + 1, () => 0);
    return {
      sent30: rows.reduce((n, r) => n + r.sent, 0),
      cost30: rows.reduce((n, r) => n + r.cost, 0),
      runs30: rows.reduce((n, r) => n + r.runs, 0),
      sentToday: todayRows.reduce((n, r) => n + r.sent, 0),
    };
  }, [chats.data, traces.data]);
  const creations = useMemo(() => (chats.data ? collectArtifacts(chats.data) : []), [chats.data]);
  const paused = live.some((c) => c.pcPaused);
  const chatName = (id: string) => live.find((c) => c.id === id)?.agentName || "Coworker";
  const chatColor = (id: string) => live.find((c) => c.id === id)?.agentColor ?? "teal";
  const first = user?.displayName?.split(" ")[0];

  return (
    <SurfaceShell title={first ? `Hello, ${first}` : "Home"} sub="Your team at a glance: coworkers, today's routines, usage and the cloud computer.">
      {chats.error ? <ErrorState message={chats.error} onRetry={chats.reload} />
      : !chats.data ? <Loading />
      : live.length === 0 ? (
        <EmptyState title="No coworkers yet"
          body="Add a ready-made coworker from the Marketplace, or start one in chat. Everything they make, run and use will show up here."
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              <button onClick={() => setWorkspaceView("marketplace")} className="flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90"><Store size={14} /> Browse coworkers</button>
              <button onClick={() => setWorkspaceView("chat")} className="flex items-center gap-1.5 rounded-full border border-line px-5 py-2 text-sm text-ink hover:bg-panel2"><MessageSquare size={14} /> Open chat</button>
            </div>
          )} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card title={`Coworkers · ${live.length}`} href="/dashboard">
            <div className="space-y-1">
              {live.slice(0, 6).map((c) => {
                const last = [...(c.messages ?? [])].reverse().find((m) => m.content?.trim());
                return (
                  <button key={c.id} onClick={() => openWorkspaceChat(c.id)}
                    className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-panel2">
                    <BotAvatar color={c.agentColor} size={38} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{c.agentName || "Agent"}</span>
                      <span className="block truncate text-xs text-muted">{last ? last.content.replace(/\s+/g, " ").slice(0, 90) : "No messages yet — say hello."}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-faint">{ago(lastActivity(c))}</span>
                  </button>
                );
              })}
              {live.length > 6 && <p className="px-2 pt-1 text-xs text-faint">+{live.length - 6} more in chat</p>}
            </div>
          </Card>

          <div className="space-y-3">
            <Card title="Today's routines" href="/planning">
              {routines.error ? <p className="text-sm text-muted">Could not load routines. <button onClick={routines.reload} className="text-ink underline">Retry</button></p>
              : !routines.data ? <p className="text-sm text-muted">Loading…</p>
              : routines.data.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted">No routines yet. <Link href="/planning" className="text-ink underline">Create one</Link> and a coworker repeats that work on its own.</p>
              ) : today.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted">Nothing runs today.{nextRoutine ? <> Next: <span className="text-ink">{nextRoutine.name}</span> on {new Date(nextRoutine.nextRunAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.</> : ""}</p>
              ) : (
                <div className="space-y-1">
                  {today.slice(0, 5).map((o, i) => (
                    <div key={i} className="flex items-center gap-3 rounded-2xl px-2 py-1.5">
                      <BotAvatar color={chatColor(o.chatId)} size={28} />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{o.name}</span>
                      <span className="text-xs text-faint">{chatName(o.chatId)} · {time(o.at)}{o.at < Date.now() ? " · done window" : ""}</span>
                    </div>
                  ))}
                  {today.length > 5 && <p className="px-2 pt-1 text-xs text-faint">+{today.length - 5} more today</p>}
                </div>
              )}
            </Card>

            <div className="grid gap-3 sm:grid-cols-2">
              <Card title="Usage · 30 days" href="/usage">
                {usage ? (
                  <div className="space-y-1.5 text-sm">
                    <p className="flex items-center gap-2 text-ink"><Gauge size={15} className="text-gold" /> {usage.sent30} messages sent</p>
                    <p className="text-xs text-muted">{usage.sentToday} today · {usage.runs30} recorded runs · {money(usage.cost30)} estimated cost</p>
                  </div>
                ) : <p className="text-sm text-muted">Loading…</p>}
              </Card>
              <Card title="Cloud computer" href="/library">
                <div className="space-y-1.5 text-sm">
                  <p className="flex items-center gap-2 text-ink">
                    <MonitorSmartphone size={15} className="text-gold" />
                    {!pcSandboxId ? "Not started yet" : paused ? "Saved and sleeping" : "Ready"}
                  </p>
                  <p className="text-xs leading-relaxed text-muted">
                    {!pcSandboxId
                      ? "It starts the first time a coworker browses or runs a computer task. Files land in the Library."
                      : paused
                        ? "Login, tabs and files are kept. It wakes on the next task and uses no credits while sleeping."
                        : "Browser login, tabs and files are kept between tasks."}
                    {access?.pc ? ` ${(access.pc.usedSeconds / 3600).toFixed(1)} hours used${access.pc.limitSeconds ? ` of ${(access.pc.limitSeconds / 3600).toFixed(0)}` : ""}.` : ""}
                  </p>
                </div>
              </Card>
            </div>

            <Card title="Library" href="/library">
              {creations.length === 0 ? (
                <p className="flex items-start gap-2 text-sm leading-relaxed text-muted"><FolderOpen size={15} className="mt-0.5 shrink-0 text-gold" /> Nothing made yet. Pages, documents and apps your coworkers build will collect here.</p>
              ) : (
                <div className="space-y-1">
                  {creations.slice(0, 4).map((c) => (
                    <Link key={c.key} href="/library" className="flex items-center gap-3 rounded-2xl px-2 py-1.5 hover:bg-panel2">
                      <FolderOpen size={15} className="shrink-0 text-gold" />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{c.artifact.title || "Untitled"}</span>
                      <span className="text-xs text-faint">{c.agentName} · {ago(c.at)}</span>
                    </Link>
                  ))}
                  <p className="px-2 pt-1 text-xs text-faint">{creations.length} creation{creations.length === 1 ? "" : "s"} in total</p>
                </div>
              )}
            </Card>
          </div>

          <section className="rounded-3xl border border-line bg-panel p-5 lg:col-span-2">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><CalendarDays size={15} className="text-gold" /> Quick start</h2>
            <div className="flex flex-wrap gap-2">
              {[
                ["/dashboard", "Chat with a coworker"],
                ["/marketplace", "Add a bot, skill or app"],
                ["/planning", "Plan a routine"],
                ["/workflows", "Run a workflow"],
                ["/library", "Open your files"],
                ["/usage", "See usage"],
              ].map(([href, label]) => (
                <Link key={href} href={href} className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-panel2">{label}</Link>
              ))}
            </div>
          </section>
        </div>
      )}
    </SurfaceShell>
  );
}
