import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { appBaseUrl } from "@/lib/voice-server";
import { decideProposal, getSettings, listProposals, runWatchersForUser, saveSettings } from "@/lib/watchers-server";
import { onToolConnected } from "@/lib/proactive-start-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const origin = (req: Request) => { try { return appBaseUrl(req); } catch { return new URL(req.url).origin; } };

// The owner's side of the proactive engine: see / change the settings, see proposals, say yes or no, scan right now.
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "get");
    // Quiet hours are in the owner's local time: the dashboard reports its timezone offset, and we
    // keep it current (travel included) instead of assuming one fixed offset for everyone.
    const tz = Number(body.tzOffsetMin);
    if (Number.isFinite(tz) && tz >= -720 && tz <= 840 && action !== "set_settings") {
      const cur = await getSettings(uid);
      if (cur.tzOffsetMin !== Math.round(tz)) await saveSettings(uid, { tzOffsetMin: Math.round(tz) });
    }
    if (action === "get") return NextResponse.json({ ok: true, settings: await getSettings(uid), proposals: await listProposals(uid, 30) });
    if (action === "set_settings") return NextResponse.json({ ok: true, settings: await saveSettings(uid, body.settings) });
    if (action === "decide") {
      const id = String(body.id || "");
      if (!/^p[0-9a-z]{7}$/.test(id)) throw new RequestError("A valid proposal id is required.", 400);
      return NextResponse.json(await decideProposal(uid, id, body.approve === true));
    }
    if (action === "connected") return NextResponse.json(await onToolConnected(uid, String(body.tool || ""), origin(req)));
    if (action === "scan") return NextResponse.json({ ok: true, ...(await runWatchersForUser(uid, origin(req), Date.now(), true)) });
    throw new RequestError("Unknown action.", 400);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Request failed." }, { status: requestStatus(err) });
  }
}
