"use client";
import { openWorkspaceChat, setWorkspaceView } from "@/lib/workspace-view";
// Planning: your routines on a real calendar. Occurrences are computed from each routine's
// actual schedule (lib/schedule via surfaces-core); creating uses the existing createRoutine.
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, ChevronLeft, ChevronRight, Loader2, Play, X } from "lucide-react";
import SurfaceShell, { EmptyState, ErrorState, Loading } from "@/components/surfaces/SurfaceShell";
import { runRoutineNow, useAllRoutines, useChats } from "@/components/surfaces/data";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { createRoutine, setRoutineEnabled, type Routine } from "@/lib/routines";
import { effectiveSchedule } from "@/lib/routines-core";
import { describeSchedule } from "@/lib/schedule";
import { occurrencesInRange } from "@/lib/surfaces-core";

type View = "day" | "week" | "month";
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a: number, b: Date) => startOfDay(new Date(a)).getTime() === startOfDay(b).getTime();
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

type Occ = { routine: Routine; at: number };

export default function PlanningView() {
  const router = useRouter();
  const { user } = useAuth();
  const routines = useAllRoutines();
  const chats = useChats();
  const [view, setView] = useState<View>("week");
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const range = useMemo(() => {
    if (view === "day") return { from: cursor, to: addDays(cursor, 1) };
    if (view === "week") { const from = addDays(cursor, -((cursor.getDay() + 6) % 7)); return { from, to: addDays(from, 7) }; }
    const from = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    return { from, to: new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1) };
  }, [view, cursor]);

  const occ = useMemo<Occ[]>(() => {
    if (!routines.data) return [];
    const out: Occ[] = [];
    for (const r of routines.data) for (const at of occurrencesInRange(r, range.from.getTime(), range.to.getTime())) out.push({ routine: r, at });
    return out.sort((a, b) => a.at - b.at);
  }, [routines.data, range]);

  const chatName = (id: string) => chats.data?.find((c) => c.id === id)?.agentName || "Coworker";
  const chatColor = (id: string) => chats.data?.find((c) => c.id === id)?.agentColor ?? "teal";
  const step = (n: number) => setCursor((c) => view === "month" ? new Date(c.getFullYear(), c.getMonth() + n, 1) : addDays(c, n * (view === "week" ? 7 : 1)));

  const runNow = async (r: Routine) => {
    if (!user) return;
    setBusy(r.id); setMsg("");
    try { await runRoutineNow(() => user.getIdToken(), r.id); setMsg(`“${r.name}” is running now. Its result lands in ${chatName(r.chatId)}'s chat.`); routines.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Could not run it."); }
    finally { setBusy(""); }
  };
  const toggle = async (r: Routine) => {
    if (!user) return;
    setBusy(r.id);
    try { await setRoutineEnabled(user.uid, r.id, !r.enabled); routines.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Could not change it."); }
    finally { setBusy(""); }
  };

  const title = view === "day" ? dayLabel(cursor)
    : view === "week" ? `${dayLabel(range.from)} – ${dayLabel(addDays(range.to, -1))}`
    : cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const occCard = (o: Occ) => (
    <div key={o.routine.id + o.at} className="flex items-center gap-2.5 rounded-2xl border border-line bg-panel2/60 px-3 py-2">
      <BotAvatar color={chatColor(o.routine.chatId)} size={26} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink">{o.routine.name}</p>
        <p className="truncate text-[11px] text-faint">{time(o.at)} · {chatName(o.routine.chatId)}</p>
      </div>
      <button onClick={() => void runNow(o.routine)} disabled={busy === o.routine.id} aria-label={`Run ${o.routine.name} now`}
        className="rounded-full p-1.5 text-muted hover:bg-panel hover:text-ink disabled:opacity-50">
        {busy === o.routine.id ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
      </button>
    </div>
  );

  return (
    <SurfaceShell title="Planning" sub="Every routine your coworkers run, on a calendar. Times come from each routine's real schedule."
      action={<button onClick={() => setCreating(true)} className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90"><CalendarPlus size={15} /> New routine</button>}>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line bg-panel p-1">
          {(["day", "week", "month"] as View[]).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`rounded-full px-4 py-1.5 text-sm capitalize ${view === v ? "bg-white font-medium text-bg" : "text-muted hover:text-ink"}`}>{v}</button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => step(-1)} aria-label="Previous" className="rounded-full border border-line bg-panel p-2 text-muted hover:text-ink"><ChevronLeft size={15} /></button>
          <button onClick={() => setCursor(startOfDay(new Date()))} className="rounded-full border border-line bg-panel px-3.5 py-1.5 text-sm text-ink hover:bg-panel2">Today</button>
          <button onClick={() => step(1)} aria-label="Next" className="rounded-full border border-line bg-panel p-2 text-muted hover:text-ink"><ChevronRight size={15} /></button>
        </div>
        <h2 className="text-sm font-medium text-ink">{title}</h2>
        <span className="text-xs text-faint">{occ.length} run{occ.length === 1 ? "" : "s"} in view</span>
      </div>
      {msg && <p className="mb-4 rounded-2xl border border-line bg-panel px-4 py-3 text-sm text-ink">{msg}</p>}

      {routines.error ? <ErrorState message={routines.error} onRetry={routines.reload} />
      : !routines.data ? <Loading />
      : routines.data.length === 0 ? (
        <EmptyState title="No routines yet"
          body="A routine is work a coworker repeats on a schedule — a morning brief, a price check, a weekly report. Create the first one and it appears here."
          action={<button onClick={() => setCreating(true)} className="rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Create a routine</button>} />
      ) : (
        <>
          {view === "day" && (
            occ.length === 0
              ? <EmptyState title="Nothing runs this day" body="No enabled routine fires on this day. Try another day, or create a routine." />
              : <div className="space-y-2">{occ.map(occCard)}</div>
          )}
          {view === "week" && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
              {Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).map((d) => {
                const list = occ.filter((o) => sameDay(o.at, d));
                const today = sameDay(Date.now(), d);
                return (
                  <section key={d.getTime()} className={`rounded-3xl border p-3 ${today ? "border-gold/60 bg-panel" : "border-line bg-panel/60"}`}>
                    <h3 className={`mb-2.5 text-xs font-semibold uppercase tracking-wide ${today ? "text-gold" : "text-muted"}`}>{dayLabel(d)}{today ? " · today" : ""}</h3>
                    <div className="space-y-2">
                      {list.length === 0 ? <p className="py-3 text-center text-xs text-faint">—</p> : list.slice(0, 6).map(occCard)}
                      {list.length > 6 && <p className="text-center text-[11px] text-faint">+{list.length - 6} more</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          {view === "month" && (
            <div className="overflow-hidden rounded-3xl border border-line bg-panel">
              <div className="grid grid-cols-7 border-b border-line text-center text-[11px] font-semibold uppercase tracking-wide text-faint">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}
              </div>
              <div className="grid grid-cols-7">
                {Array.from({ length: ((range.from.getDay() + 6) % 7) + Math.round((range.to.getTime() - range.from.getTime()) / 86400000) }, (_, i) => {
                  const d = addDays(range.from, i - ((range.from.getDay() + 6) % 7));
                  const inMonth = d.getMonth() === cursor.getMonth();
                  const list = inMonth ? occ.filter((o) => sameDay(o.at, d)) : [];
                  return (
                    <button key={i} onClick={() => { setCursor(startOfDay(d)); setView("day"); }}
                      className={`min-h-[86px] border-b border-r border-line/60 p-2 text-left align-top hover:bg-panel2 ${inMonth ? "" : "opacity-35"}`}>
                      <span className={`text-xs ${sameDay(Date.now(), d) ? "rounded-full bg-gold px-1.5 py-0.5 font-semibold text-black" : "text-muted"}`}>{d.getDate()}</span>
                      <span className="mt-1.5 block space-y-1">
                        {list.slice(0, 3).map((o) => (
                          <span key={o.routine.id + o.at} className="block truncate rounded-md bg-panel2 px-1.5 py-0.5 text-[11px] text-ink">{time(o.at)} {o.routine.name}</span>
                        ))}
                        {list.length > 3 && <span className="block text-[11px] text-faint">+{list.length - 3} more</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <h2 className="mb-3 mt-10 text-lg font-semibold text-ink">All routines</h2>
          <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-panel">
            {routines.data.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <BotAvatar color={chatColor(r.chatId)} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{r.name} {!r.enabled && <span className="ml-1 rounded-full bg-panel2 px-2 py-0.5 text-[11px] text-muted">paused</span>}</p>
                  <p className="truncate text-xs text-muted">{describeSchedule(effectiveSchedule(r), r.tz || "UTC")} · {chatName(r.chatId)}
                    {r.enabled && r.nextRunAt ? ` · next ${new Date(r.nextRunAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
                    {r.lastRunAt ? ` · last ran ${new Date(r.lastRunAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : " · never ran yet"}</p>
                </div>
                <button onClick={() => void runNow(r)} disabled={busy === r.id}
                  className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[13px] text-ink hover:bg-panel2 disabled:opacity-50">
                  {busy === r.id ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run now
                </button>
                <button onClick={() => void toggle(r)} disabled={busy === r.id}
                  className="rounded-full border border-line px-3 py-1.5 text-[13px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-50">
                  {r.enabled ? "Pause" : "Resume"}
                </button>
                <button onClick={() => openWorkspaceChat(r.chatId)}
                  className="rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90">Open chat</button>
              </div>
            ))}
          </div>
        </>
      )}

      {creating && user && (
        <NewRoutine chats={(chats.data ?? []).filter((c) => !c.archived)} uid={user.uid}
          onClose={() => setCreating(false)}
          onDone={() => { setCreating(false); routines.reload(); setMsg("Routine created. It is on the calendar above."); }} />
      )}
    </SurfaceShell>
  );
}

const PRESETS = [
  { label: "Every day", dow: "*" },
  { label: "Weekdays (Mon–Fri)", dow: "1-5" },
  { label: "Every Monday", dow: "1" },
  { label: "Every Friday", dow: "5" },
] as const;

function NewRoutine({ chats, uid, onClose, onDone }: {
  chats: Array<{ id: string; agentName: string; agentColor: any }>; uid: string; onClose: () => void; onDone: () => void;
}) {
  const [chatId, setChatId] = useState(chats[0]?.id ?? "");
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [preset, setPreset] = useState(0);
  const [at, setAt] = useState("09:00");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = "w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";

  const submit = async () => {
    if (!chatId) { setErr("Pick a coworker first — create one in chat if you have none."); return; }
    if (!name.trim() || instructions.trim().length < 5) { setErr("Give it a name and say what to do on every run."); return; }
    const [h, m] = at.split(":").map(Number);
    if (!Number.isInteger(h) || !Number.isInteger(m)) { setErr("Pick a time."); return; }
    setBusy(true); setErr("");
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      await createRoutine(uid, {
        chatId, name: name.trim(), instructions: instructions.trim(), everyMinutes: 1440, startAt: Date.now(),
        schedule: { kind: "cron", expr: `${m} ${h} * * ${PRESETS[preset].dow}`, tz }, tz,
        mode: "auto", toChat: true, notify: "always",
      });
      onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not create it."); setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-line bg-panel p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">New routine</h2>
            <p className="mt-0.5 text-xs text-muted">It runs on its own and reports into the coworker&apos;s chat. Pause or edit it any time.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
        </div>
        <div className="mt-4 space-y-3">
          <label className="block text-xs text-muted">Coworker
            <select value={chatId} onChange={(e) => setChatId(e.target.value)} className={`${input} mt-1`}>
              {chats.length === 0 && <option value="">No coworkers yet — create one in chat</option>}
              {chats.map((c) => <option key={c.id} value={c.id}>{c.agentName || "Agent"}</option>)}
            </select>
          </label>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Name, e.g. Morning brief" className={input} />
          <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4}
            placeholder="What should it do on every run? e.g. Check my inbox and calendar, then send me the 5 things that matter today." className={input} />
          <div className="flex gap-2">
            <select value={preset} onChange={(e) => setPreset(Number(e.target.value))} className={input} aria-label="Days">
              {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
            </select>
            <input type="time" value={at} onChange={(e) => setAt(e.target.value)} className={`${input} w-36`} aria-label="Time" />
          </div>
          {err && <p className="rounded-xl border border-red-900/50 bg-red-950/30 px-3 py-2 text-xs text-red-200">{err}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-panel2">Cancel</button>
            <button onClick={() => void submit()} disabled={busy} className="flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
              {busy && <Loader2 size={14} className="animate-spin" />} Create routine
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
