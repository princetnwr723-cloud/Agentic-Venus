import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { appBaseUrl } from "@/lib/voice-server";
import { touchPresence } from "@/lib/presence";
import {
  askMeeting, deleteTranscript, retryTranscript, getAutoSettings, getMeeting, joinMeeting, leaveMeeting, listMeetings, liveMeetings, meetingsConfigured, saveAutoSettings, sayInMeeting, setMeetingMode, skipUpcoming, upcomingMeetings,
} from "@/lib/meetings-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const chatOf = (body: Record<string, unknown>) => (typeof body.chatId === "string" && body.chatId ? body.chatId : undefined);
const siteOf = (req: Request) => { try { return appBaseUrl(req); } catch { return ""; } };

// The owner's side of the meeting bot: send it into a call, follow it live, list meetings, read the notes, calendar auto-join.
// Every call from the page also tells the bot that the owner is around (so it asks "talk or only notes?" instead of just talking).
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    await touchPresence(uid);
    switch (String(body.action || "list")) {
      case "status": return NextResponse.json({ ok: true, configured: meetingsConfigured() });
      case "join": {
        const m = await joinMeeting(uid, { url: String(body.url ?? ""), chatId: chatOf(body), title: String(body.title ?? ""), site: siteOf(req), mode: body.mode, briefing: typeof body.briefing === "string" ? body.briefing : undefined });
        return NextResponse.json({ ok: true, meeting: { ...m, url: "" } });
      }
      case "list": return NextResponse.json({ ok: true, meetings: await listMeetings(uid) });
      case "live": return NextResponse.json({ ok: true, live: await liveMeetings(uid, siteOf(req), chatOf(body)) });
      case "get": {
        const m = await getMeeting(uid, String(body.botId ?? ""));
        if (!m) throw new RequestError("Meeting not found.", 404);
        return NextResponse.json({ ok: true, meeting: m });
      }
      case "leave": {
        await leaveMeeting(uid, String(body.botId ?? ""));
        return NextResponse.json({ ok: true });
      }
      case "ask": return NextResponse.json({ ok: true, answer: await askMeeting(uid, { id: typeof body.botId === "string" ? body.botId : undefined, chatId: chatOf(body), question: String(body.question ?? "") }) });
      case "say": {
        if (body.approved !== true) throw new RequestError("Speaking in the meeting needs your approval first.", 400);
        return NextResponse.json({ ok: true, message: await sayInMeeting(uid, { id: typeof body.botId === "string" ? body.botId : undefined, chatId: chatOf(body), text: String(body.text ?? "") }) });
      }
      case "retry_transcript": return NextResponse.json({ ok: true, message: await retryTranscript(uid, String(body.botId ?? ""), siteOf(req)) });
      case "delete_transcript": {
        await deleteTranscript(uid, String(body.botId ?? ""));
        return NextResponse.json({ ok: true });
      }
      case "mode": return NextResponse.json({ ok: true, message: await setMeetingMode(uid, { id: typeof body.botId === "string" ? body.botId : undefined, chatId: chatOf(body), mode: body.mode, briefing: typeof body.briefing === "string" ? body.briefing : undefined }) });
      case "upcoming": return NextResponse.json({ ok: true, ...(await upcomingMeetings(uid, chatOf(body))) });
      case "auto_get": return NextResponse.json({ ok: true, settings: await getAutoSettings(uid) });
      case "auto_set": {
        const patch: Record<string, unknown> = {};
        if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
        if (Array.isArray(body.skipWords)) patch.skipWords = body.skipWords;
        if (typeof body.reminderMin === "number") patch.reminderMin = body.reminderMin;
        return NextResponse.json({ ok: true, settings: await saveAutoSettings(uid, patch, chatOf(body)) });
      }
      case "skip": {
        await skipUpcoming(uid, String(body.eventId ?? ""), Number(body.startMs), body.skip !== false);
        return NextResponse.json({ ok: true });
      }
      default: throw new RequestError("Unknown action.", 400);
    }
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Request failed." }, { status: requestStatus(err) });
  }
}
