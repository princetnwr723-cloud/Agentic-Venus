import { NextResponse } from "next/server";
import { backupComputerState } from "@/lib/e2b-server";
import { backupBrowserProfile } from "@/lib/browser-profile";
import { readBody, requestStatus } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const apiKey = String(body.apiKey || "");
    const sandboxId = String(body.sandboxId || "");
    const uid = String(body.uid || "");
    const chatId = String(body.chatId || "");
    if (!sandboxId || !uid || !chatId) {
      return NextResponse.json({ error: "sandboxId, uid and chatId are required." }, { status: 400 });
    }
    const [path, profileSaved] = await Promise.all([
      backupComputerState(apiKey, sandboxId, uid, chatId),
      backupBrowserProfile(apiKey, sandboxId, uid, chatId).catch(() => false), // encrypted logins / extensions; never blocks the main backup
    ]);
    return NextResponse.json({ ok: true, path, profileSaved, savedAt: Date.now() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Computer backup failed." }, { status: requestStatus(err) });
  }
}
