import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { cleanInput, listPublished, publishArtifact, unpublishArtifact } from "@/lib/artifacts-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

export async function POST(req: Request) {
  try {
    const body = await readBody(req, { maxBytes: 1_600_000 });
    const uid = String(body.uid);
    const action = String(body.action || "list");
    const chatId = String(body.chatId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    if (action === "publish") {
      const a = cleanInput(body.artifact);
      if (!a) return fail("There is nothing to publish.");
      return NextResponse.json(await publishArtifact(uid, chatId, a));
    }
    if (action === "unpublish") {
      const artId = String(body.id || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
      return NextResponse.json({ ok: await unpublishArtifact(uid, chatId, artId) });
    }
    if (action === "list") return NextResponse.json({ items: await listPublished(uid) });
    return fail("Unknown action.");
  } catch (e) {
    const m = e instanceof Error ? e.message : "Artifacts failed.";
    const status = (e as { status?: number })?.status ?? requestStatus(e);
    return fail(m, status);
  }
}
