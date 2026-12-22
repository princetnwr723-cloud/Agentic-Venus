import { NextResponse } from "next/server";
import { callProviderMetered, type ChatMsg } from "@/lib/ai-providers-server";
import { readBody, requestStatus } from "@/lib/request";
import { addTokens, assertTokens, estTokens, meterDiveStep } from "@/lib/billing-server";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { loadAgent } from "@/lib/voice-calls";
import {
  applyDiveSafetyGate,
  buildDivePrompt,
  parseDiveReply,
  validateDiveStep,
} from "@/lib/venus-dive-core.mjs";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Venus Dive — one step of desktop (PC) control.
 *
 * The desktop overlay POSTs { command, frame, model, history, provider?,
 * apiKey?, screen?, step? } where `frame` is one base64 JPEG screenshot.
 * Auth follows every other API route: readBody() verifies the signed-in user
 * (Authorization: Bearer <Firebase ID token>) and resolves vault references
 * (e.g. apiKey: "vault:provider.openai") server-side.
 *
 * The frame is used for this single vision call and then dropped: it is never
 * written to disk, the database, or logs.
 *
 * Returns { status, annotation, actions, requiresApproval, approval?,
 * model, provider }. Coordinates are 0..1000 across the frame. When
 * status is "needs_approval", `actions` is empty on purpose: the overlay
 * shows the approval card and may only run `approval.proposed` after the
 * user approves. STOP is handled in the overlay (it simply stops calling).
 */

// Plan-engine providers run a CLI on a cloud computer; they cannot answer a
// single vision step here, so say so plainly instead of failing deep inside.
const PLAN_PROVIDERS = new Set(["claudeplan", "chatgptplan"]);

export async function GET() {
  return NextResponse.json({
    ok: true,
    endpoint: "POST /api/venus-dive/step",
    accepts: { platform: "windows|mac|desktop", provisional: "optional true while command still being spoken (safe prep only)", command: "string", frame: "base64 JPEG (newest frame of the live screen stream)", stream: "optional {live, frameSeq}", redirect: "optional spoken mid-task instruction", model: "string", history: "array", provider: "optional", apiKey: "optional, vault reference ok", screen: "optional {width,height}", bucket: "in-chat|standalone (dive minutes bucket)", sessionId: "string", context: "optional chat transcript for in-chat dive", agentName: "optional", elements: "optional screen element map [{label,role,x,y}]", crop: "optional changed-region crop {x,y,w,h} in 0..1000" },
    returns: { status: "working|needs_approval|done|stuck|blocked", annotation: "string", actions: "array, coords 0..1000" },
    frameStored: false,
  });
}

export async function POST(req: Request) {
  try {
    // one JPEG frame can be a few MB of base64; the default 2 MB cap is too small
    const body = await readBody(req, { maxBytes: 7 * 1024 * 1024 });

    const checked = validateDiveStep(body);
    if (!checked.ok) {
      return NextResponse.json({ error: checked.error, code: checked.code }, { status: checked.status });
    }
    const { command, frame, mediaType, history, screen, step, redirect, platform, provisional, bucket, sessionId, context, agentName, elements, crop } = checked.value;
    let { model, provider, apiKey } = checked.value;

    // The desktop overlay never holds an API key: it sends only the model it picked.
    // Resolve the signed-in user's connected provider key on the server.
    if (!apiKey) {
      try {
        const agent = await loadAgent(String(body.uid));
        if (provider && agent.provider !== provider) {
          return NextResponse.json(
            { error: `“${model}” needs a ${provider} key, but your connected provider is ${agent.provider}. Connect ${provider} in Settings or pick a ${agent.provider} model in Venus Dive.`, code: "NO_PROVIDER_KEY" },
            { status: 400 },
          );
        }
        provider = agent.provider;
        apiKey = agent.apiKey;
        if (!checked.value.provider) model = agent.model;
      } catch {
        return NextResponse.json(
          { error: "No AI provider is connected for Venus Dive yet. Connect one in Settings (API key or Sign in with ChatGPT), choose the best model, then try again.", code: "NO_PROVIDER_KEY" },
          { status: 400 },
        );
      }
    }
    if (!provider || !PROVIDERS.some((p) => p.id === provider)) {
      return NextResponse.json(
        { error: `Venus Dive could not tell which AI provider runs “${model}”. Send \`provider\` with the model, or pick a connected model in Settings.`, code: "NO_PROVIDER" },
        { status: 400 },
      );
    }
    if (PLAN_PROVIDERS.has(provider)) {
      return NextResponse.json(
        { error: "Venus Dive needs a vision model it can call directly. Pick your API-key provider (or Sign in with ChatGPT) for Venus Dive in Settings — plan coworkers cannot drive the overlay.", code: "PLAN_PROVIDER" },
        { status: 400 },
      );
    }

    await assertTokens(String(body.uid));
    // Dive minutes: correct bucket (in-chat vs standalone; combined on paid),
    // session cap, 1-minute warning. A new session with an empty bucket is
    // refused here; a running session that crosses the line finishes its
    // current action, then stops cleanly with this message.
    const dive = await meterDiveStep(String(body.uid), bucket, sessionId);
    if (dive.exhausted && !dive.isNewSession) {
      return NextResponse.json({
        status: "done",
        annotation: dive.sessionMinutesLeft !== null && dive.sessionMinutesLeft <= 0
          ? "This dive session reached its time limit. Start a new dive to continue."
          : "Your Venus Dive minutes are used up, so I finished here. Upgrade in Settings → Plans for more.",
        actions: [], requiresApproval: false, model, provider, platform, provisional, dive,
      });
    }

    const { system, user } = buildDivePrompt({ command, history, screen, step, redirect, platform, provisional, context, agentName, elements, crop });
    const messages: ChatMsg[] = [
      { role: "system", content: system },
      { role: "user", content: user, image: { mediaType, data: frame } },
    ];

    let raw: string;
    let usage: { totalTokens: number } | null = null;
    try {
      const metered = await callProviderMetered({ provider: provider as ProviderId, apiKey, model, messages, maxTokens: 700 });
      raw = metered.text;
      usage = metered.usage;
    } catch (err) {
      const message = err instanceof Error ? err.message : "The model request failed.";
      return NextResponse.json(
        { error: `Venus Dive could not get an answer from ${model}: ${message} If something goes wrong while working, it is usually the model, try the other one.`, code: "MODEL_ERROR" },
        { status: 502 },
      );
    }

    // Actual provider usage when reported; otherwise text estimate + image
    // allowance, marked estimated. The frame itself is never kept.
    if (usage) await addTokens(String(body.uid), usage.totalTokens, { surface: "venus-dive" });
    else await addTokens(String(body.uid), estTokens(system.length + user.length + raw.length) + 1500, { estimated: true, surface: "venus-dive" });

    const gated = applyDiveSafetyGate(parseDiveReply(raw), { provisional });
    return NextResponse.json({ ...gated, model, provider, platform, provisional, dive });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Something went wrong." },
      { status: requestStatus(err) },
    );
  }
}
