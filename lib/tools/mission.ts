import type { Def } from "./plugins";
import { VOICE_EXTRA_TOOLS } from "./voice-extra";

// Despite the file name this also holds the computer tools (pc.*): both are "start something that runs in the background".
const MISSION_LIST: Def[] = [
  {
    name: "mission.start", risk: "write",
    params: "goal:string (complete instructions), max_calls?:number (phone calls allowed, default 0), allow_writes?:boolean (may write to Sheets/CRM/send messages without asking each time), notify?:string[] (default: all connected channels), call_me?:boolean (phone the OWNER with the result when the mission is over; set it whenever the owner says call me / phone me / kaam ke baad call karna)",
    description: "Start a long MULTI-STEP mission that runs in the background on the server: research, many tool calls, phone calls one by one, updating sheets, then a report to the owner (chat / WhatsApp / Telegram / email). The owner approves it first and sees the limits you set. Put EVERY detail in `goal`: who, what, numbers, sheet name, how to report.",
    run: async (a, _cred, ctx) => {
      if (!ctx) throw new Error("Missions can only be started from a chat.");
      const { startMission } = await import("@/lib/mission");
      const r = await startMission(ctx.uid, {
        chatId: ctx.chatId, goal: String(a.goal ?? ""), maxCalls: Number(a.max_calls) || 0, allowWrites: a.allow_writes === true,
        notify: Array.isArray(a.notify) ? a.notify.map((x) => String(x)) : undefined,
        callOwner: typeof a.call_me === "boolean" ? a.call_me : undefined,
      });
      return `Mission ${r.id} started (up to ${r.maxCalls} calls, writes ${r.allowWrites ? "allowed" : "ask first"}, ${r.maxSteps} steps). It runs in the background; the report arrives in this chat and on the connected channels. Progress: Missions page.${r.callOwner ? " When it is over the agent phones the owner with the result." : ""}`;
    },
  },
  {
    name: "mission.status", risk: "read", params: "id?:string",
    description: "Recent missions with their status (or one by id).",
    run: async (a, _cred, ctx) => {
      if (!ctx) throw new Error("Not available here.");
      const { listMissions } = await import("@/lib/mission");
      const all = await listMissions(ctx.uid, 8);
      const one = String(a.id ?? "").trim();
      const rows = one ? all.filter((m) => m.id === one) : all;
      return rows.map((m) => `id=${m.id} · ${m.status} · step ${m.steps}/${m.maxSteps} · calls ${m.calls}/${m.maxCalls}\n   ${m.goal.slice(0, 140)}${m.result ? "\n   result: " + m.result.slice(0, 300) : ""}`).join("\n") || "No missions yet.";
    },
  },
  {
    name: "browser.run", risk: "write", params: "task:string (complete instructions)",
    description: "Start a task in the CLOUD BROWSER (a real Chrome with the owner's logins): open sites, fill forms, log in with the owner's saved vPassword logins, scrape, download, buy with an approved card. Runs in the cloud. Questions, login help and payment approvals reach the owner's chat apps and the final result is sent there.  Put EVERY detail in `task`: site, what to do, what result is wanted, any limits.",
    run: async (a, _cred, ctx) => {
      if (!ctx) throw new Error("Browser tasks can only be started from a chat.");
      // a meeting link is never opened in the cloud browser: the meeting bot (MeetingBaaS) is the only way into a call
      const { meetingJoinRequest, describeMeeting } = await import("@/lib/meetings-core");
      const link = meetingJoinRequest(String(a.task ?? ""));
      if (link) {
        const { joinMeeting, waitForBot } = await import("@/lib/meetings-server");
        const m = await joinMeeting(ctx.uid, { url: link.url, chatId: ctx.chatId });
        const live = (await waitForBot(ctx.uid, m.botId)) ?? m;
        const truth = describeMeeting({ ...live, providerStatus: (live as { baasStatus?: string }).baasStatus }, Date.now());
        return `The cloud browser was NOT used: a meeting is joined only by the meeting bot. A meeting bot was REQUESTED (id ${m.botId}); requesting it is NOT joining.\nREAL STATE (from MeetingBaaS, just now): ${truth.text}\nRULE: say the agent joined ONLY if the REAL STATE line starts with "IN THE CALL"; otherwise say exactly what it says. Next time use meeting.join.`;
      }
      const { queuePcTask } = await import("@/lib/pc-start-server");
      const id = await queuePcTask(ctx.uid, ctx.chatId, String(a.task ?? ""));
      return `Browser task ${id} is queued and starts in a moment. It runs in the cloud browser. The owner gets questions, approvals and the final result in the chat apps.`;
    },
  },
  {
    name: "browser.status", risk: "read", params: "",
    description: "What the background browser is doing right now (queued, running, latest steps).",
    run: async (_a, _cred, ctx) => {
      if (!ctx) throw new Error("Not available here.");
      const { pcStatusText } = await import("@/lib/pc-start-server");
      return pcStatusText(ctx.uid, ctx.chatId);
    },
  },
  {
    name: "browser.stop", risk: "write", params: "",
    description: "Stop the running or queued browser task of this chat.",
    run: async (_a, _cred, ctx) => {
      if (!ctx) throw new Error("Not available here.");
      const { stopPcTask } = await import("@/lib/pc-start-server");
      return stopPcTask(ctx.uid, ctx.chatId);
    },
  },
];

// the extra calling tools (Telnyx, real-time mode) are registered here so the tool registry needs no change
export const MISSION_TOOLS: Def[] = [...MISSION_LIST, ...VOICE_EXTRA_TOOLS];
