import { NextResponse } from "next/server";
import { connect } from "@/lib/e2b-server";
import { listBrowserFiles, putBrowserFile, readBrowserFile, typeIntoBrowser } from "@/lib/browser-profile";
import { readBody, requestStatus } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// The browser's file box (downloads / upload) and typing from a phone. One small route, four actions.
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const sandboxId = String(body.sandboxId || "");
    if (!sandboxId) return NextResponse.json({ error: "Missing sandbox id." }, { status: 400 });
    const sb = await connect(String(body.apiKey || ""), sandboxId);
    switch (String(body.action || "")) {
      case "list":
        return NextResponse.json({ files: await listBrowserFiles(sb) });
      case "get":
        return NextResponse.json(await readBrowserFile(sb, String(body.dir || ""), String(body.name || "")));
      case "put": {
        const name = await putBrowserFile(sb, String(body.name || ""), Buffer.from(String(body.data || ""), "base64"));
        return NextResponse.json({ ok: true, name });
      }
      case "type":
        await typeIntoBrowser(sb, String(body.text ?? ""), Boolean(body.enter));
        return NextResponse.json({ ok: true });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Files failed." }, { status: requestStatus(err) });
  }
}
