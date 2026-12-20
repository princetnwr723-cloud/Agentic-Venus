import { NextResponse } from "next/server";
import { callProvider, type ChatMsg } from "@/lib/ai-providers-server";
import { readBody, requestStatus } from "@/lib/request";
import { addTokens, assertTokens, estTokens } from "@/lib/billing-server";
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
    accepts: { platform: "windows|mac|desktop", provisional: "optional true while command still being spoken (safe prep only)", command: "string", frame: "base64 JPEG (newest frame of the live screen stream)", stream: "optional {live, frameSeq}", redirect: "optional spoken mid-task instruction", model: "string", history: "array", provider: "optional", apiKey: "optional, vault reference ok", screen: "optional {width,height}" },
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
    const { command, frame, mediaType, history, screen, step, redirect, platform, provisional } = checked.value;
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

    const { system, user } = buildDivePrompt({ command, history, screen, step, redirect, platform, provisional });
    const messages: ChatMsg[] = [
      { role: "system", content: system },
      { role: "user", content: user, image: { mediaType, data: frame } },
    ];

    let raw: string;
    try {
      raw = await callProvider({ provider: provider as ProviderId, apiKey, model, messages, maxTokens: 700 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "The model request failed.";
      return NextResponse.json(
        { error: `Venus Dive could not get an answer from ${model}: ${message} If something goes wrong while working, it is usually the model, try the other one.`, code: "MODEL_ERROR" },
        { status: 502 },
      );
    }

    // meter text + a flat allowance for the image; the frame itself is not kept
    await addTokens(String(body.uid), estTokens(system.length + user.length + raw.length) + 1500);

    const gated = applyDiveSafetyGate(parseDiveReply(raw), { provisional });
    return NextResponse.json({ ...gated, model, provider, platform, provisional });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Something went wrong." },
      { status: requestStatus(err) },
    );
  }
}
