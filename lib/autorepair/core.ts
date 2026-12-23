// Auto-repair brain. Pure: no imports from the app, no network, safe in the browser, on the server and in tests.
// It answers three questions about any failure: WHAT went wrong (diagnose), CAN we fix it by ourselves (preflight / transient),
// and HOW (normalizeArgs, backoff, resolveName). Everything else (retrying, the AI repair agent, the button) is built on this.

export type Category =
  | "approval" | "chunk" | "hydration" | "pc_off" | "login_unreadable" | "not_connected" | "auth" | "forbidden" | "no_credit" | "rate_limit" | "overloaded"
  | "timeout" | "network" | "dns" | "unknown_tool" | "bad_url" | "bad_args" | "not_found" | "too_large" | "blocked" | "refused" | "unknown";

export type UserAction = { kind: "reconnect" | "add_key" | "add_credit" | "wait" | "reload" | "none"; label: string };

export type Diagnosis = {
  category: Category;
  /** the same call may work a moment later */
  transient: boolean;
  /** the call was refused BEFORE it did anything, so running it again can never double an action (even a write) */
  preflight: boolean;
  /** the system can try to fix it without the owner */
  autoFixable: boolean;
  userAction?: UserAction;
  /** one plain sentence for the owner */
  summary: string;
  /** one line for the model, so it chooses a smarter route */
  hint: string;
};

type Rule = [Category, RegExp];
const RULES: Rule[] = [
  ["approval", /waiting for the user'?s approval/i],
  ["chunk", /chunkloaderror|loading chunk [\w-]+ failed|failed to fetch dynamically imported|importing a module script failed|error loading dynamically imported/i],
  ["hydration", /minified react error|hydration|text content does not match|did not match.*server|server rendered.*client|react error #\d+/i],
  ["pc_off", /sandbox_gone|sandbox (not found|expired)|computer (is )?(asleep|paused|off|closed|expired)|browser is (asleep|paused|closed)/i],
  ["login_unreadable", /saved login for .{0,60}(can'?t|cannot) be read|encryption key changed|vault.{0,20}unreadable/i],
  ["not_connected", /(is|are) not connected|no (social media )?account is connected|connector is not connected|not connected for this chat/i],
  ["no_credit", /insufficient[_ ](quota|balance|funds)|credit balance|out of credits?|no credits? (left|remaining)|payment required|\b402\b/i],
  ["auth", /\b401\b|login (for|is no longer valid|expired)|token (expired|invalid|revoked)|session (missing|expired)|sign[- ]?in again|unauthori[sz]ed|invalid[_ ]api[_ ]key|invalid x-api-key|reconnect/i],
  ["forbidden", /\b403\b|forbidden|permission[_ ]denied|insufficient (scope|permission)|access denied/i],
  ["rate_limit", /\b429\b|rate[_ -]?limit|too many requests|quota exceeded|resource[_ ]exhausted|requests per (minute|second)/i],
  ["overloaded", /\b50[0234]\b|\b529\b|overloaded|service unavailable|bad gateway|gateway time-?out|capacity|try again later|internal server error/i],
  ["timeout", /timeout|timed out|took too long|deadline exceeded|etimedout|aborted due to/i],
  ["dns", /enotfound|eai_again|getaddrinfo|could not resolve|econnrefused|name or service not known/i],
  ["network", /fetch failed|failed to fetch|load failed|networkerror|econnreset|socket hang up|network (error|request failed)|connection (reset|closed|lost)|terminated|epipe/i],
  ["unknown_tool", /unknown tool|no tool named|has no tool "/i],
  ["bad_url", /invalid url|invalid_url|unsupported protocol|a url is required|not a valid url|must start with ["']?\/|only https?:/i],
  ["bad_args", /not run:|missing required|is required|are required|must be (a |an )?(string|number|integer|boolean|array|object)|invalid (argument|param|input|value|json)|not valid json|expected .{1,30} (got|but)|validation (failed|error)|malformed|unprocessable|\b400\b|\b422\b|unsupported (method|format)/i],
  ["too_large", /\b413\b|too large|payload too|exceeds? (the )?(limit|maximum)|content too long|context[_ ]length/i],
  ["blocked", /blocked|private (ip|address|host)|ssrf|outside the provider'?s verified|not allowed|robots/i],
  ["refused", /content[_ ]policy|safety|refus(ed|al)|prohibited/i],
  ["not_found", /\b404\b|not found|does not exist|no such/i],
];

const SUMMARY: Record<Category, [string, string, UserAction | undefined]> = {
  approval: ["Waiting for your approval.", "The action waits for the owner's approval; this is not an error.", undefined],
  chunk: ["The app was updated. Reloading it now — your chats and work are safe.", "Frontend chunk failed to load: reload the page.", { kind: "reload", label: "Reload the app" }],
  hydration: ["The app refreshed itself to fix a display problem. Your chats and work are safe.", "Hydration mismatch: clear temporary data and reload once.", { kind: "reload", label: "Reload the app" }],
  pc_off: ["The computer is asleep. Wake it up and it continues where it stopped.", "The cloud computer is off/asleep: this is a calm state, not an error. Wake it instead of retrying.", { kind: "none", label: "Wake the computer" }],
  login_unreadable: ["A saved login can no longer be read.", "The saved login cannot be read: the owner must reconnect it.", { kind: "reconnect", label: "Reconnect it in Connectors" }],
  not_connected: ["This service is not connected yet.", "The service is not connected for this chat: ask the owner to connect it, or use another tool.", { kind: "reconnect", label: "Connect it in Connectors" }],
  no_credit: ["Your AI provider account has no credit left.", "The provider has no credit left: switch provider or tell the owner.", { kind: "add_credit", label: "Add credit or pick another provider" }],
  auth: ["The login for this service expired.", "The login expired: the owner must reconnect it.", { kind: "reconnect", label: "Reconnect it in Connectors" }],
  forbidden: ["This account is not allowed to do that.", "Permission denied: the connected account lacks access or scope.", { kind: "reconnect", label: "Reconnect with the needed permission" }],
  rate_limit: ["The service is limiting requests for a moment.", "Rate limited: wait and retry; do not hammer it.", { kind: "wait", label: "Wait a little" }],
  overloaded: ["The service is busy right now.", "Server busy (5xx): retry shortly, or use another route.", { kind: "wait", label: "Wait a little" }],
  timeout: ["The service took too long to answer.", "Timed out: retry once, or ask for less data.", undefined],
  dns: ["The address could not be reached.", "The host could not be resolved or refused the connection: check the address.", undefined],
  network: ["The connection dropped.", "Network error: retry.", undefined],
  unknown_tool: ["The agent used a tool name that does not exist.", "Unknown tool name: use the closest real name.", undefined],
  bad_url: ["The web address was not valid.", "The URL is invalid: fix the scheme and the host.", undefined],
  bad_args: ["The request was missing or had wrong details.", "Arguments were rejected: fix them against the tool's parameters.", undefined],
  too_large: ["The request was too big.", "Too large: send less data or split it.", undefined],
  blocked: ["The request was blocked for safety.", "Blocked by a safety rule: do not try to bypass it; choose another route.", undefined],
  refused: ["The AI provider refused this request.", "Refused by the provider: rephrase.", undefined],
  not_found: ["The thing that was asked for was not found.", "Not found: check the id, path or name with a read-only tool first.", undefined],
  unknown: ["Something went wrong.", "Unclear error: read it and try another route.", undefined],
};

const TRANSIENT = new Set<Category>(["rate_limit", "overloaded", "timeout", "network"]);
const PREFLIGHT = new Set<Category>(["bad_args", "bad_url", "unknown_tool", "not_connected", "login_unreadable", "auth", "dns", "forbidden", "blocked", "too_large", "approval"]);
const AUTOFIX = new Set<Category>(["rate_limit", "overloaded", "timeout", "network", "unknown_tool", "bad_url", "bad_args", "not_found", "too_large", "unknown", "dns"]);

export function diagnose(text: string): Diagnosis {
  const t = String(text ?? "");
  const hit = RULES.find(([, re]) => re.test(t));
  const category: Category = hit ? hit[0] : "unknown";
  const [summary, hint, userAction] = SUMMARY[category];
  return { category, transient: TRANSIENT.has(category), preflight: PREFLIGHT.has(category), autoFixable: AUTOFIX.has(category), summary, hint, ...(userAction ? { userAction } : {}) };
}

// ---------- signature (same problem => same id, whatever the numbers / urls / ids inside are) ----------
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
export function signature(kind: string, where: string, text: string): string {
  const norm = String(text ?? "").toLowerCase().replace(/https?:\/\/\S+/g, "<url>").replace(/[0-9a-f]{8,}/g, "<id>").replace(/\d+/g, "#").replace(/["'`][^"'`]{0,80}["'`]/g, "<q>").replace(/\s+/g, " ").slice(0, 160);
  return `${kind}_${hash(`${where}|${norm}`)}`.replace(/[^A-Za-z0-9_-]/g, "");
}

// ---------- secrets never leave in a report ----------
const SECRETS: Array<[RegExp, string]> = [
  [/\b(sk|rk|pk|xox[abprs]|ghp|gho|github_pat|AIza|AKIA|ya29)[-_A-Za-z0-9]{12,}/g, "[key]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[jwt]"],
  [/([?&](?:key|token|secret|password|code|api_key|access_token)=)[^&\s]+/gi, "$1[x]"],
  [/\bvault:[\w.-]+/g, "[vault]"],
];
export function scrub(text: unknown, max = 600): string {
  let t = String(text ?? "");
  for (const [re, to] of SECRETS) t = t.replace(re, to);
  return t.length > max ? t.slice(0, max) + "…" : t;
}

// ---------- back-off ----------
/** Milliseconds to wait before try number `attempt` (0, 1, 2 ...). A server's own "retry after" wins (capped). */
export function backoff(attempt: number, retryAfterMs?: number, cap = 8000): number {
  if (retryAfterMs && retryAfterMs > 0) return Math.min(cap, retryAfterMs);
  return Math.min(cap, 600 * 2 ** attempt + (attempt * 137) % 250);
}
export function retryAfterOf(text: string): number | undefined {
  const m = /retry[- ]?after[:= ]+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min)?|(?:try again|wait) in (\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min)?/i.exec(String(text ?? ""));
  if (!m) return undefined;
  const n = Number(m[1] ?? m[3]), u = (m[2] ?? m[4] ?? "s").toLowerCase();
  if (!Number.isFinite(n)) return undefined;
  return Math.round(u === "ms" ? n : u.startsWith("m") && u !== "ms" ? n * 60_000 : n * 1000);
}

// ---------- tool names ----------
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Did you mean: a, b, c?" -> ["a","b","c"] */
export function parseSuggestions(text: string): string[] {
  const m = /did you mean:?\s*([^?\n]+)\?/i.exec(String(text ?? ""));
  return m ? m[1].split(",").map((x) => x.trim()).filter(Boolean) : [];
}
/** The one real name this wrong name clearly means, or null (never guesses between several). */
export function resolveName(wrong: string, candidates: string[]): string | null {
  const w = squash(wrong);
  const exact = candidates.filter((c) => squash(c) === w);
  if (exact.length === 1) return exact[0];
  const tail = (s: string) => squash(s.split(".").slice(-1)[0]);
  const byTail = candidates.filter((c) => tail(c) === tail(wrong));
  if (byTail.length === 1) return byTail[0];
  if (candidates.length === 1) return candidates[0];
  return null;
}

// ---------- arguments ----------
const ALIASES: Record<string, string[]> = {
  query: ["q", "search", "keyword", "keywords", "term", "question", "text"],
  url: ["link", "uri", "href", "website", "site", "page", "address"],
  to: ["email", "recipient", "recipients", "mail", "address"],
  body: ["content", "message", "html", "text"],
  subject: ["title", "heading"],
  path: ["file", "filepath", "filename", "file_path", "location"],
  content: ["text", "body", "data", "contents"],
  repo: ["repository", "repo_name", "project"],
  name: ["title", "label"],
  id: ["identifier", "_id", "uuid", "key"],
  steps: ["tasks", "plan", "items"],
  items: ["rows", "list", "entries", "records"],
};
const WRAPPERS = ["args", "arguments", "input", "parameters", "params", "payload"];
const URL_KEY = /(^|_)(url|link|uri|href|website|site)$/i;
const MAIL_KEY = /^(to|cc|bcc|email|recipient)$/i;
const INVISIBLE = /[\u200B-\u200D\uFEFF\u2060]/g;

export function fixUrl(v: string): string {
  let u = v.replace(INVISIBLE, "").replace(/\u00a0/g, " ").trim().replace(/^[<"'`(\[]+|[>"'`)\].,;:!]+$/g, "").trim();
  if (!u) return v;
  u = u.replace(/^(https?)\/\//i, "$1://").replace(/^(https?):\/(?!\/)/i, "$1://").replace(/^htp(s?):\/\//i, "http$1://");
  if (/^mailto:/i.test(u) || /^tel:/i.test(u)) return u;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u) && /^[\w-]+(\.[\w-]+)+([/:?#].*)?$/.test(u)) u = "https://" + u;
  return u.replace(/\s/g, "%20");
}

export type Normalized = { args: Record<string, unknown>; changes: string[] };

/** Missing argument names an error talks about: `missing required argument "url"`, `url is required`, `A URL is required.` */
export function missingFrom(text: string): string[] {
  const out = new Set<string>();
  const t = String(text ?? "");
  for (const m of t.matchAll(/(?:missing(?: required)?(?: argument| param(?:eter)?| field)?|required (?:argument|param(?:eter)?|field))[^"'`\w]{0,6}["'`]?([a-z_][\w]*)["'`]?/gi)) out.add(m[1].toLowerCase());
  for (const m of t.matchAll(/["'`]?\b([a-z_][\w]*)["'`]? (?:is|are) required/gi)) out.add(m[1].toLowerCase());
  if (/\ba url is required\b/i.test(t)) out.add("url");
  out.delete("argument"); out.delete("param"); out.delete("parameter"); out.delete("field");
  return [...out];
}

/** Deterministic clean-up of a tool call's arguments. Never invents a value: it only moves, trims, unwraps and re-types what is there. */
export function normalizeArgs(input: Record<string, unknown>, errorText = ""): Normalized {
  const changes: string[] = [];
  let args: Record<string, unknown> = { ...input };

  // {"args": {...}} -> {...}
  const keys = Object.keys(args);
  if (keys.length === 1 && WRAPPERS.includes(keys[0]) && args[keys[0]] && typeof args[keys[0]] === "object" && !Array.isArray(args[keys[0]])) {
    args = { ...(args[keys[0]] as Record<string, unknown>) };
    changes.push(`unwrapped "${keys[0]}"`);
  }

  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "string") {
      let s = v.replace(INVISIBLE, "").replace(/\u00a0/g, " ");
      if (URL_KEY.test(k)) s = fixUrl(s);
      else if (MAIL_KEY.test(k)) s = s.trim().replace(/^mailto:/i, "").replace(/^.*<([^>]+@[^>]+)>.*$/, "$1");
      else s = s.trim();
      if (/^(null|undefined|none|n\/a)$/i.test(s)) { delete args[k]; changes.push(`dropped empty "${k}"`); continue; }
      if (s !== v) { args[k] = s; changes.push(`cleaned "${k}"`); }
    }
  }

  // supply a missing argument from an alias the model used instead
  for (const need of missingFrom(errorText)) {
    if (args[need] !== undefined && args[need] !== "") continue;
    const alts = (ALIASES[need] ?? []).filter((a) => a in args && args[a] !== undefined && args[a] !== "");
    if (alts.length === 1) { args[need] = args[alts[0]]; delete args[alts[0]]; changes.push(`"${alts[0]}" -> "${need}"`); }
    else if (need === "url" || URL_KEY.test(need)) {
      const found = Object.entries(args).filter(([, v]) => typeof v === "string" && /^(https?:\/\/|www\.)\S+$/i.test(v.trim()));
      if (found.length === 1) { args[need] = fixUrl(String(found[0][1])); delete args[found[0][0]]; changes.push(`"${found[0][0]}" -> "${need}"`); }
    }
  }
  return { args, changes };
}

/** What to tell the model after every automatic attempt failed. */
export function repairNote(d: Diagnosis, tried: string[], lesson?: string): string {
  return `\n[Auto-repair: ${tried.length ? `tried ${tried.join("; ")}; ` : "nothing to retry safely; "}${d.hint}${lesson ? ` Known fix from before: ${lesson}` : ""}]`;
}

/** A tool whose name says it only reads (used when the tool itself did not say). */
export const READISH = /^(get|list|search|find|read|fetch|query|describe|lookup|view|check|count|show|extract|detect|inspect|preview|validate)/i;
export const looksRead = (name: string) => READISH.test(String(name).split(".").slice(-1)[0] ?? "") || /^(web|verify|text|math|date|convert|data|json|validate|encode|color|dev|dns|domain|stats|geo)\./i.test(name);
