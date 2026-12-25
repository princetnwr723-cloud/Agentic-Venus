"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, Archive, Bell, Brain, CalendarClock, Check, ChevronRight, Clock, Command, Copy, Fingerprint, Globe, Heart, KeyRound, LayoutDashboard, LayoutGrid, List, Mail, MapPin, MessageCircle, Monitor, Pencil, Plug, Puzzle, RefreshCw, ShieldCheck, Users, X, Zap } from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";
import BotAvatar from "@/components/BotAvatar";
import AvatarEditor from "@/components/AvatarEditor";
import { auth, db } from "@/lib/firebase";
import { avatarFor, setAvatarOverride, useAvatarStore } from "@/lib/avatar-activity";
import { browserCreate, browserOverview } from "@/lib/mail-browser";
import type { AvatarColor } from "@/lib/bots";
import { setBuddySize, useBuddySize, type BuddySize } from "@/lib/mobile-ui";
import { friendlyErrorText } from "@/lib/friendly-error";
import CoworkerEmailCard from "@/components/dashboard/CoworkerEmailCard";
import { watchChatRuns, type RunView } from "@/lib/agent/client";
import { registerBackHandler } from "@/lib/back-stack";

type MailItem = { id: string; from: string; domain: string; subject: string; at: string; intro: string; body: string; codes: string[]; links: string[] };
type Service = { domain: string; mails: number; lastAt: string; lastSubject: string; codes: string[]; used: boolean };
type LogRow = { at: number; kind: string; site: string; text: string };
type Overview = { enabled: boolean; address: string | null; mails: MailItem[]; services: Service[]; log: LogRow[]; mailError?: string };

const when = (v: string | number) => { const d = new Date(v); return isNaN(d.getTime()) ? "" : d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };

export default function IdentityPanel({
  open, onClose, chatId, uid, scheduledCount, name, color, presetRole, role, model, plugins, memories, skills, computer, getToken, onEmailCreated,
  onApps, onSkills, onKnowledge, onRoutines, onArchive,
}: {
  open: boolean; onClose: () => void; chatId: string;
  /** owner id, for the live task list of this chat */
  uid?: string;
  /** enabled routines for this chat; the scheduled row is hidden when this is not given or zero */
  scheduledCount?: number;
  name: string; color: AvatarColor; presetRole?: string; role: string; model: string;
  plugins: string[]; memories: number; skills: number; computer: string; getToken: () => Promise<string>;
  onEmailCreated: (placeholder: string) => void;
  /** shortcuts: its apps, its skills, what it knows (memory), its routines */
  onApps?: () => void; onSkills?: () => void; onKnowledge?: () => void; onRoutines?: () => void;
  /** tuck this coworker away (Settings → Archived brings it back) */
  onArchive?: () => void;
}) {
  const [tab, setTab] = useState<"activity" | "access" | "computer" | "routines" | "identity">("activity");
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [openMail, setOpenMail] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunView[]>([]);
  const [openRun, setOpenRun] = useState<RunView | null>(null);
  const [copied, setCopied] = useState("");

  useAvatarStore();
  const buddySize = useBuddySize();
  const shown = avatarFor(chatId, color);
  const [draftAv, setDraftAv] = useState<AvatarColor>(color);
  const [savingAv, setSavingAv] = useState(false);
  const [savedAv, setSavedAv] = useState(false);

  const call = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await getToken()) }, body: JSON.stringify({ action, chatId, ...extra }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error || "Request failed.");
    return d;
  }, [chatId, getToken]);

  const load = useCallback(async () => {
    setBusy(true); setErr("");
    let d: Overview | null = null;
    try { d = await call("overview"); } catch (e) { setErr(friendlyErrorText(e, "Could not load.")); }
    // If the server cannot reach the mailbox service, read the inbox from this browser (works for inboxes created here).
    if (d && d.mailError) {
      const raw = localStorage.getItem("av:mail:" + chatId);
      if (raw) {
        try { d = { ...d, ...(await browserOverview(JSON.parse(raw))), mailError: undefined }; } catch { /* keep the server data and its error */ }
      }
    }
    if (d) setData(d);
    setBusy(false);
  }, [call, chatId]);

  useEffect(() => { if (open) { setData(null); setEditing(false); setTab("activity"); setOpenRun(null); void load(); } }, [open, chatId, load]);
  // Phone back button closes the profile first, never leaves the app under it.
  useEffect(() => { if (!open) return; return registerBackHandler(onClose); }, [open, onClose]);
  // this chat's tasks, live: a Working row turns Complete by itself
  useEffect(() => {
    if (!open) return;
    const owner = uid || auth.currentUser?.uid;
    if (!owner) { setRuns([]); return; }
    return watchChatRuns(owner, chatId, setRuns);
  }, [open, uid, chatId]);
  // keep an open task sheet in step with the live row
  useEffect(() => {
    setOpenRun((cur) => (cur ? runs.find((r) => r.id === cur.id) ?? cur : cur));
  }, [runs]);
  useEffect(() => { if (open) setDraftAv(avatarFor(chatId, color)); }, [open, chatId, color]);
  if (!open) return null;

  const copy = (v: string) => { navigator.clipboard?.writeText(v); setCopied(v); setTimeout(() => setCopied(""), 1200); };

  async function saveAvatar() {
    const uid = auth.currentUser?.uid;
    if (!uid) { setErr("Please sign in again."); return; }
    setSavingAv(true); setErr("");
    try {
      await updateDoc(doc(db, "users", uid, "chats", chatId), { agentColor: draftAv });
      setAvatarOverride(chatId, draftAv);
      setSavedAv(true);
      setTimeout(() => setSavedAv(false), 1500);
    } catch (e) {
      setErr(friendlyErrorText(e, "Could not save the avatar."));
    }
    setSavingAv(false);
  }

  async function enable() {
    setBusy(true); setErr("");
    try {
      const d = await call("enable");
      onEmailCreated(String(d.placeholder));
      await load();
      return;
    } catch (e1) {
      try {
        // The server's network can be blocked by the mailbox services: create the inbox from this browser instead.
        const b = await browserCreate();
        const d = await call("adopt", b);
        localStorage.setItem("av:mail:" + chatId, JSON.stringify(b));
        onEmailCreated(String(d.placeholder));
        await load();
        return;
      } catch (e2) {
        setErr(friendlyErrorText(e1, "That could not be set up just now. Please try again in a moment.")); console.error("[identity] enable failed", e1, e2);
      }
    }
    setBusy(false);
  }
  const today = new Date();
  const stamp = `${String(today.getMonth() + 1).padStart(2, "0")}.${String(today.getDate()).padStart(2, "0")}.${String(today.getFullYear()).slice(2)}`;
  const isToday = (t: number) => new Date(t).toDateString() === today.toDateString();
  const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
  const TITLE: Record<string, string> = { created: "Inbox created", mail: "Mail arrived", otp: "Code arrived", used: "Email used" };
  const log = data?.log ?? [];
  const logGroups = [
    { title: "Today", rows: log.filter((l) => isToday(l.at)) },
    { title: "Earlier", rows: log.filter((l) => !isToday(l.at)) },
  ].filter((g) => g.rows.length > 0);

  // ---- task list (Prince's profile photos, 23 Dec 2026) ----
  const runState = (r: RunView): { label: string; pill: string; sub: string; icon: React.ReactNode } => {
    if (r.status === "done") return { label: "Complete", pill: "bg-[#1fdc63] text-[#04130a]", sub: (r.result || "Complete").replace(/\s+/g, " ").slice(0, 90), icon: <Check size={22} strokeWidth={3} /> };
    if (r.status === "error") return { label: "Stopped", pill: "bg-red-500/20 text-red-300", sub: (r.error?.message || "The task failed.").replace(/\s+/g, " ").slice(0, 90), icon: <AlertTriangle size={20} /> };
    if (r.status === "stopped") return { label: "Stopped", pill: "bg-white/15 text-white/80", sub: "Stopped", icon: <Command size={22} /> };
    if (r.status === "paused" && r.pending) return { label: "Waiting for you", pill: "bg-amber-400 text-[#241a02]", sub: "Waiting for you", icon: <Command size={22} /> };
    if (r.status === "budget") return { label: "On hold", pill: "bg-amber-400 text-[#241a02]", sub: (r.error?.message || "On hold").replace(/\s+/g, " ").slice(0, 90), icon: <Command size={22} /> };
    return { label: "Working", pill: "bg-amber-400 text-[#241a02]", sub: "Working on it", icon: <Command size={22} /> };
  };
  const runGroups = [
    { title: "Today", rows: runs.filter((r) => isToday(r.createdAt)) },
    { title: "Earlier", rows: runs.filter((r) => !isToday(r.createdAt)) },
  ].filter((g) => g.rows.length > 0);

  // every tool that used to sit behind the three dots in the chat header lives here now
  const openTool = (key: string) => { onClose(); window.setTimeout(() => window.dispatchEvent(new CustomEvent("venus:tool", { detail: key })), 180); };
  const tools: Array<{ title: string; items: Array<{ key: string; label: string; hint: string; icon: React.ReactNode }> }> = [
    { title: "Work", items: [
      { key: "pc", label: "Browser", hint: "Its own computer", icon: <Globe size={20} /> },
      { key: "team", label: "Team", hint: "Add teammates", icon: <Users size={20} /> },
      { key: "autopilot", label: "Autopilot", hint: "Proposals, meetings, team", icon: <Bell size={20} /> },
      { key: "runs", label: "Runs", hint: "Background tasks", icon: <Activity size={20} /> },
      { key: "vmaps", label: "Vmaps", hint: "Maps and leads", icon: <MapPin size={20} /> },
    ] },
    { title: "Create", items: [
      { key: "artifacts", label: "Artifacts", hint: "Pages, apps, slides, videos", icon: <LayoutDashboard size={20} /> },
    ] },
    { title: "Brain and access", items: [
      { key: "skills", label: "Memory and skills", hint: "What it knows", icon: <Brain size={20} /> },
      { key: "connectors", label: "Connectors", hint: plugins.length ? `${plugins.length} connected` : "Link your tools", icon: <Plug size={20} /> },
      { key: "vpassword", label: "vPassword", hint: "Logins and cards vault", icon: <KeyRound size={20} /> },
    ] },
  ];

  const tabs = [
    { k: "activity", label: "Activity", icon: <List size={26} /> },
    { k: "access", label: "Access", icon: <ShieldCheck size={26} /> },
    { k: "computer", label: "Computer", icon: <Monitor size={26} /> },
    { k: "routines", label: "Routines", icon: <Clock size={26} /> },
    { k: "identity", label: "Identity", icon: <Fingerprint size={26} /> },
  ] as const;

  const group = "ip-group";
  const err1 = "mb-4 whitespace-pre-wrap break-words rounded-2xl border border-red-900/50 bg-red-950/40 px-4 py-3 text-sm text-red-300";

  return (
    <div className="ip-root" onClick={onClose}>
      <aside className="ip-sheet cc-in" role="dialog" aria-modal="true" aria-label={`${name}'s profile`} onClick={(e) => e.stopPropagation()}>
        <div className="ip-bar">
          <button type="button" onClick={() => (editing ? setEditing(false) : onClose())} aria-label={editing ? "Back" : "Close"} className="ip-round press"><X size={26} /></button>
          <button type="button" onClick={load} aria-label="Refresh" title="Refresh" className="ip-round press"><RefreshCw size={22} className={busy ? "animate-spin" : ""} /></button>
        </div>

        <div className="ip-hero">
          <div className="ip-avatar">
            <span className="ip-avatar-disc"><BotAvatar color={shown} size={150} /></span>
            <button type="button" onClick={() => setEditing(true)} aria-label="Edit avatar" className="ip-pencil press"><Pencil size={26} /></button>
          </div>
          <h2 className="ip-name">{name}</h2>
          <p className="ip-status"><span className="ip-bolt"><Zap size={17} fill="currentColor" /></span>{plugins.length || data?.address ? "Connected" : "Ready"}</p>
        </div>

        {!editing && (
          <div className="ip-tabs" role="tablist" aria-label="Profile sections">
            {tabs.map((t) => (
              <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} aria-label={t.label} title={t.label} onClick={() => setTab(t.k)} className={`ip-tab press ${tab === t.k ? "on" : ""}`}>{t.icon}</button>
            ))}
          </div>
        )}

        <div className="ip-body">
          {err && <p className={err1}>{err}</p>}
          {data?.mailError && <p className={err1}>{friendlyErrorText(data.mailError, "The mailbox service could not be reached just now. Please try again in a moment.")}</p>}

          {editing && (
            <div>
              <AvatarEditor value={draftAv} onChange={setDraftAv} />
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button type="button" onClick={() => { setDraftAv(shown); setEditing(false); }} className="ip-btn press">Cancel</button>
                <button type="button" onClick={saveAvatar} disabled={savingAv} className="ip-btn ip-btn-main press disabled:opacity-50">{savingAv ? "Saving…" : savedAv ? "Saved ✓" : "Save avatar"}</button>
              </div>
            </div>
          )}

          {!editing && tab === "activity" && (
            <div>
              {typeof scheduledCount === "number" && scheduledCount > 0 && (
                <button type="button" onClick={() => { onClose(); onRoutines?.(); }} className="ip-act press mb-6 w-full text-left">
                  <span className="ip-act-ic"><CalendarClock size={22} /></span>
                  <span className="min-w-0 flex-1">
                    <b>{scheduledCount} scheduled task{scheduledCount === 1 ? "" : "s"}</b>
                    <span>Repeats on schedule</span>
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-faint" />
                </button>
              )}

              {runGroups.length === 0 && logGroups.length === 0 && (
                <p className="ip-empty">{busy ? "Loading…" : `Nothing yet. What ${name} does shows up here.`}</p>
              )}

              {runGroups.map((g) => (
                <section key={g.title} className="mb-6">
                  <h3 className="ip-h">{g.title}</h3>
                  <ul className="space-y-5">
                    {g.rows.map((r) => {
                      const st = runState(r);
                      return (
                        <li key={r.id}>
                          <button type="button" onClick={() => setOpenRun(r)} className="ip-act press w-full text-left" aria-label={`Open task: ${r.task.slice(0, 80)}`}>
                            <span className="ip-act-ic">{st.icon}</span>
                            <span className="min-w-0 flex-1">
                              <b className="truncate">{r.task.replace(/\s+/g, " ").slice(0, 90) || "Task"}</b>
                              <span className="truncate">{st.sub}</span>
                              <time>{isToday(r.createdAt) ? clock(r.createdAt) : when(r.createdAt)}</time>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              {log.length > 0 && (
                <section className="mb-6">
                  <h3 className="ip-h">{runs.length > 0 ? "Email activity" : "Today"}</h3>
                  <ul className="space-y-5">
                    {log.map((l, i) => (
                      <li key={`${l.at}-${i}`} className="ip-act">
                        <span className="ip-act-ic"><Mail size={20} /></span>
                        <span className="min-w-0">
                          <b>{TITLE[l.kind] ?? l.kind}</b>
                          <span>{l.site}{l.text ? `: ${l.text}` : ""}</span>
                          <time>{isToday(l.at) ? clock(l.at) : when(l.at)}</time>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {(data?.services.length ?? 0) > 0 && (
                <section>
                  <h3 className="ip-h">Services that used this email</h3>
                  <div className={group}>
                    {data?.services.map((sv) => (
                      <div key={sv.domain} className="ip-line">
                        <span className="min-w-0 flex-1"><b>{sv.domain}</b><small>{sv.mails} mail{sv.mails === 1 ? "" : "s"}{sv.used ? ", signed up by the agent" : ""}{sv.lastSubject ? `. Last: ${sv.lastSubject}` : ""}</small></span>
                        {sv.codes.length > 0 && <span className="ip-code">{Array.from(new Set(sv.codes))[0]}</span>}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {!editing && tab === "access" && (
            <div>
              {tools.map((g) => (
                <section key={g.title} className="mb-6">
                  <h3 className="ip-h">{g.title}</h3>
                  <div className={group}>
                    {g.items.map((t) => (
                      <button key={t.key} type="button" onClick={() => openTool(t.key)} className="ip-line ip-tool press">
                        <span className="ip-ic">{t.icon}</span>
                        <span className="min-w-0 flex-1 text-left"><b>{t.label}</b><small>{t.hint}</small></span>
                        <ChevronRight size={18} className="shrink-0 text-faint" />
                      </button>
                    ))}
                  </div>
                </section>
              ))}
              <section>
                <h3 className="ip-h">Group</h3>
                <div className={group}>
                  <div className="ip-line">
                    <span className="min-w-0 flex-1"><b>Works alone</b><small>This agent works on its own. Drag its buddy onto another buddy in the list to create a group — then they will work together, each with its own browser.</small></span>
                  </div>
                </div>
              </section>
            </div>
          )}

          {!editing && tab === "computer" && (
            <div>
              <div className={`${group} mb-6`}>
                <div className="ip-line"><span className="text-muted">Computer</span><span className="ml-auto text-right text-ink">{computer}</span></div>
                <div className="ip-line"><span className="text-muted">Model</span><span className="ml-auto text-right text-ink">{model}</span></div>
                <button type="button" onClick={() => openTool("pc")} className="ip-line ip-tool press"><span className="ip-ic"><Globe size={20} /></span><span className="flex-1 text-left"><b>Open the browser</b></span><ChevronRight size={18} className="text-faint" /></button>
              </div>

              <h3 className="ip-h">Email</h3>
              {!data?.address ? (
                <div className="ip-card">
                  <p className="text-[15px] leading-relaxed text-muted">{name} has no email of its own yet. It gets a free temporary inbox to sign up for services and read verification codes. Your real email is never used.</p>
                  <button type="button" onClick={enable} disabled={busy} className="ip-btn ip-btn-main press mt-4 w-full disabled:opacity-50">{busy ? "Creating…" : "Create the agent's email"}</button>
                </div>
              ) : (
                <>
                  <div className="ip-card mb-4 flex items-center gap-3">
                    <Mail size={18} className="shrink-0 text-gold" />
                    <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{data.address}</span>
                    <button type="button" onClick={() => copy(data.address as string)} aria-label="Copy email" className="text-muted hover:text-ink">{copied === data.address ? <span className="text-xs">Copied</span> : <Copy size={17} />}</button>
                  </div>
                  <p className="ip-sub">Inbox ({data.mails.length})</p>
                  {data.mails.length === 0 && <p className="ip-empty">Nothing has arrived yet.</p>}
                  <div className={group}>
                    {data.mails.map((m) => (
                      <div key={m.id}>
                        <button type="button" onClick={() => setOpenMail(openMail === m.id ? null : m.id)} className="ip-line ip-tool press w-full">
                          <span className="min-w-0 flex-1 text-left">
                            <small className="!mt-0 flex justify-between gap-2"><span className="truncate">{m.from}</span><span className="shrink-0">{when(m.at)}</span></small>
                            <b className="truncate">{m.subject || "(no subject)"}</b>
                            {m.codes.length > 0 && <small className="text-gold">Code: {m.codes.join(", ")}</small>}
                          </span>
                        </button>
                        {openMail === m.id && (
                          <div className="space-y-2 border-t border-line/60 px-4 py-3 text-sm">
                            {m.codes.map((c) => <button key={c} type="button" onClick={() => copy(c)} className="ip-code mr-2">{copied === c ? "copied" : c}</button>)}
                            <p className="whitespace-pre-wrap break-words text-muted">{m.body || m.intro}</p>
                            {m.links.length > 0 && <div className="break-all text-xs text-faint">{m.links.map((l) => <a key={l} href={l} target="_blank" rel="noreferrer" className="block underline">{l}</a>)}</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {!editing && tab === "routines" && (
            <div>
              <div className={group}>
                {([
                  ["Routines", "Schedule tasks it repeats", null, <CalendarClock key="r" size={20} />, onRoutines],
                  ["Apps", plugins.length ? plugins.join(", ") : "Free pack only", plugins.length, <LayoutGrid key="a" size={20} />, onApps],
                  ["Skills", "What it can do", skills, <Puzzle key="s" size={20} />, onSkills],
                  ["Knowledge", "Notes it keeps about you", memories, <Brain key="k" size={20} />, onKnowledge],
                ] as const).map(([label, hint, n, icon, go]) => (
                  <button key={label} type="button" disabled={!go} onClick={() => { onClose(); go?.(); }} className="ip-line ip-tool press disabled:opacity-50">
                    <span className="ip-ic">{icon}</span>
                    <span className="min-w-0 flex-1 text-left"><b>{label}</b><small className="truncate">{hint}</small></span>
                    {typeof n === "number" && n > 0 && <span className="ip-count">{n}</span>}
                    <ChevronRight size={18} className="shrink-0 text-faint" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!editing && tab === "identity" && (
            <div>
              <h3 className="ip-me">{name}</h3>
              <button type="button" onClick={() => setEditing(true)} className="ip-edit press"><Pencil size={22} /> Edit</button>

              <div className="ip-cards">
                <button type="button" onClick={() => { onClose(); onSkills?.(); }} className="ip-id ip-soul press" aria-label="Soul">
                  <b>SOUL</b><span>ACCESS WITH CARE</span>
                  <footer><em>{stamp}</em><Heart size={34} fill="currentColor" /></footer>
                </button>
                <button type="button" onClick={() => { onClose(); onKnowledge?.(); }} className="ip-id ip-mem press" aria-label="Memory">
                  <b>MEMORY</b><span>ACCESS WITH CARE</span>
                  <footer><em>{stamp}</em><MessageCircle size={34} fill="currentColor" /></footer>
                </button>
              </div>

              <h3 className="ip-h mt-6">Buddy size</h3>
              <div className={group}>
                <div className="ip-line">
                  <span className="min-w-0 flex-1"><b>Header buddy</b><small>How big {name} looks at the top of the chat</small></span>
                </div>
                <div className="flex gap-2 px-4 pb-4" role="radiogroup" aria-label="Buddy size">
                  {([["small", "Small", 30], ["medium", "Medium", 38], ["large", "Large", 46]] as Array<[BuddySize, string, number]>).map(([k, label, px]) => (
                    <button key={k} type="button" role="radio" aria-checked={buddySize === k} onClick={() => setBuddySize(k)}
                      className={`press flex flex-1 flex-col items-center justify-end gap-1.5 rounded-2xl border px-2 pb-2.5 pt-3 transition ${buddySize === k ? "border-violet-500 bg-violet-500/10" : "border-line bg-panel2/60"}`}>
                      <span className="flex h-[46px] items-end"><BotAvatar color={shown} size={px} /></span>
                      <span className={`text-[13px] font-semibold ${buddySize === k ? "text-violet-500" : "text-muted"}`}>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={`${group} mt-6`}>
                <div className="ip-line"><span className="text-muted">Role</span><span className="ml-auto max-w-[62%] text-right text-ink">{role || presetRole || "Not set yet"}</span></div>
                <div className="ip-line"><span className="text-muted">Email</span><span className="ml-auto max-w-[62%] truncate text-right text-ink">{data?.address ?? (data ? "Not created" : "…")}</span></div>
                <div className="ip-line"><span className="text-muted">Memory</span><span className="ml-auto text-right text-ink">{memories} notes, {skills} skills</span></div>
              </div>

              <div className="mt-6"><CoworkerEmailCard chatId={chatId} compact /></div>

              {onArchive && (
                <button type="button" onClick={() => { onClose(); onArchive(); }} className="ip-btn press mt-6 flex w-full items-center justify-center gap-2 text-muted">
                  <Archive size={16} /> Archive this coworker
                </button>
              )}
            </div>
          )}
        </div>

        {openRun && (
          <div className="absolute inset-0 z-10 flex items-end bg-black/55" onClick={() => setOpenRun(null)} role="presentation">
            <div
              className="cc-in max-h-[82%] w-full overflow-y-auto rounded-t-[28px] bg-panel px-5 pb-[max(1.5rem,var(--sab))] pt-3 shadow-2xl"
              role="dialog" aria-modal="true" aria-label="Task details"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-white/20" aria-hidden="true" />
              <div className="flex items-start gap-3">
                <span className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-[13px] font-semibold ${runState(openRun).pill}`}>{runState(openRun).label}</span>
                <button type="button" onClick={() => setOpenRun(null)} aria-label="Close task" className="press ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-ink"><X size={17} /></button>
              </div>
              <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug text-ink">{openRun.task.replace(/\s+/g, " ").slice(0, 180) || "Task"}</h3>
              <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-muted">
                {openRun.status === "done"
                  ? openRun.result || "Complete."
                  : openRun.status === "error" || openRun.status === "budget"
                    ? openRun.error?.message || openRun.task
                    : openRun.status === "stopped"
                      ? "Stopped."
                      : openRun.status === "paused" && openRun.pending
                        ? "Waiting for you in the chat."
                        : "Working on it. You can close this — it keeps going."}
              </p>
              <p className="mt-4 text-[13.5px] text-faint">{isToday(openRun.createdAt) ? clock(openRun.createdAt) : when(openRun.createdAt)}</p>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
