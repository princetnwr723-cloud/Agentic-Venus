// Chief of Staff tools: any run (a chat message, WhatsApp, Telegram, a routine) can hand a big goal to the team, and ask how it is going.
// The team engine itself is lib/team-server.ts (plan, parallel steps, hand-over of a failed step, one honest report).
import type { Def } from "./plugins";

const s = (v: unknown, n = 2000) => String(v ?? "").trim().slice(0, n);
const need = <T,>(ctx: T | undefined): T => { if (!ctx) throw new Error("This only works from a chat."); return ctx; };

export const CHIEF_TOOLS: Def[] = [
  {
    name: "chief.delegate", risk: "write", params: "goal:string (the whole goal in plain words, with every fact the team needs)",
    description: "Hand a BIG goal (research + writing + a list + a follow-up, anything with several parts) to the Chief of Staff. Chief splits it, gives each part to the right specialist, runs independent parts in parallel on the server, hands a failed part to another teammate, and sends one honest report to this chat and the owner's channels. Use it when a goal has 3 or more different parts; do small jobs yourself.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const goal = s(a.goal, 2000);
      if (goal.length < 12) throw new Error("Give the goal in a full sentence.");
      const { launchTeamRun } = await import("@/lib/team-server");
      const id = await launchTeamRun(c.uid, { chatId: c.chatId, goal, origin: c.origin || c.baseUrl || "" });
      return `Chief took the goal (team run ${id}). It works on the server, so nothing has to stay open. The plan was posted to the chat and the report will come to the chat and the owner's channels. Do not wait for it: tell the owner it started and finish.`;
    },
  },
  {
    name: "chief.status", risk: "read", params: "",
    description: "How is the team's current goal going? Steps, who has them, what is done or stuck.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const { getAdminDb } = await import("@/lib/firebase-admin");
      const run = ((await getAdminDb().collection("users").doc(c.uid).collection("teams").doc(c.chatId).get()).data() as { run?: { id: string; goal: string; status: string; steps: Array<{ i: number; name: string; status: string; note?: string }> } } | undefined)?.run;
      if (!run) return "The team has no goal in this chat.";
      return `Team run ${run.id}: ${run.status}. Goal: ${run.goal.slice(0, 200)}\n` + run.steps.map((x) => `${x.i + 1}. ${x.name}: ${x.status}${x.note ? ` (${x.note.slice(0, 120)})` : ""}`).join("\n");
    },
  },
  {
    name: "chief.stop", risk: "write", params: "",
    description: "Stop the team's current goal (running steps are stopped, queued ones are skipped).",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const { getAdminDb } = await import("@/lib/firebase-admin");
      const { stopTeamRun } = await import("@/lib/team-server");
      const run = ((await getAdminDb().collection("users").doc(c.uid).collection("teams").doc(c.chatId).get()).data() as { run?: { id: string; status: string } } | undefined)?.run;
      if (!run || run.status !== "running") return "No team goal is running in this chat.";
      return (await stopTeamRun(c.uid, run.id)) ? "Stopped the team's goal." : "It had already ended.";
    },
  },
];
