import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { followCommand, typeCommand } from "@/lib/terminal-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const ID = /^[A-Za-z0-9_-]{4,160}$/;

// The signed-in person's own commands (background-job tokens are refused by readBody, so an agent cannot skip its approval here).
export async function POST(req: Request) {
  try {
    const b = await readBody(req, { maxBytes: 8 * 1024 });
    const uid = String(b.uid), chatId = String(b.chatId || ""), action = String(b.action || "");
    if (!ID.test(chatId)) return NextResponse.json({ error: "Valid chat id is required." }, { status: 400 });
    if (action === "run") await typeCommand(uid, chatId, String(b.command || ""), b.cwd ? String(b.cwd).slice(0, 500) : undefined);
    else if (action === "check" || action === "stop") await followCommand(uid, chatId, String(b.job || ""), action === "stop");
    else return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The command failed." }, { status: requestStatus(e) });
  }
}
