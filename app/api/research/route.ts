import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError, publicError } from "@/lib/request";
import { appBaseUrl } from "@/lib/voice-server";
import { actOnSuggestion, launchResearch, loadBrief, loadResearch, saveResearch } from "@/lib/research-server";
import { assertPaidAccess } from "@/lib/paid-access-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const site = (req: Request) => { try { return appBaseUrl(req); } catch { return new URL(req.url).origin; } };

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "get");
    if (action === "get") return NextResponse.json({ ok: true, settings: await loadResearch(uid), brief: await loadBrief(uid) });
    if (action === "save") return NextResponse.json({ ok: true, settings: await saveResearch(uid, body.settings) });
    if (action === "run_now") { await assertPaidAccess(uid); return NextResponse.json({ ok: true, ...(await launchResearch(uid, site(req), { manual: true })) }); }
    if (action === "act") {
      const text = String(body.text ?? "").trim();
      if (!text) throw new RequestError("Nothing to do.", 400);
      return NextResponse.json({ ok: true, runId: await actOnSuggestion(uid, site(req), text) });
    }
    throw new RequestError("Unknown action.", 400);
  } catch (err) {
    return NextResponse.json({ ok: false, error: publicError(err, "Research request failed.") }, { status: requestStatus(err) });
  }
}
