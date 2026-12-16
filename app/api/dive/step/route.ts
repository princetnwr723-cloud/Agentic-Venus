import { NextResponse } from "next/server";
import { verifyUser } from "@/lib/server-auth";
import { enforceUserLimit, requestStatus } from "@/lib/request";
import { callWithFallback } from "@/lib/ai-providers-server";
import { addTokens, assertTokens, estTokens } from "@/lib/billing-server";
import { buildDiveMessages, cleanInput, parseDiveReply, type DiveReply } from "@/lib/dive-core";
import { loadDiveModel } from "@/lib/dive-server";

export const runtime = "nodejs";
export const maxDuration = 30;

/** The phone asks this once before it starts: it wakes the server and checks the login, so the first real step is not slow. */
export async function GET(req: Request) {
  try {
    await verifyUser(req);
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sign in again." }, { status: 401 });
  }
}

/**
 * One Venus Dive step: the phone sends what is on the screen (a text list of UI elements, never a picture),
 * the model answers with up to 4 actions. Nothing from the screen is stored.
 */
export async function POST(req: Request) {
  try {
    const { uid } = await verifyUser(req);
    enforceUserLimit(req, uid);
    const input = cleanInput(await req.json().catch(() => ({})));
    await assertTokens(uid); // the plan's AI-token limit: answers 402 with a clear message when it is used up
    const m = await loadDiveModel(uid);

    let messages = buildDiveMessages(input);
    let reply: DiveReply | null = null, used = "", chars = 0, lastErr = "";
    for (let attempt = 0; attempt < 2 && !reply; attempt++) {
      const r = await callWithFallback({ provider: m.provider, apiKey: m.apiKey, model: m.model, messages, maxTokens: 700 }, m.fallbacks);
      used = r.used;
      chars += messages.reduce((n, x) => n + x.content.length, 0) + r.reply.length;
      try { reply = parseDiveReply(r.reply); }
      catch (e) {
        lastErr = e instanceof Error ? e.message : "bad answer";
        messages = [...messages, { role: "assistant", content: r.reply }, { role: "user", content: "Answer again with ONE JSON object only, no other text." }];
      }
    }
    await addTokens(uid, estTokens(chars));
    if (!reply) return NextResponse.json({ error: lastErr || "No usable answer." }, { status: 502 });
    return NextResponse.json({ ...reply, used }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status: requestStatus(e) });
  }
}
