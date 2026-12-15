import type { Def } from "./plugins";
import { jobCommand, runCommand } from "@/lib/terminal-server";

const need = <T,>(ctx: T | undefined): T => { if (!ctx) throw new Error("This tool only works from a chat."); return ctx; };

export const TERMINAL_TOOLS: Def[] = [
  {
    name: "terminal.run", risk: "write", params: "command:string (bash, up to 1000 characters), timeout?:number (seconds, default 600, max 1800)",
    description: "Run a shell command on your own cloud Linux computer (python3, node, git ...), inside the cloned repository if there is one. Use it for anything no other tool does: count, convert, analyse files, run code, tests and builds. Use it ONLY when the task really needs files or code. Never for browsing, searching the web or opening web pages: use the browser tools for those. Commands must not wait for input (use -y). Read the exit code; if it failed, fix the command and try again.",
    run: async (a, _c, ctx) => { const c = need(ctx); return runCommand(c.uid, c.chatId, String(a.command ?? ""), a.timeout); },
  },
  {
    name: "terminal.check", risk: "read", params: "job:string", description: "Wait for and read the output of a command that was still running.",
    run: async (a, _c, ctx) => { const c = need(ctx); return jobCommand(c.uid, c.chatId, String(a.job ?? ""), false); },
  },
  {
    name: "terminal.stop", risk: "read", params: "job:string", description: "Stop a command that is still running.",
    run: async (a, _c, ctx) => { const c = need(ctx); return jobCommand(c.uid, c.chatId, String(a.job ?? ""), true); },
  },
];
