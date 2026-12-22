// Server-only. Normalizes every provider to one callProvider() function,
// plus fallback chains and streaming.
import type { ProviderId } from "./providers";

export type ChatImage = { mediaType: string; data: string };
/** Provider-reported token usage for one call; null = provider did not report it (caller estimates, marked estimated). */
export type ProviderUsage = { inputTokens: number; outputTokens: number; totalTokens: number } | null;
type Metered = { text: string; usage: ProviderUsage };
const usageOf = (input: unknown, output: unknown): ProviderUsage => {
  const i = Number(input), o = Number(output);
  if (!Number.isFinite(i) && !Number.isFinite(o)) return null;
  const inputTokens = Math.max(0, Math.round(Number.isFinite(i) ? i : 0));
  const outputTokens = Math.max(0, Math.round(Number.isFinite(o) ? o : 0));
  return inputTokens + outputTokens > 0 ? { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } : null;
};
export type ChatMsg = { role: "system" | "user" | "assistant"; content: string; image?: ChatImage };

const OPENAI_COMPATIBLE_URLS: Partial<Record<ProviderId, string>> = {
  openai: "https://api.openai.com/v1/chat/completions",
  grok: "https://api.x.ai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  mistral: "https://api.mistral.ai/v1/chat/completions",
  perplexity: "https://api.perplexity.ai/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  deepseek: "https://api.deepseek.com/chat/completions",
  apinex: "https://apinex.bond/v1/chat/completions",
  opencode: "https://opencode.ai/zen/v1/chat/completions",
};

function openAIStyleContent(m: ChatMsg) {
  if (!m.image) return m.content;
  return [
    { type: "text", text: m.content },
    { type: "image_url", image_url: { url: `data:${m.image.mediaType};base64,${m.image.data}` } },
  ];
}

async function callOpenAICompatible(provider: ProviderId, apiKey: string, model: string, messages: ChatMsg[], power = false) {
  const url = OPENAI_COMPATIBLE_URLS[provider];
  if (!url) throw new Error(`No endpoint configured for ${provider}`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: messages.map((m) => ({ role: m.role, content: openAIStyleContent(m) })), ...(power && provider === "openai" && /^(o\d|gpt-5)/i.test(model) ? { reasoning_effort: "medium" } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || data?.error || `${provider} request failed`);
  return { text: data?.choices?.[0]?.message?.content ?? "", usage: usageOf(data?.usage?.prompt_tokens, data?.usage?.completion_tokens) } as Metered;
}

function anthropicMessages(messages: ChatMsg[]) {
  return messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role,
      content: m.image
        ? [
            { type: "image", source: { type: "base64", media_type: m.image.mediaType, data: m.image.data } },
            { type: "text", text: m.content },
          ]
        : m.content,
    }));
}

/**
 * A long system prompt (agent persona + memory + skills) is re-sent on every turn. Marking it cacheable makes the
 * repeated part much cheaper and faster on Anthropic. Short prompts are left as plain text (nothing to gain).
 */
function anthropicSystem(system: string | undefined) {
  if (!system) return undefined;
  return system.length >= 3000 ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : system;
}

/** Tokens a model may spend THINKING before it answers (planning calls only; the answer keeps its own room). */
const THINK_BUDGET = 3000;

async function callAnthropic(apiKey: string, model: string, messages: ChatMsg[], maxTokens: number, power = false) {
  const system = messages.find((m) => m.role === "system")?.content;
  const send = (sys: unknown) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: power ? maxTokens + THINK_BUDGET : maxTokens, system: sys, messages: anthropicMessages(messages), ...(power ? { thinking: { type: "enabled", budget_tokens: THINK_BUDGET } } : {}) }),
  });
  let res = await send(anthropicSystem(system));
  let data = await res.json().catch(() => ({}));
  if (!res.ok && /cache_control/i.test(data?.error?.message ?? "")) { res = await send(system); data = await res.json().catch(() => ({})); }
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${data?.error?.message || "request failed"}`);
  const text = (Array.isArray(data?.content) ? data.content : []).map((b: { type?: string; text?: string }) => (b?.type === "text" ? b.text ?? "" : "")).join("");
  const u = data?.usage ?? {};
  return { text, usage: usageOf((Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0), u.output_tokens) } as Metered;
}

async function callGemini(apiKey: string, model: string, messages: ChatMsg[], maxTokens: number, power = false) {
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: m.image
        ? [{ inline_data: { mime_type: m.image.mediaType, data: m.image.data } }, { text: m.content }]
        : [{ text: m.content }],
    }));
  const system = messages.find((m) => m.role === "system")?.content;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const call = async (inline: boolean) => {
    const cs = inline && system ? contents.map((c, i) => (i === 0 ? { ...c, parts: [{ text: system + "\n\n" }, ...c.parts] } : c)) : contents;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: cs,
        generationConfig: power ? { maxOutputTokens: maxTokens + THINK_BUDGET, thinkingConfig: { thinkingBudget: THINK_BUDGET } } : { maxOutputTokens: maxTokens },
        ...(system && !inline ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      }),
    });
    return { res, data: await res.json().catch(() => ({})) };
  };
  let r = await call(false);
  if (!r.res.ok && /developer instruction|system instruction/i.test(r.data?.error?.message ?? "")) r = await call(true);
  if (!r.res.ok) throw new Error(r.data?.error?.message || "Gemini request failed");
  const um = r.data?.usageMetadata ?? {};
  return {
    text: (r.data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join(""),
    usage: usageOf(um.promptTokenCount, (Number(um.candidatesTokenCount) || 0) + (Number(um.thoughtsTokenCount) || 0)),
  } as Metered;
}

async function callCohere(apiKey: string, model: string, messages: ChatMsg[]) {
  const res = await fetch("https://api.cohere.com/v2/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: messages.map((m) => ({ role: m.role, content: openAIStyleContent(m) })) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "Cohere request failed");
  const parts = data?.message?.content;
  const u = data?.usage?.tokens ?? data?.usage ?? {};
  return {
    text: Array.isArray(parts) ? parts.map((p: { text?: string }) => p.text ?? "").join("") : "",
    usage: usageOf(u.input_tokens ?? u.prompt_tokens, u.output_tokens ?? u.completion_tokens),
  } as Metered;
}

// ---------------------------------------------------------------------------
// ChatGPT plan (Sign in with ChatGPT). Responses API, billed to the person's ChatGPT plan.
// Rules of this route (OpenAI): stream:true and store:false on every call, all context sent in `input`,
// system text goes in `instructions`, and max_output_tokens / temperature / previous_response_id are not accepted.
// `apiKey` here is the fresh access token the vault opened for "vault:provider.chatgpt".
// ---------------------------------------------------------------------------
const RESPONSES_URL = "https://api.openai.com/v1/responses";

function responsesBody(model: string, messages: ChatMsg[]) {
  const instructions = messages.filter((m) => m.role === "system").map((m) => m.content).filter(Boolean).join("\n\n");
  const input = messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      if (!m.image) return { role: m.role, content: m.content };
      return {
        role: m.role,
        content: [
          { type: m.role === "assistant" ? "output_text" : "input_text", text: m.content },
          { type: "input_image", image_url: `data:${m.image.mediaType};base64,${m.image.data}` },
        ],
      };
    });
  return { model, input, store: false, stream: true, ...(instructions ? { instructions } : {}) };
}

/** Streams a Responses call. Only a stream that reaches response.completed counts as an answer. */
async function streamResponses(accessToken: string, model: string, messages: ChatMsg[], push: (s: string) => void) {
  const res = await fetch(RESPONSES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(responsesBody(model, messages)),
  });
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => ({}));
    const msg = d?.error?.message || d?.message || "request failed";
    if (res.status === 401 || res.status === 403) throw new Error(`ChatGPT plan ${res.status}: ${msg}. Sign in with ChatGPT again in Settings.`);
    throw new Error(`ChatGPT plan ${res.status}: ${msg}`);
  }
  let done = false;
  let failure = "";
  let usage: ProviderUsage = null;
  await readSSE(res, (j) => {
    switch (j?.type) {
      case "response.output_text.delta": if (typeof j.delta === "string" && j.delta) push(j.delta); break;
      case "response.completed": done = true; usage = usageOf(j?.response?.usage?.input_tokens, j?.response?.usage?.output_tokens); break;
      case "response.failed": {
        const code = String(j?.response?.error?.code ?? "");
        const msg = String(j?.response?.error?.message ?? "the model could not answer");
        failure = /subscription_sharing_usage/.test(code)
          ? "ChatGPT plan usage is unavailable right now (the plan's limit may be reached). Try again later or pick another model."
          : `ChatGPT plan: ${msg}`;
        break;
      }
      case "response.incomplete": failure = `ChatGPT plan: the answer was cut short (${j?.response?.incomplete_details?.reason ?? "incomplete"}).`; break;
      case "error": failure = `ChatGPT plan: ${j?.message ?? "stream error"}`; break;
    }
  });
  if (failure) throw new Error(failure);
  if (!done) throw new Error("ChatGPT plan: the connection ended before the answer was complete (unavailable, try again).");
  return usage;
}

async function callChatGPT(accessToken: string, model: string, messages: ChatMsg[]): Promise<Metered> {
  let out = "";
  const usage = await streamResponses(accessToken, model, messages, (t) => { out += t; });
  return { text: out, usage };
}

/** Short outages (rate limit, overloaded, 5xx, network blips) are retried with a growing pause before giving up. */
const TRANSIENT = /(\b429\b|rate.?limit|overloaded|timeout|timed out|fetch failed|ECONN|socket|\b50[0234]\b|unavailable|capacity)/i;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callProviderMetered({
  provider, apiKey, model, messages, maxTokens = 8192, power = false,
}: {
  provider: ProviderId; apiKey: string; model: string; messages: ChatMsg[]; maxTokens?: number;
  power?: boolean;
}): Promise<Metered> {
  const run = (pw: boolean) => {
    switch (provider) {
      case "anthropic": return callAnthropic(apiKey, model, messages, maxTokens, pw);
      case "gemini": return callGemini(apiKey, model, messages, maxTokens, pw);
      case "cohere": return callCohere(apiKey, model, messages);
      case "chatgpt": return callChatGPT(apiKey, model, messages);
      default: return callOpenAICompatible(provider, apiKey, model, messages, pw);
    }
  };
  const once = async () => {
    if (power) {
      try { return await run(true); }
      catch (e) {
        // a busy / rate-limited provider is retried by the loop below; anything else usually means "this model cannot think": answer normally
        if (TRANSIENT.test(e instanceof Error ? e.message : String(e))) throw e;
      }
    }
    return run(false);
  };
  for (let attempt = 0; ; attempt++) {
    try { return await once(); }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt >= 2 || !TRANSIENT.test(msg)) throw e;
      await wait(1200 * (attempt + 1));
    }
  }
}

export async function callProvider(a: Parameters<typeof callProviderMetered>[0]): Promise<string> {
  return (await callProviderMetered(a)).text;
}

// ---------------------------------------------------------------------------
// Fallback chain: rate-limited / overloaded / down -> try the next provider.
// Bad keys and bad requests are NOT retried (that would hide a real problem).
// ---------------------------------------------------------------------------
export type Fallback = { provider: ProviderId; apiKey: string; model: string };
const RETRYABLE = /(\b429\b|rate.?limit|overloaded|timeout|timed out|fetch failed|ECONN|socket|\b5\d\d\b|unavailable|capacity)/i;

export async function callWithFallback(
  primary: { provider: ProviderId; apiKey: string; model: string; messages: ChatMsg[]; maxTokens?: number },
  fallbacks: Fallback[] = []
): Promise<{ reply: string; used: string; usage: ProviderUsage }> {
  const chain: Fallback[] = [{ provider: primary.provider, apiKey: primary.apiKey, model: primary.model }, ...fallbacks];
  let lastErr: unknown;
  for (const c of chain) {
    try {
      const { text: reply, usage } = await callProviderMetered({ ...c, messages: primary.messages, maxTokens: primary.maxTokens });
      return { reply, used: `${c.provider}:${c.model}`, usage };
    } catch (e) {
      lastErr = e;
      if (!RETRYABLE.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("All providers failed.");
}

// ---------------------------------------------------------------------------
// Streaming (plain text deltas). Anthropic + every OpenAI-compatible provider
// stream for real; Gemini/Cohere arrive as one chunk.
// ---------------------------------------------------------------------------
async function readSSE(res: Response, onData: (j: any) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (!d || d === "[DONE]") continue;
      try { onData(JSON.parse(d)); } catch { /* partial json */ }
    }
  }
}

async function streamAnthropic(apiKey: string, model: string, messages: ChatMsg[], maxTokens: number, push: (s: string) => void) {
  const system = messages.find((m) => m.role === "system")?.content;
  const send = (sys: unknown) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: maxTokens, system: sys, messages: anthropicMessages(messages), stream: true }),
  });
  let res = await send(anthropicSystem(system));
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => ({}));
    if (/cache_control/i.test(d?.error?.message ?? "")) res = await send(system);
    else throw new Error(`Anthropic ${res.status}: ${d?.error?.message || "request failed"}`);
  }
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => ({}));
    throw new Error(`Anthropic ${res.status}: ${d?.error?.message || "request failed"}`);
  }
  await readSSE(res, (j) => { if (j.type === "content_block_delta" && j.delta?.type === "text_delta") push(j.delta.text); });
}

async function streamOpenAI(provider: ProviderId, apiKey: string, model: string, messages: ChatMsg[], push: (s: string) => void) {
  const url = OPENAI_COMPATIBLE_URLS[provider];
  if (!url) throw new Error(`No endpoint configured for ${provider}`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, stream: true, messages: messages.map((m) => ({ role: m.role, content: openAIStyleContent(m) })) }),
  });
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => ({}));
    throw new Error(d?.error?.message || d?.error || `${provider} request failed`);
  }
  await readSSE(res, (j) => { const t = j?.choices?.[0]?.delta?.content; if (typeof t === "string" && t) push(t); });
}

export const STREAM_ERROR_MARK = "[[ERROR]]";

export function streamProvider(a: { provider: ProviderId; apiKey: string; model: string; messages: ChatMsg[]; maxTokens?: number }): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      const push = (s: string) => controller.enqueue(enc.encode(s));
      try {
        if (a.provider === "anthropic") await streamAnthropic(a.apiKey, a.model, a.messages, a.maxTokens ?? 8192, push);
        else if (a.provider === "chatgpt") await streamResponses(a.apiKey, a.model, a.messages, push);
        else if (a.provider === "gemini" || a.provider === "cohere") push(await callProvider(a));
        else await streamOpenAI(a.provider, a.apiKey, a.model, a.messages, push);
      } catch (e) {
        push(`${STREAM_ERROR_MARK}${e instanceof Error ? e.message : "Stream failed."}`);
      }
      controller.close();
    },
  });
}