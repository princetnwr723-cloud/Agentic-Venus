// Pure parts of the five weak spots: AI image generation, meeting speaking setup,
// social DM/comment capability, and phone-call booking. No network, no app imports.
// Rule everywhere: when a provider key / permission is missing, the owner gets a clear
// English setup card. Nothing is faked: no fake image, no fake call, no fake DM.

const str = (v: unknown, n = 300) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/* ------------------------------------------------------------------ */
/* 1) AI image generation: which provider can really draw?             */
/* ------------------------------------------------------------------ */

export type ImageProvider = "openai" | "gemini" | "xai";
export const IMAGE_PROVIDERS: Array<{ id: ImageProvider; label: string; model: string; keyHint: string; keysUrl: string }> = [
  { id: "openai", label: "OpenAI", model: "gpt-image-1", keyHint: "your OpenAI API key (Settings → API keys → OpenAI)", keysUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", label: "Google Gemini", model: "gemini-2.5-flash-image", keyHint: "your Google Gemini API key (Settings → API keys → Google)", keysUrl: "https://aistudio.google.com/apikey" },
  { id: "xai", label: "xAI Grok", model: "grok-2-image", keyHint: "your xAI API key (Settings → API keys → xAI)", keysUrl: "https://console.x.ai" },
];

/** Picks a provider the owner actually has a key for. Env keys count too (server setup). */
export function pickImageProvider(have: Partial<Record<ImageProvider, boolean>>, want = ""): (typeof IMAGE_PROVIDERS)[number] | null {
  const w = str(want, 20).toLowerCase();
  const named = IMAGE_PROVIDERS.find((p) => p.id === w || p.label.toLowerCase().includes(w) && w.length >= 3);
  if (named) return have[named.id] ? named : null;
  return IMAGE_PROVIDERS.find((p) => have[p.id]) ?? null;
}

export const imageSize = (v: unknown): string => {
  const t = str(v, 20).toLowerCase();
  if (/portrait|vertical|9:16|story|reel/.test(t)) return "1024x1536";
  if (/landscape|wide|16:9|banner/.test(t)) return "1536x1024";
  return "1024x1024";
};

/** Request body per provider (pure, so tests can pin the shape). */
export function imageRequestBody(p: ImageProvider, prompt: string, size: string, model = ""): Record<string, unknown> {
  const m = str(model, 80) || IMAGE_PROVIDERS.find((x) => x.id === p)!.model;
  if (p === "gemini") {
    return { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"] } };
  }
  // OpenAI and xAI both speak the OpenAI images shape.
  return { model: m, prompt, n: 1, size, ...(p === "openai" ? { quality: "medium" } : { response_format: "b64_json" }) };
}
export const imageEndpoint = (p: ImageProvider, model = ""): string =>
  p === "openai" ? "https://api.openai.com/v1/images/generations"
  : p === "xai" ? "https://api.x.ai/v1/images/generations"
  : `https://generativelanguage.googleapis.com/v1beta/models/${str(model, 80) || "gemini-2.5-flash-image"}:generateContent`;

/** Pulls base64 image bytes out of a provider answer. Null = the provider sent no image (never invent one). */
export function imageFromResponse(p: ImageProvider, json: any): { b64: string; mime: string } | null {
  if (p === "gemini") {
    const parts = json?.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      const d = part?.inlineData ?? part?.inline_data;
      if (d?.data && /^image\//.test(String(d.mimeType ?? d.mime_type ?? "image/png"))) {
        return { b64: String(d.data), mime: String(d.mimeType ?? d.mime_type ?? "image/png") };
      }
    }
    return null;
  }
  const d = json?.data?.[0];
  if (d?.b64_json) return { b64: String(d.b64_json), mime: "image/png" };
  return null;
}

export function imageSetupCard(): string {
  return [
    `🎨 **AI image generation is not set up yet**`,
    `I can really generate images in this chat, but I need one image provider key. I will not send a fake or stock image and call it generated.`,
    `**One-time setup (1 minute):**`,
    `1. Open **Settings → API keys**.`,
    `2. Add ONE of these keys: **OpenAI** (best quality), **Google Gemini**, or **xAI Grok**. The same key you use for chat works.`,
    `3. Come back and ask again, for example: "Generate an image of a small dhaba at sunset".`,
    `Each image is billed by that provider to your key (usually a few cents). Real photos from the web still work without a key: ask me to "find a photo of …".`,
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/* 2) Meeting speaking: readiness + one-click setup                    */
/* ------------------------------------------------------------------ */

export type MeetingSpeakState = {
  baasKey: boolean; bridgeUrl: string; secretOk: boolean; appUrlOk: boolean; voiceOk: boolean;
};
export type MeetingSpeakPlan = { canJoin: boolean; canSpeak: boolean; missing: string[]; bridgeUrl: string; card: string };

/**
 * Hosted/auto bridge path: when the bridge is deployed next to the app (same host,
 * path /meeting-bridge) or MEETING_BRIDGE_URL is set, speaking just works.
 * We never pretend a bridge exists: the URL must come from configuration.
 */
export function bridgeUrlFrom(env: Record<string, string | undefined>, appUrl = ""): string {
  const direct = str(env.MEETING_BRIDGE_URL, 300).replace(/\/+$/, "");
  if (/^wss:\/\/[^\s]+$/.test(direct)) return direct;
  if (/^(1|true|yes)$/i.test(str(env.MEETING_BRIDGE_HOSTED, 10)) && /^https:\/\/[^\s]+$/.test(appUrl)) {
    // the bridge runs behind the same domain (reverse proxy / second service on one host)
    return appUrl.replace(/^https:/, "wss:").replace(/\/+$/, "") + "/meeting-bridge";
  }
  return "";
}

export function meetingSpeakPlan(s: MeetingSpeakState): MeetingSpeakPlan {
  const missing: string[] = [];
  if (!s.baasKey) missing.push("MEETINGBAAS_API_KEY (the meeting-bot account key, with credits)");
  if (!s.bridgeUrl) missing.push("the meeting bridge (MEETING_BRIDGE_URL) — the small always-on service that carries the live transcript and voice");
  if (!s.secretOk) missing.push("MEETING_BOT_SECRET (16+ characters, the same value in the app and the bridge)");
  if (!s.appUrlOk) missing.push("NEXT_PUBLIC_APP_URL set to your public https address");
  if (!s.voiceOk) missing.push("a working voice in Settings → Voice (OpenAI or ElevenLabs)");
  const canJoin = s.baasKey;
  const canSpeak = canJoin && Boolean(s.bridgeUrl) && s.secretOk && s.voiceOk;
  const card = canSpeak
    ? `✅ **Meeting speaking is ready.** The agent can join, listen live and talk for you. Bridge: ${s.bridgeUrl}`
    : [
        `🎙️ **Meeting speaking setup**`,
        canJoin
          ? `The bot can join and write notes now, but it **cannot talk yet**. That is a real limit, not a setting I can switch on from chat: speaking needs an always-on bridge service (a web page host like Vercel cannot hold the call's live audio connection).`
          : `The meeting bot is not set up on this server yet, so it cannot join or talk.`,
        `**Missing:** ${missing.join("; ")}.`,
        `**One-click path:** deploy the included bridge (\`services/meeting-bridge\`, Dockerfile ready) on Railway, Render or Fly.io — one service, no code changes. Then set in the app: \`MEETING_BRIDGE_URL=wss://<your-bridge-host>\`, \`MEETING_BOT_SECRET=<same secret as the bridge>\`, \`MEETINGBAAS_API_KEY=<your key>\`, and choose a voice in Settings → Voice. Redeploy once; after that, speaking needs no setup ever again.`,
        `Until then I will join in notes-only mode and say so plainly. I will never claim I spoke when I only wrote notes.`,
      ].join("\n");
  return { canJoin, canSpeak, missing, bridgeUrl: s.bridgeUrl, card };
}

/* ------------------------------------------------------------------ */
/* 3) Social DM / comment: what each connected platform really allows  */
/* ------------------------------------------------------------------ */

export type SocialAction = "comment" | "dm";
export const SOCIAL_CAPABILITY: Record<string, Record<SocialAction, { ok: boolean; why: string }>> = {
  x: { comment: { ok: true, why: "reply to a post" }, dm: { ok: true, why: "needs the dm.write permission: reconnect X if it refuses" } },
  youtube: { comment: { ok: true, why: "comment on a video (needs the YouTube comment permission: reconnect if refused)" }, dm: { ok: false, why: "YouTube has no DM API for apps" } },
  facebook: { comment: { ok: true, why: "comment as your Page" }, dm: { ok: true, why: "Messenger reply as your Page, only within 24 hours of their last message" } },
  instagram: { comment: { ok: true, why: "comment as your Instagram professional account" }, dm: { ok: true, why: "Instagram DM reply, only within 24 hours of their last message" } },
  threads: { comment: { ok: true, why: "reply to a Threads post" }, dm: { ok: false, why: "Threads has no DM API for apps" } },
  reddit: { comment: { ok: true, why: "comment on a post" }, dm: { ok: true, why: "private message to a Reddit user" } },
  linkedin: { comment: { ok: false, why: "LinkedIn does not allow apps to comment or DM on a personal profile" }, dm: { ok: false, why: "LinkedIn does not allow apps to comment or DM on a personal profile" } },
  tiktok: { comment: { ok: false, why: "TikTok does not allow apps to comment or DM" }, dm: { ok: false, why: "TikTok does not allow apps to comment or DM" } },
  pinterest: { comment: { ok: false, why: "Pinterest does not allow apps to comment or DM" }, dm: { ok: false, why: "Pinterest does not allow apps to comment or DM" } },
};
export const socialCapability = (platform: string, action: SocialAction) =>
  SOCIAL_CAPABILITY[str(platform, 20).toLowerCase()]?.[action] ?? { ok: false, why: "unknown platform" };

/** Post/video id out of a pasted link or a bare id. Empty when it cannot be read honestly. */
export function socialTargetId(platform: string, raw: unknown): string {
  const t = str(raw, 500);
  if (!t) return "";
  const p = platform.toLowerCase();
  const grab = (re: RegExp) => re.exec(t)?.[1] ?? "";
  if (p === "x") return grab(/status\/(\d{5,25})/) || (/^\d{5,25}$/.test(t) ? t : "");
  if (p === "youtube") return grab(/(?:watch\?v=|shorts\/|youtu\.be\/)([A-Za-z0-9_-]{6,20})/) || (/^[A-Za-z0-9_-]{11}$/.test(t) ? t : "");
  if (p === "reddit") return grab(/comments\/([a-z0-9]{4,12})/i) || (/^(?:t3_)?[a-z0-9]{4,12}$/i.test(t) ? t.replace(/^t3_/i, "") : "");
  if (p === "facebook" || p === "instagram" || p === "threads") {
    // Graph ids are numeric (page_post or media id). A pretty permalink cannot be turned into one honestly.
    return /^\d{5,30}(_\d{5,30})?$/.test(t) ? t : grab(/[?&](?:fbid|id)=(\d{5,30})/);
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* 4) Phone-call booking: readiness, goal, setup card                  */
/* ------------------------------------------------------------------ */

export type CallReadiness = { providerConnected: boolean; fromNumber: string; ownerNumber: string; voiceChosen: boolean };
export function callSetupCard(r: CallReadiness): string {
  const missing: string[] = [];
  if (!r.providerConnected) missing.push("a phone provider account (Twilio, SignalWire, Telnyx or another TwiML-compatible one)");
  if (r.providerConnected && !r.fromNumber) missing.push("a phone number on that account to call from");
  if (!r.ownerNumber) missing.push("your own phone number (so I can call you with the result)");
  if (!r.voiceChosen) missing.push("the voice I should speak with (free built-in voice is fine)");
  if (!missing.length) return `✅ **Phone calling is ready.** I call from ${r.fromNumber}. Every call to another person asks for your approval first.`;
  return [
    `📞 **Phone calling is not set up yet**`,
    `I can make real calls and book things by phone, but only through a real phone provider. I will never fake a call.`,
    `**Missing:** ${missing.join("; ")}.`,
    `**One-time setup:** create a Twilio account (twilio.com), buy one phone number, then tell me in chat: "set up calling" and paste the Account SID + Auth Token when I ask. They are stored encrypted. SignalWire and Telnyx work too.`,
    `Calls cost your provider balance per minute. I ask for your approval before every call to another person, and I post the summary here when it ends.`,
  ].join("\n");
}

/** A booking goal the phone agent can actually finish, with the guardrails inside it. */
export function bookingGoal(raw: Record<string, unknown>): { goal: string; context: string; missing: string[] } {
  const what = str(raw.what ?? raw.service ?? raw.booking, 200);
  const when = str(raw.when ?? raw.date_time ?? raw.time, 120);
  const name = str(raw.name_for_booking ?? raw.booked_for ?? raw.owner_name, 80);
  const party = str(raw.party_size ?? raw.people ?? raw.guests, 20);
  const missing: string[] = [];
  if (!what) missing.push("what to book (table, appointment, room, service…)");
  if (!when) missing.push("when (date and time, plus a fallback time if you have one)");
  if (!name) missing.push("the name the booking should be under");
  const goal = [
    `Book: ${what || "?"}.`,
    when ? `When: ${when}.` : "",
    name ? `Booking name: ${name}.` : "",
    party ? `Party size: ${party}.` : "",
    `Ask for a confirmation number or booking reference and repeat it back.`,
    `Do not pay anything, do not share card details, and do not agree to a price above what the owner approved. If the first choice is full, ask for the closest alternative and note it instead of booking a different day without the owner.`,
  ].filter(Boolean).join(" ");
  return { goal, context: str(raw.context ?? raw.notes, 1500), missing };
}
