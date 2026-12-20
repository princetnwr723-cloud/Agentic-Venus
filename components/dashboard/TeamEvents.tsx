"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { MessageSquare } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import type { TeamMark } from "@/lib/chats";
import type { TeamRunDoc, TeamStepDoc } from "@/lib/steps";
import { byId, type Member } from "@/lib/team-catalog";
import { clearRunStatus, setRunStatus } from "@/lib/run-status";
import { beginActivity } from "@/lib/avatar-activity";

export const memberOf = (id: string): Member => byId(id) ?? (byId("chief") as Member);

/** The line above a teammate's answer in the main chat. */
export function FromDivider({ name }: { name: string }) {
  return (
    <div className="mb-3 flex items-center gap-3 text-[12px] text-faint">
      <span className="h-px flex-1 bg-line" />
      <span className="flex items-center gap-1.5"><MessageSquare size={13} aria-hidden="true" /> Message from {name}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** "Chief messaged Sage", "handed to Sage", "Sage is waiting for you": one compact card. */
export function TeamNote({ mark, content }: { mark: TeamMark; content: string }) {
  const m = memberOf(mark.member), chief = memberOf("chief");
  const title = mark.kind === "task" ? `Chief messaged ${m.name}` : mark.kind === "handoff" ? `Chief handed this to ${m.name}` : `${m.name} is waiting for you`;
  return (
    <div className={`flex w-fit max-w-full items-start gap-2.5 rounded-2xl border bg-panel px-3.5 py-2.5 ${mark.kind === "wait" ? "border-gold/60" : "border-line"}`}>
      <span className="flex shrink-0 items-center">
        {mark.kind !== "wait" && <><BotAvatar color={chief.color} size={24} animate={false} /><span className="mx-1 text-faint">→</span></>}
        <BotAvatar color={m.color} size={28} animate="hover" />
      </span>
      <details className="min-w-0 text-[13px]">
        <summary className="cursor-pointer list-none">
          <span className="font-semibold text-ink">{title}</span>
          <span className="line-clamp-2 break-words text-muted">{content.replace(/[*_`#]/g, "")}</span>
        </summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-muted">{content.replace(/[*_`#]/g, "")}</p>
      </details>
    </div>
  );
}

/** Who is busy right now. */
export function WorkingList({ steps }: { steps: TeamStepDoc[] }) {
  const busy = steps.filter((s) => s.status === "running");
  if (!busy.length) return null;
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <div role="status" className="space-y-2 rounded-2xl border border-line bg-panel p-3">
      <p className="text-[12px] text-faint">Team is working · {done} of {steps.length} steps done</p>
      {busy.map((s) => {
        const m = memberOf(s.member);
        return (
          <div key={s.i} className="flex items-center gap-3">
            <BotAvatar color={m.color} size={34} working />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink">{m.name} is working…</p>
              <p className="truncate text-[12px] text-muted">{s.task}</p>
            </div>
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
          </div>
        );
      })}
    </div>
  );
}

/** Live "who is working" card at the bottom of the chat, from the team run the server keeps. */
export function TeamWorking({ chatId }: { chatId: string }) {
  const { user } = useAuth();
  const [run, setRun] = useState<TeamRunDoc | null>(null);
  useEffect(() => {
    setRun(null);
    if (!user) return;
    return onSnapshot(doc(db, "users", user.uid, "teams", chatId), (s) => setRun((s.data()?.run as TeamRunDoc | undefined) ?? null), () => setRun(null));
  }, [user, chatId]);
  // while a team goal is open, the open chat also moves it forward, so it never depends on the scheduler alone
  const open = run?.status === "running" && Date.now() - run.startedAt < 24 * 3600_000;
  useEffect(() => {
    if (!open) return;
    const ask = () => { void fetch("/api/team/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "advance", chatId }) }).catch(() => {}); };
    ask();
    const t = setInterval(ask, 10_000);
    return () => clearInterval(t);
  }, [open, chatId]);
  // Status shows in ONE place only: under the buddy's name in the header.
  // This renders nothing in the chat; it only keeps the run moving and publishes the line.
  const live = Boolean(run && run.status === "running" && Date.now() - run.updatedAt <= 30 * 60_000);
  useEffect(() => {
    if (!live) return;
    setRunStatus("Team is working");
    const stop = beginActivity();
    return () => { stop(); clearRunStatus("Team is working"); };
  }, [live]);
  return null;
}
