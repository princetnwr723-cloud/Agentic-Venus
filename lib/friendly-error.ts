// The one place that decides what the owner is allowed to read when something
// goes wrong. Raw technical errors (React error numbers, stack traces, HTTP
// codes, Firestore/E2B/Composio jargon, JSON, URLs with ids) NEVER reach the
// screen: every failure becomes one short, calm, plain-English sentence with
// the way forward. The raw text stays in console/server logs for debugging.
//
// Pure, no imports: used in the browser, on the server and in tests.

export type FriendlyKind =
  | "hydration" | "chunk" | "pc_off" | "pc_gone" | "offline" | "network" | "auth"
  | "rate_limit" | "provider_limit" | "no_credit" | "not_connected" | "timeout"
  | "too_large" | "not_found" | "blocked" | "unknown";

const RULES: Array<[FriendlyKind, RegExp]> = [
  // React hydration / render mismatches and minified React errors (#425 etc.)
  ["hydration", /minified react error|hydration|did not match|text content does not match|server rendered|client rendered|react error #\d+/i],
  ["chunk", /chunkloaderror|loading chunk|dynamically imported module|importing a module script|failed to fetch dynamically/i],
  // the cloud computer / browser is off, asleep, paused or closed: a calm state, never an error
  ["pc_gone", /sandbox_gone|sandbox (not found|expired|does not exist)|computer (has )?expired|old computer/i],
  ["pc_off", /(sandbox|computer|browser|pc|desktop|session).{0,40}(paused|asleep|sleeping|stopped|closed|not running|offline|disconnected|not started)|paused.{0,20}(sandbox|computer|browser)|no computer yet|computer is off/i],
  ["offline", /\boffline\b|no internet|internet (connection )?(lost|dropped|unavailable)/i],
  ["auth", /\b401\b|unauthori[sz]ed|token (expired|invalid|revoked)|session (missing|expired)|sign[- ]?in again|login (expired|is no longer valid)|invalid[_ ]api[_ ]key|api key not valid|permission[_ -]denied|firestore[\/-]permission|insufficient permissions|auth\//i],
  ["no_credit", /insufficient[_ ](quota|balance|funds)|credit balance|out of credits?|no credits? (left|remaining)|payment required|\b402\b/i],
  ["provider_limit", /usage limit|quota exceeded|exceeded your current quota|spend limit|monthly limit|billing/i],
  ["rate_limit", /\b429\b|rate[_ -]?limit|too many requests|resource[_ ]exhausted|requests per (minute|second)/i],
  ["not_connected", /is not connected|not connected for this chat|connector is not connected|no account is connected/i],
  ["timeout", /timeout|timed out|deadline exceeded|etimedout|took too long|firestore did not answer|unavailable.*(firestore|database)/i],
  ["too_large", /\b413\b|too large|payload too|exceeds? (the )?(limit|maximum)|request body is too large/i],
  ["not_found", /\b404\b|not found|does not exist|no such/i],
  ["blocked", /\b403\b|forbidden|blocked|not allowed|access denied/i],
  ["network", /fetch failed|failed to fetch|load failed|networkerror|econnreset|econnrefused|enotfound|eai_again|socket hang up|connection (reset|closed|lost|dropped)|network (error|request failed)|terminated|epipe|getaddrinfo/i],
];

export function friendlyKind(text: string): FriendlyKind {
  const t = String(text ?? "");
  return RULES.find(([, re]) => re.test(t))?.[0] ?? "unknown";
}

const SENTENCE: Record<FriendlyKind, string> = {
  hydration: "The app refreshed itself to fix a display problem. Your chats and work are safe.",
  chunk: "The app was updated. Reloading it now — your chats and work are safe.",
  pc_off: "The computer is asleep. Wake it up and it continues where it stopped.",
  pc_gone: "That computer has closed. Open a new one — your chats and files are safe.",
  offline: "You are offline right now. Your work is saved and continues when the connection returns.",
  network: "The connection dropped for a moment. Please try again — nothing is lost.",
  auth: "Your sign-in needs a refresh. Please sign in again, then continue.",
  rate_limit: "That service is limiting requests for a moment. Please wait a little and try again.",
  provider_limit: "The AI provider's usage limit is reached. Work continues by itself when the limit resets.",
  no_credit: "Your AI provider account has no credit left. Add credit, or pick another provider in Settings.",
  not_connected: "This service is not connected yet. Connect it in Connectors, then try again.",
  timeout: "That took too long to answer. Please try again in a moment.",
  too_large: "That was too big to send. Please send a smaller file or a shorter message.",
  not_found: "That could not be found. It may have been moved or deleted.",
  blocked: "That action is not allowed for this account.",
  unknown: "Something went wrong. Please try again in a moment — your work is safe.",
};

/** Text that must never be shown as-is: codes, stacks, JSON, ids, jargon, minified errors. */
const TECHNICAL =
  /minified react|react error #|hydration|chunkload|stack|undefined|\[object|nan\b|request_id|traceback|at\s+\S+\.(ts|tsx|js|mjs):\d+|\b[45]\d\d\b\s*[:(]|\{[^{}]*"[^"]+"\s*:|https?:\/\/\S{40,}|firestore\/|sandbox[_ -](gone|id)|webhook|bearer|jwt|exception|errno|econn|enotfound|sql|postgres|next\.js|webpack|module not found|cannot read propert|is not a function|typeerror|referenceerror|syntaxerror/i;

export function isTechnical(text: string): boolean {
  const t = String(text ?? "").trim();
  if (!t) return true;
  if (TECHNICAL.test(t)) return true;
  // a long unbroken token (id / hash / base64) or mostly punctuation is not a sentence for the owner
  if (/\S{48,}/.test(t)) return true;
  const letters = (t.match(/[a-z]/gi) ?? []).length;
  return letters < Math.max(4, t.length * 0.45);
}

/**
 * Any error (Error, string, unknown) -> one calm English sentence for the screen.
 * A message that is already plain English (our own authored copy) passes through;
 * anything technical is replaced by the sentence for its kind. `fallback` is the
 * caller's own plain sentence for the unknown case.
 */
export function friendlyErrorText(input: unknown, fallback?: string): string {
  const raw = input instanceof Error ? input.message : typeof input === "string" ? input : "";
  const t = String(raw ?? "").replace(/\s+/g, " ").trim();
  const kind = friendlyKind(t);
  // known kinds always get the calm sentence (even if the raw text looked readable,
  // e.g. "The login for this service expired. 401 ..." must not leak the code)
  if (kind !== "unknown") return SENTENCE[kind];
  if (t && !isTechnical(t) && t.length <= 240) return t;
  const fb = String(fallback ?? "").replace(/\s+/g, " ").trim();
  if (fb && !isTechnical(fb)) return fb.slice(0, 240);
  return SENTENCE.unknown;
}

/** For API routes: our own authored RequestError copy passes; everything else is sanitized. */
export function publicErrorText(input: unknown, fallback?: string, authored = false): string {
  if (authored && input instanceof Error && input.message && !isTechnical(input.message)) {
    return input.message.replace(/\s+/g, " ").trim().slice(0, 300);
  }
  return friendlyErrorText(input, fallback);
}

/** The calm status line for a cloud computer that is off / asleep / gone. Never an error. */
export function pcCalmStatus(input: unknown): { state: "asleep" | "closed" | "ready"; text: string; action: "Wake up" | "Open computer" | null } {
  const kind = friendlyKind(input instanceof Error ? input.message : String(input ?? ""));
  if (kind === "pc_gone") return { state: "closed", text: SENTENCE.pc_gone, action: "Open computer" };
  if (kind === "pc_off" || kind === "network" || kind === "timeout" || kind === "offline") {
    return { state: "asleep", text: SENTENCE.pc_off, action: "Wake up" };
  }
  return { state: "ready", text: "", action: null };
}
