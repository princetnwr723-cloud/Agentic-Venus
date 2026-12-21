// Morning brief + self-wake tools. The agent can switch the brief on ("roz subah 8 baje brief bhejo"), preview it, and schedule
// its OWN follow-ups ("check this again in 40 minutes"). Server code is imported lazily to avoid import cycles.
import type { Def } from "./plugins";

const s = (v: unknown, n = 2000) => String(v ?? "").trim().slice(0, n);
const need = <T,>(ctx: T | undefined): T => { if (!ctx) throw new Error("This only works from a chat."); return ctx; };
const optBool = (v: unknown) => (v === undefined ? undefined : v === true || String(v).toLowerCase() === "true");

export const BRIEF_TOOLS: Def[] = [
  {
    name: "brief.setup", risk: "write",
    params: 'enabled?:boolean, time?:string ("08:00", "7:30am"), timezone?:string (IANA, e.g. Asia/Kolkata: ask the owner if unknown), weekdays_only?:boolean, sources?:string[] (gmail, calendar, github, routine, meeting), language?:"en"|"hinglish" (default "en"; set "hinglish" only if the owner explicitly asks for it), max_items?:number, self_wake?:boolean',
    description: "Switch the daily MORNING BRIEF on or off and set when it comes. Every day at that time the owner gets ONE message (chat + WhatsApp/Telegram/etc): today's calendar, mails that need an answer, code waiting for review, broken routines and the top 3 things to start with. Use it for 'roz subah brief', 'morning summary', 'daily briefing'.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const { saveBriefSettings, briefStatus } = await import("@/lib/brief-server");
      const { parseClock } = await import("@/lib/brief-core");
      const patch: Record<string, unknown> = {};
      if (a.enabled !== undefined) patch.enabled = optBool(a.enabled);
      else patch.enabled = true;
      if (a.time !== undefined) {
        const t = parseClock(s(a.time, 12));
        if (!t) throw new Error('Time not understood. Use a form like "08:00" or "7:30am".');
        patch.hour = t.hour; patch.minute = t.minute;
      }
      if (a.timezone !== undefined) patch.tz = s(a.timezone, 60);
      if (a.weekdays_only !== undefined) patch.weekdaysOnly = optBool(a.weekdays_only);
      if (Array.isArray(a.sources)) patch.sources = a.sources.map((x) => s(x, 12).toLowerCase());
      if (a.language !== undefined) patch.lang = s(a.language, 10).toLowerCase();
      if (a.max_items !== undefined) patch.maxItems = a.max_items;
      if (a.self_wake !== undefined) patch.selfWake = optBool(a.self_wake);
      await saveBriefSettings(c.uid, patch);
      if (a.timezone !== undefined) {
        const { getAdminDb } = await import("@/lib/firebase-admin");
        await getAdminDb().collection("users").doc(c.uid).collection("brief").doc("settings").set({ tzManual: true }, { merge: true });
      }
      return `Saved.\n${await briefStatus(c.uid)}${a.timezone === undefined ? "\nNOTE: no timezone was given, so the saved one is used. Ask the owner for theirs and fix it with brief.setup (timezone)." : ""}`;
    },
  },
  {
    name: "brief.now", risk: "read", params: "",
    description: "Build and send the morning brief right now (preview). It reads the owner's mail, calendar and GitHub, then posts the brief in this chat and the connected channels. Use it when the owner says 'brief dikhao' or after brief.setup to show how it looks.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const { runBriefForUser } = await import("@/lib/brief-server");
      const r = await runBriefForUser(c.uid, Date.now(), { force: true, chatId: c.chatId });
      return r.sent ? `The brief was sent (${r.mode === "ai" ? "written by the model" : "plain format"}). Do not repeat it in your answer; just ask if the owner wants to change the time or the sections.` : `The brief could not be sent: ${r.why}.`;
    },
  },
  {
    name: "brief.status", risk: "read", params: "",
    description: "Show whether the morning brief is on, at what time, what it last did and when it comes next.",
    run: async (_a, _c, ctx) => { const c = need(ctx); const { briefStatus } = await import("@/lib/brief-server"); return briefStatus(c.uid); },
  },
  {
    name: "brief.wake", risk: "read",
    params: "topic:string (short name of what you wait for), check:string (EXACT instructions: what to look at and what counts as news), in_minutes:number (5 to 1440), depth?:number (0 the first time; when you are woken by a wake, pass the number from its instructions)",
    description: "SELF-WAKE: schedule your OWN follow-up. Use it when something cannot be finished now but must not be forgotten ('check if Rahul replied', 'see if the deploy turned green', 'watch the price'). You wake up by yourself at that time, look with read-only tools, tell the owner only when there is news, and may ask for the next wake. Gaps grow (5, 10, 20, 40 ... minutes), a chain stops after 8 checks, at most 10 wakes wait at once. Never use it for things that need a fixed clock time (use routine.create).",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const { createWake } = await import("@/lib/brief-server");
      const w = await createWake(c.uid, c.chatId, { topic: s(a.topic, 100), check: s(a.check, 1200), inMinutes: a.in_minutes, depth: a.depth });
      return `Wake ${w.id} set for ${w.minutes} minutes from now (check ${w.depth + 1}). I will look by myself and only message the owner if there is news.`;
    },
  },
  {
    name: "brief.wakes", risk: "read", params: "",
    description: "List the self-wakes that are waiting in this chat.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const { listWakes } = await import("@/lib/brief-server");
      const { parseWakeName } = await import("@/lib/brief-core");
      const rows = (await listWakes(c.uid, c.chatId)).filter((r) => r.enabled !== false);
      return rows.length ? rows.map((r) => `id=${r.id} · check ${(parseWakeName(r.name)?.depth ?? 0) + 1} · ${parseWakeName(r.name)?.topic} · in ${Math.max(0, Math.round(((r.nextRunAt ?? 0) - Date.now()) / 60000))} min`).join("\n") : "No wakes waiting.";
    },
  },
  {
    name: "brief.cancel_wake", risk: "read", params: "id:string",
    description: "Cancel a self-wake (see brief.wakes for ids). Use it when the thing you were waiting for is finished.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const { cancelWake } = await import("@/lib/brief-server");
      return (await cancelWake(c.uid, c.chatId, s(a.id, 40))) ? "Wake cancelled." : "No wake with that id in this chat.";
    },
  },
];