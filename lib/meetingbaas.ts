// MeetingBaaS (https://meetingbaas.com), API v2: the one and only meeting platform of the agent. It sends the bot into Google Meet / Zoom / Microsoft Teams,
// keeps it in the call, and (through the live WebSocket stream) gives us the transcript while the call runs and plays the agent's voice into it.
// Pure helpers (request body, status mapping, transcript file reading) and three small API calls. No database here.
import { normalizeTranscript, type LiveSeg } from "./meetings-core.ts";
import { bridgeUrlFrom } from "./weak-spots-core.ts";

export const AUDIO_HZ = 24_000; // the sample rate of the voice we play into the call (16000, 24000, 32000 or 48000 are accepted by MeetingBaaS)

const env = (k: string) => String(process.env[k] ?? "").trim();
export const meetingBaasKey = () => env("MEETINGBAAS_API_KEY");
export const meetingBaasBase = () => (env("MEETINGBAAS_API_URL") || "https://api.meetingbaas.com").replace(/\/+$/, "");
/** The public wss:// address of services/meeting-bridge. Without it the bot still joins and writes notes (transcript after the call) but cannot talk. */
export function bridgeBase(): string {
  // MEETING_BRIDGE_URL wins. Hosted path: MEETING_BRIDGE_HOSTED=1 when the bridge runs
  // behind this app's own domain at /meeting-bridge (one host, no separate URL to manage).
  const app = (env("NEXT_PUBLIC_APP_URL") || env("APP_URL")).replace(/\/+$/, "");
  const u = bridgeUrlFrom(process.env, app);
  return /^wss:\/\/[^\s/]+(:\d+)?(\/[^\s]*)?$/i.test(u) ? u : "";
}

// ---------------------------------------------------------------- the request
/** Microsoft Teams guests: at most 50 characters and no special characters; otherwise Teams may refuse the bot at the door. */
export function botNameFor(platform: string | undefined, name: string): string {
  if (platform !== "teams") return name.slice(0, 255);
  return name.replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 50) || "AI assistant";
}
export type CreateArgs = {
  meetingUrl: string; botName: string; entryMessage: string; botId: string; token: string;
  /** where MeetingBaaS reports "finished / failed" (https). Empty: no callback, the app follows the bot by asking for its state. */
  callbackUrl: string; platform?: string;
  /** the bridge (live transcript + voice) is wanted and configured */
  live: boolean; bridge: string;
};
/** The body of POST /v2/bots. With `live` the bot streams its transcript to the bridge and reads the agent's voice from it; otherwise it only records and transcribes afterwards. */
export function buildCreateBody(a: CreateArgs): Record<string, unknown> {
  const body: Record<string, unknown> = {
    bot_name: botNameFor(a.platform, a.botName),
    meeting_url: a.meetingUrl,
    recording_mode: "audio_only",
    allow_multiple_bots: true,
    entry_message: a.entryMessage ? a.entryMessage.slice(0, 4000) : null,
    // one meeting, one key: the id of OUR meeting travels with the bot and comes back in every callback
    extra: { meeting: a.botId },
    // everyone_left: leave 15 s after the last person goes (MeetingBaaS only starts that check 5 minutes into the recording, so a short
    // meeting needs our own watchdog too); silence: the provider default 600 s, never an hour of an empty call burning credits
    timeout_config: { waiting_room_timeout: 720, no_one_joined_timeout: 600, everyone_left_timeout: 15, silence_timeout: 600, max_recording_duration: 14_400 },
    // a guest bot: if a sign-in is not possible the bot joins as an anonymous guest instead of failing at the door
    meet_config: { fallback: "anonymous" },
    teams_config: { fallback: "anonymous" },
    ...(/^https:\/\//.test(a.callbackUrl) ? { callback_enabled: true, callback_config: { url: a.callbackUrl, method: "POST", secret: a.token } } : { callback_enabled: false }),
  };
  if (a.live && a.bridge) {
    body.streaming_enabled = true;
    body.streaming_config = {
      mode: "transcription",
      output_url: `${a.bridge}/out/${a.botId}/${a.token}`,
      input_url: `${a.bridge}/in/${a.botId}/${a.token}`,
      audio_frequency: AUDIO_HZ,
      transcription: { provider: env("MEETINGBAAS_STT_PROVIDER") || "gladia" },
    };
    body.transcription_enabled = false;
  } else {
    body.transcription_enabled = true;
    body.transcription_config = { provider: env("MEETINGBAAS_STT_PROVIDER") || "gladia" };
  }
  return body;
}

// ---------------------------------------------------------------- the status of a bot
export type OurStatus = "joining" | "waiting" | "in_call" | "ended" | "failed";
const STATUS: Record<string, OurStatus> = {
  queued: "joining", pickup_delayed: "joining", joining_call: "joining", retrying: "joining",
  in_waiting_room: "waiting", in_waiting_for_host: "waiting",
  in_call_not_recording: "in_call", in_call_recording: "in_call", recording_paused: "in_call", recording_resumed: "in_call",
  call_ended: "ended", recording_succeeded: "ended", transcribing: "ended", completed: "ended", api_request_stop: "ended", bot_removed: "ended", transcription_failed: "ended", awaiting_reconciliation: "ended", bot_left: "ended", meeting_ended: "ended", ALL_PARTICIPANTS_LEFT: "ended",
  failed: "failed", recording_failed: "failed", bot_rejected: "failed", bot_removed_too_early: "failed", waiting_room_timeout: "failed", invalid_meeting_url: "failed", meeting_error: "failed",
};
const REASON: Record<string, string> = {
  bot_rejected: "the host did not let the bot in",
  waiting_room_timeout: "nobody admitted the bot from the waiting room in time",
  invalid_meeting_url: "MeetingBaaS says the meeting link is not valid",
  meeting_error: "the meeting platform reported an error",
  bot_removed_too_early: "the bot was removed from the meeting right after it joined",
  recording_failed: "the recording failed",
  BOT_NOT_ACCEPTED: "the host did not let the bot in",
  TIMEOUT_WAITING_TO_START: "the meeting did not start in time",
  INSUFFICIENT_TOKENS: "the MeetingBaaS account has no credits left",
  DAILY_BOT_CAP_REACHED: "the daily bot limit of the MeetingBaaS account is reached",
  INVALID_MEETING_PLATFORM: "this meeting platform is not supported",
};
export function mapStatus(code: unknown): { status: OurStatus; note?: string; code: string } {
  const c = String(code ?? "").trim();
  if (/^MEET_LOGIN_/.test(c)) return { status: "failed", note: "Google Meet asked the bot to sign in (the meeting does not allow guests)", code: c };
  const status = STATUS[c] ?? "joining"; // an unknown (new) state is treated as "still on its way": the 15 minute safety net catches a bot that never arrives
  return { status, code: c, ...(status === "failed" ? { note: REASON[c] ?? c } : {}) };
}
export const failureReason = (code: unknown, message?: unknown) => REASON[String(code ?? "")] ?? (String(message ?? "").slice(0, 200) || String(code ?? "unknown error"));

// ---------------------------------------------------------------- API calls
async function api(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ ok: boolean; status: number; json: any }> {
  const key = meetingBaasKey();
  if (!key) throw new Error("MEETINGBAAS_API_KEY is not set on the server.");
  const r = await fetch(meetingBaasBase() + path, {
    ...init, headers: { "content-type": "application/json", "x-meeting-baas-api-key": key, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
  });
  let json: any = null;
  try { json = await r.json(); } catch { /* an empty body is fine */ }
  return { ok: r.ok, status: r.status, json };
}
const apiError = (r: { status: number; json: any }) => String(r.json?.message ?? r.json?.error?.message ?? r.json?.error ?? `MeetingBaaS answered ${r.status}`).slice(0, 240);

/** Sends the bot. If MeetingBaaS refuses the live stream settings, the bot is sent again as a plain recorder (notes only), and `live` tells which one it is. */
export async function createBot(a: CreateArgs): Promise<{ baasBotId: string; live: boolean }> {
  let live = a.live && Boolean(a.bridge);
  let r = await api("/v2/bots", { method: "POST", body: JSON.stringify(buildCreateBody({ ...a, live })) });
  if (!r.ok && live && (r.status === 400 || r.status === 422)) {
    live = false;
    r = await api("/v2/bots", { method: "POST", body: JSON.stringify(buildCreateBody({ ...a, live })) });
  }
  const id = String(r.json?.data?.bot_id ?? "");
  if (!r.ok || !id) throw new Error(r.status === 401 || r.status === 403 ? "MeetingBaaS refused the API key (MEETINGBAAS_API_KEY)." : apiError(r));
  return { baasBotId: id, live };
}
export async function leaveBot(baasBotId: string): Promise<void> {
  const r = await api(`/v2/bots/${encodeURIComponent(baasBotId)}/leave`, { method: "POST", body: "{}" });
  if (!r.ok) throw new Error(apiError(r));
}
/** Posts a message in the meeting chat as the bot (Google Meet / Teams / Zoom). The honest fallback when speaking is not set up. */
export async function sendChatMessage(baasBotId: string, message: string): Promise<void> {
  const r = await api(`/v2/bots/${encodeURIComponent(baasBotId)}/send-chat-message`, { method: "POST", body: JSON.stringify({ message: message.slice(0, 4096) }) });
  if (!r.ok) throw new Error(r.status === 422 ? "Chat is disabled in this meeting by the host." : r.status === 409 ? "The bot is not in the meeting yet, so it cannot post in the chat." : apiError(r));
}
/** The finished bot's artifacts, fetched directly when the callback never arrived (or arrived without the transcript). Tolerant about the shape. */
export async function botArtifacts(baasBotId: string): Promise<{ code: string; transcription?: string; participants?: number; error?: string } | null> {
  let r;
  try { r = await api(`/v2/bots/${encodeURIComponent(baasBotId)}`, { method: "GET", timeoutMs: 8000 }); }
  catch (e) { return { code: "", error: e instanceof Error ? e.message : "request failed" }; }
  if (!r.ok) return { code: "", error: apiError(r) };
  const d = (r.json?.data ?? r.json ?? {}) as Record<string, any>;
  const code = String(d.status?.code ?? d.status ?? "");
  const transcription = typeof d.transcription === "string" ? d.transcription : typeof d.artifacts?.transcription === "string" ? d.artifacts.transcription : undefined;
  const participants = Array.isArray(d.participants) ? d.participants.length : undefined;
  return { code, ...(transcription ? { transcription } : {}), ...(participants !== undefined ? { participants } : {}) };
}
export async function botStatus(baasBotId: string): Promise<{ status: OurStatus; note?: string; code: string } | null> {
  const r = await api(`/v2/bots/${encodeURIComponent(baasBotId)}/status`, { method: "GET", timeoutMs: 8000 });
  if (!r.ok) return null;
  const code = r.json?.data?.status;
  return code ? mapStatus(code) : null;
}

// ---------------------------------------------------------------- the transcript file (only used when there was no live stream)
/** MeetingBaaS gives presigned links to its files. Only a plain https address of a public host is fetched. */
export function safeFileUrl(raw: unknown): string | null {
  let u: URL;
  try { u = new URL(String(raw ?? "")); } catch { return null; }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || !h.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || /(^|\.)(localhost|local|internal)$/.test(h)) return null;
  return u.toString();
}
/** Same fetch, but the failure is reported instead of swallowed as "no speech": an API error must never look like silence. */
export async function fetchTranscriptResult(url: unknown, startMs: number): Promise<{ rows: LiveSeg[]; error?: string }> {
  const safe = safeFileUrl(url);
  if (!safe) return { rows: [], error: "the transcript link was not a safe https address" };
  let r: Response;
  try { r = await fetch(safe, { signal: AbortSignal.timeout(25_000), redirect: "error" }); }
  catch (e) { return { rows: [], error: e instanceof Error ? e.message : "download failed" }; }
  if (!r.ok) return { rows: [], error: `transcript download answered ${r.status}` };
  const declared = Number(r.headers.get("content-length") || 0);
  if (declared > 32_000_000) return { rows: [], error: "transcript file too large" };
  const text = await r.text();
  if (text.length > 32_000_000) return { rows: [], error: "transcript file too large" }; // a 4-hour word-level transcript can pass 8 MB
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { rows: [], error: "transcript file was not readable" }; }
  return { rows: normalizeTranscript(json).map((s) => ({ speaker: s.speaker, text: s.text, at: Math.round(startMs + s.t * 1000) })) };
}
export async function fetchTranscriptLines(url: unknown, startMs: number): Promise<LiveSeg[]> {
  return (await fetchTranscriptResult(url, startMs)).rows;
}
