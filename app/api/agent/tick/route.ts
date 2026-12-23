import { NextResponse } from "next/server";
import { cronDenied } from "@/lib/cron-auth";
import { kick, store } from "@/lib/agent/worker";
import { appBaseUrl } from "@/lib/voice-server";
import { planTick } from "@/lib/agent/actions";
import { tickBusiness } from "@/lib/business-server";
import { tickWatchers } from "@/lib/watchers-server";
import { tickMeetings } from "@/lib/meetings-server";
import { tickCalendar } from "@/lib/calendar-server";
import { tickTeamRuns } from "@/lib/team-server";
import { tickGroupTurns } from "@/lib/group-server";
import { tickGoals } from "@/lib/goals-server";
import { tickResearch } from "@/lib/research-server";
import { flushEmailQueue } from "@/lib/resend-server";
import type { Reply } from "@/lib/agent/types";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// Called every few minutes by the scheduler (same secret as the routines). It wakes up everything that is waiting on a clock:
//   - a slice that died (lease expired)            -> the run continues from its last save
//   - a run held by a budget latch                 -> continues when the limit has reset
//   - a takeover with no heartbeat / past 15 min   -> the screen is handed back to the agent
//   - a card nobody answered before it expired (24 hours; login 30 min, code 5 min) -> the agent is told, and wraps up
//   - a group chat turn that is waiting for a teammate    -> finished work runs are posted in the chat, the next teammate speaks
//   - a Business Hub team job                       -> the next steps start, finished ones are collected
//   - a calendar meeting about to start             -> the notetaker joins it (when the owner turned auto-join on); open meetings move forward
//   - the owner's calendar                          -> kept up to date; a brief before each meeting; the plan for the day every morning
//   - the owner's goals                             -> finished work sessions are settled (proof checked, owner told), due goals start their next session
export async function POST(req: Request) {
  const denied = cronDenied(req);
  if (denied) return denied;
  const S = store();
  const now = Date.now();
  let site = "";
  try { site = appBaseUrl(req); } catch { site = new URL(req.url).origin; }
  const out = { checked: 0, resumed: 0, waiting: 0, handedBack: 0, timedOut: 0, cleared: 0 };
  try {
    for (const q of await S.dueQueue(now, 25)) {
      out.checked++;
      const run = await S.getRun(q.uid, q.id);
      if (!run || ["done", "error", "stopped"].includes(run.status)) { await S.clearQueue(q.id); out.cleared++; continue; }
      const go = () => kick(q.uid, q.id, run.chatId, run.origin || site);
      const answer = async (reply: Reply, extra: Record<string, unknown> = {}) => {
        // exactly once: if the owner answered at the same moment, their answer wins
        const claimed = run.pending ? await S.claimReply(q.uid, q.id, run.pending.id, reply, extra) : false;
        if (!claimed) await S.setQueue(q.uid, q.id, "run", now + 90_000);
        go();
      };

      const plan = planTick(run, run.status === "budget" ? await S.readLatch(q.uid) : null, now);
      switch (plan.do) {
        case "clear": await S.clearQueue(q.id); out.cleared++; break;
        case "resume": await S.setQueue(q.uid, q.id, "run", now + 90_000); go(); out.resumed++; break;
        case "wait": await S.setQueue(q.uid, q.id, plan.kind, plan.at); out.waiting++; break;
        case "requeue": {
          const moved = await S.continueBudget(q.uid, q.id, false);
          if (moved) { go(); out.resumed++; } else { await S.clearQueue(q.id); out.cleared++; }
          break;
        }
        case "answer":
          await answer(plan.reply, plan.takeover ? { takeover: plan.takeover } : {});
          out[plan.counted]++; break;
      }
    }
    // Business Hub teams working in the background: start the next steps, collect finished ones, post the report
    const business = await tickBusiness(site, now).catch(() => ({ checked: 0 }));
    // Proactive watchers (mail / calendar / GitHub / routines -> proposals) and dashboard team runs that work in the background
    const watchers = await tickWatchers(site, now).catch(() => ({ checked: 0, sent: 0 }));
    const teams = await tickTeamRuns(site, now).catch(() => ({ checked: 0 }));
    const groups = await tickGroupTurns(site, now).catch(() => ({ checked: 0 }));
    // The meeting notetaker: join calendar meetings that are about to start, follow the open ones, catch a missed "meeting is over" message
    const meetings = await tickMeetings(site, now).catch(() => ({ joined: 0, refreshed: 0 }));
    const calendar = await tickCalendar(now).catch(() => ({ users: 0, synced: 0, briefs: 0, agendas: 0 }));
    // Long-term goals: settle finished work sessions, start the ones that are due (cadence, quiet hours and budgets are checked inside)
    const goals = await tickGoals(site, now).catch(() => ({ checked: 0, started: 0, settled: 0, released: 0, needsOwner: 0 }));
    // Proactive read-only research: the morning scan of mail, calendar and leads (read tools only), and collecting the finished ones
    const research = await tickResearch(site, now).catch(() => ({ checked: 0, started: 0, settled: 0 }));
    // coworker-email replies queued past the free daily cap send when it resets
    const email = await flushEmailQueue().catch(() => ({ sent: 0 }));
    return NextResponse.json({ ok: true, ...out, business, watchers, teams, groups, meetings, calendar, goals, research, email });
  } catch (err) {
    return NextResponse.json({ ok: false, ...out, error: publicError(err, "Agent tick failed.") }, { status: 500 });
  }
}
