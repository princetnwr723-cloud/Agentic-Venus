import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { createSignedDownload } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// A private, short-lived download link for one of the owner's own files (chat attachments, files the agent made, computer replays).
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    if (body.action === "url") {
      const path = String(body.path || "");
      if (!path.startsWith(uid + "/") || path.includes("..")) return NextResponse.json({ error: "Not your file." }, { status: 403 });
      let url = await createSignedDownload(path);
      if (body.download) url += (url.includes("?") ? "&" : "?") + "download=" + encodeURIComponent(String(body.download));
      return NextResponse.json({ url });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Media request failed." }, { status: requestStatus(err) });
  }
}
