// Server-only. Tools the agent uses for: the owner's About details + Night/Light mode.
// They are "free" tools (always available in every chat). They only touch the owner's own data inside AgenticVenus.
import type { Def } from "./plugins";
import type { ToolCtx } from "./types";
import { getProfile, saveProfile, PROFILE_TEXT } from "@/lib/profile-server";

const need = (ctx: ToolCtx | undefined): ToolCtx => { if (!ctx) throw new Error("This tool only works from a chat."); return ctx; };
const s = (v: unknown, n = 300) => String(v ?? "").trim().slice(0, n);

export const OWNER_TOOLS: Def[] = [
  {
    name: "profile.get", risk: "read", params: "",
    description: "Read the owner's About details (name, mobile number, company, role, location, website, bio) and their theme (dark = Night mode, light = Light mode).",
    run: async (_a, _c, ctx) => {
      const p = await getProfile(need(ctx).uid);
      return PROFILE_TEXT.map((f) => `${f}: ${p[f] || "—"}`).join("\n") + `\ntheme: ${p.theme === "light" ? "light (Light mode)" : "dark (Night mode)"}`;
    },
  },
  {
    name: "profile.set", risk: "write", params: "name?:string, phone?:string, company?:string, role?:string, location?:string, website?:string, bio?:string, theme?:'dark'|'light' (dark = Night mode, light = Light mode). Only the fields the owner asked to change; '' clears a field.",
    description: "Change the owner's About details or switch Night / Light mode, when the owner asks (\"my number is …\", \"change my name\", \"night mode on\"). The owner approves it first. The screen updates by itself within seconds.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const patch: Record<string, unknown> = {};
      for (const k of [...PROFILE_TEXT, "theme"] as const) if (a[k] !== undefined) patch[k] = a[k];
      const p = await saveProfile(c.uid, patch);
      return `Saved. Now: name ${p.name || "—"}, phone ${p.phone || "—"}, company ${p.company || "—"}, role ${p.role || "—"}, location ${p.location || "—"}, website ${p.website || "—"}, theme ${p.theme ?? "dark"}.`;
    },
  },
];
