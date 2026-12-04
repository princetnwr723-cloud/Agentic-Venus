import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { chatgptStatus, completeSignIn, disconnectChatgpt, startSignIn } from "@/lib/chatgpt-auth";
import { enforceUserLimit } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 30;

const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

// Sign in with ChatGPT: status / start / complete / disconnect. Only the signed-in person can use it (never a background job).
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = await authFromRequest(req, body?.uid);
    if (auth.job) return fail("Background jobs cannot change the ChatGPT sign-in.", 403);
    enforceUserLimit(req, auth.uid);

    switch (String(body?.action || "")) {
      case "status":
        return NextResponse.json(await chatgptStatus(auth.uid));
      case "start":
        return NextResponse.json(await startSignIn(auth.uid));
      case "complete":
        return NextResponse.json(await completeSignIn(auth.uid, String(body?.callback ?? "")));
      case "disconnect":
        await disconnectChatgpt(auth.uid);
        return NextResponse.json({ ok: true });
      default:
        return fail("Unknown action.");
    }
  } catch (err) {
    const status = (err as { status?: number })?.status;
    return fail(err instanceof Error ? err.message : "ChatGPT sign-in failed.", typeof status === "number" ? status : 400);
  }
}
