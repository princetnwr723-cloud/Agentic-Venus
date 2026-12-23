// Fail-handling brain (Phase 1). Pure: no network, no app state, tested with fakes.
// It strengthens what already exists instead of replacing it:
//   - autorepair/heal.ts already retries/repairs ONE tool call silently;
//   - loop.ts already saves state after every step (checkpoint/resume) and pauses on HITL cards;
//   - tools/verify.ts already checks claims against a page when the model remembers to call it.
// What was missing, and lives here:
//   1. a 3-route fallback plan after a failure (browser -> search -> read/tool, or the reverse order
//      when that fits better), naming only tools this run really has;
//   2. a hard cap on repeating the exact same call (no loops, no double write);
//   3. "ask the human only when truly needed" classification (captcha / OTP / approval / login);
//   4. an evidence check of the FINAL answer: hard numbers and links must appear in the task or in a
//      tool result, otherwise the model is sent back to verify, and failing that the answer carries
//      an honest "not verified" note instead of a confident invention.
import { diagnose } from "../autorepair/core.ts";
import type { AgentMsg } from "./types.ts";

// ---------- routes ----------
export type RouteKind = "browser" | "search" | "read" | "tool";

export function routeKindOf(name: string): RouteKind {
  const n = String(name ?? "").toLowerCase();
  if (/^(browser|pc|computer|terminal)\./.test(n)) return "browser";
  if (n === "web.search" || /(^|\.)search(_|\.|$)/.test(n) || n.endsWith(".research")) return "search";
  if (/^(web\.read|web\.text_of_page|web\.find_in_page|verify\.|rss\.|wiki\.)/.test(n)) return "read";
  return "tool";
}

/** Polling tools are meant to be called again with the same arguments while something runs. */
export const isPollTool = (name: string): boolean =>
  /(^|\.)(status|check|wait|poll)(_|$|\.)/.test(String(name ?? "").toLowerCase()) || /^(browser|mission|plan|mail)\.status$/.test(name);

// ---------- human only when truly needed ----------
export type HumanNeed = { kind: "captcha" | "otp" | "approval" | "login" | "reconnect"; instruction: string };

/**
 * The few things only the owner can do. Everything else must be tried another way first:
 * a captcha on ONE site is a reason to try another source, and only a reason to ask when the
 * task must happen on that exact site/account.
 */
export function humanNeededFor(text: string): HumanNeed | null {
  const t = String(text ?? "");
  if (/captcha|recaptcha|hcaptcha|verify (that )?you are (a )?human|i'?m not a robot|are you a robot/i.test(t))
    return { kind: "captcha", instruction: "First try another route or source that does not need this check. Only if the task must happen on this exact site/account, use request_takeover so the owner solves the captcha on the screen. Never try to bypass it." };
  if (/\botp\b|one[- ]time (code|password)|verification code|authenticator|2[- ]?step|two[- ]factor|\b2fa\b|security code (was |is )?sent/i.test(t))
    return { kind: "otp", instruction: "Only the owner has this code: use request_login with fields [\"otp\"] for THIS screen only. Never ask for the code in chat text, and never guess it." };
  if (/waiting for (the )?(user'?s |owner'?s )?approval|needs? (the )?(owner'?s )?approval|approve (this|the) (payment|purchase|action)/i.test(t))
    return { kind: "approval", instruction: "This waits for the owner's approval card. Do not work around it; describe exactly what will happen and let the card decide." };
  if (/log ?in (is )?required|please log ?in|sign ?in to continue|session (has )?expired|password (is )?required/i.test(t))
    return { kind: "login", instruction: "First check a public route (web.search / web.read) or a connected tool. If the owner's own account is truly needed, use request_login for only the boxes this screen asks for. Never ask for a password in chat." };
  const d = diagnose(t);
  if (d.category === "not_connected" || d.category === "login_unreadable" || d.category === "auth")
    return { kind: "reconnect", instruction: "First try another connected tool or a public route (web.search / web.read / browser.run). Only if this exact account's data is essential, tell the owner to reconnect it in Connectors; do not keep retrying the dead login." };
  return null;
}

// ---------- 3-route fallback ----------
const pick = (available: string[], prefs: string[], exclude: string): string | null => {
  for (const p of prefs) if (p !== exclude && available.includes(p)) return p;
  return null;
};
const anyOfKind = (available: string[], kind: RouteKind, exclude: string): string | null =>
  available.find((n) => n !== exclude && routeKindOf(n) === kind) ?? null;

/**
 * Route 2 and Route 3 for a failed step, in the order that fits the failure.
 * Only tools in `available` are named, so the model is never sent to a tool it does not have.
 */
export function fallbackRoutes(name: string, errorText: string, available: string[]): string[] {
  const kind = routeKindOf(name);
  const d = diagnose(errorText);
  const search = pick(available, ["web.search"], name) ?? anyOfKind(available, "search", name);
  const read = pick(available, ["web.read", "web.text_of_page"], name);
  const browser = pick(available, ["browser.run"], name);
  const finder = pick(available, ["composio.search", "tools.search"], name);
  const verify = pick(available, ["verify.facts", "verify.urls"], name);

  const routes: Array<string | null> = [];
  const add = (...xs: Array<string | null>) => { for (const x of xs) if (x && !routes.includes(x)) routes.push(x); };

  if (d.category === "bad_args" || d.category === "bad_url" || d.category === "unknown_tool") {
    // the call itself was wrong: one corrected try, then look the right value up, then another route
    add(search, read, finder, browser);
  } else if (kind === "browser") {
    add(search, read, verify, finder); // browser -> search -> read the best page directly
  } else if (kind === "search") {
    add(read, browser, finder); // search -> read a known/best URL -> real browser
  } else if (kind === "read") {
    add(browser, search, verify); // read blocked/JS-only -> browser -> search for another source
  } else if (d.category === "not_found") {
    add(search, read, browser, finder); // wrong id/name: look it up before trying again
  } else if (d.category === "auth" || d.category === "not_connected" || d.category === "forbidden" || d.category === "login_unreadable") {
    add(finder, search, read, browser); // another connected tool, then a public route
  } else {
    add(finder, search, browser, read); // tool -> find another tool -> search -> browser
  }
  return routes.filter((x): x is string => Boolean(x)).slice(0, 2);
}

const ROUTE_HOW: Record<string, string> = {
  "web.search": "search the web with a shorter/different query, then read the best result",
  "web.read": "read the best known URL directly as text",
  "web.text_of_page": "read the page as plain text",
  "browser.run": "use the cloud browser (real Chrome) for this step",
  "composio.search": "find another connected app/tool that can do this, then run it",
  "tools.search": "find a different built-in tool for this",
  "verify.facts": "check the claim against its source page",
  "verify.urls": "check which of the links are really live",
};

/** The note appended to a failed (or empty) tool result so the next step is a different route, not a repeat. */
export function fallbackNote(name: string, errorText: string, available: string[]): string {
  if (/^BLOCKED by auto-review/i.test(String(errorText ?? "").trim())) return ""; // a safety block is never routed around
  const human = humanNeededFor(errorText);
  const routes = fallbackRoutes(name, errorText, available);
  const lines = routes.map((r, i) => `Route ${i + 2}: ${r} — ${ROUTE_HOW[r] ?? "try this different route"}.`);
  const head = `[Fallback: "${name}" did not finish this step. Do NOT repeat the same call unchanged.`;
  const tail = human
    ? ` ${human.instruction}]`
    : ` Try at most these routes for this step; if they also fail, finish what you can, say what you tried, and name the one thing you need from the owner. Do not ask the owner for anything a tool can find.]`;
  return `\n${head}${lines.length ? " " + lines.join(" ") : ""}${tail}`;
}

/** A success with nothing in it is a failure for planning: the next step must change query or route. */
export function looksEmpty(text: string): boolean {
  const t = String(text ?? "").replace(/<untrusted[^>]*>|<\/untrusted>/gi, "").trim();
  if (!t || t === "(empty)") return true;
  return t.length < 220 && /^(no results?|no matches|nothing found|not found|none found|no data|empty)\b/i.test(t);
}

// ---------- attempt cap (no loops, no double write) ----------
export type Attempt = { name: string; fails: number; oks: number };
export type Attempts = Record<string, Attempt>;

const stable = (v: unknown): string => {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
};
const hash = (s: string): string => {
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { a = ((a << 5) + a + s.charCodeAt(i)) | 0; b = ((b << 5) + b + s.charCodeAt(i)) | 0; }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
};

/** Signature of one exact call. Only the hash is stored, so argument values (secrets included) never sit in state. */
export const callSignature = (name: string, args: Record<string, unknown>): string => `${name}#${hash(stable(args ?? {}))}`;

export const MAX_SAME_FAILED = 2; // the same exact call may fail twice (one fix in between), never a third time
export const MAX_SAME_READ_OK = 3; // re-reading the identical thing a 4th time adds nothing

export function recordAttempt(attempts: Attempts, name: string, args: Record<string, unknown>, ok: boolean): Attempts {
  const sig = callSignature(name, args);
  const cur = attempts[sig] ?? { name, fails: 0, oks: 0 };
  attempts[sig] = { name, fails: cur.fails + (ok ? 0 : 1), oks: cur.oks + (ok ? 1 : 0) };
  // keep the ledger bounded inside the saved state
  const keys = Object.keys(attempts);
  if (keys.length > 120) for (const k of keys.slice(0, keys.length - 120)) delete attempts[k];
  return attempts;
}

/**
 * Writes that must never happen twice with identical arguments (send/post/pay/call/start a job).
 * Idempotent or repeat-by-design writes are exempt: re-running a terminal command after a fix,
 * rewriting the same file, saving the same memory are normal work, not duplicates.
 */
export const isOneShotWrite = (name: string): boolean =>
  !/^(terminal|file|plan|memory|profile|skill|repo\.write_file|attachments)\b/.test(name.toLowerCase()) &&
  /(send|post|publish|pay|charge|call|start|run|push|delete|upload|order|book|create_issue|invite)/i.test(name);

/** Why this exact call must not run again, or null when it may. */
export function repeatBlock(attempts: Attempts, name: string, args: Record<string, unknown>, risk: "read" | "write" | undefined): string | null {
  if (isPollTool(name) || /^terminal\./.test(name)) return null; // re-running a command after a fix is the job
  const a = attempts[callSignature(name, args)];
  if (!a) return null;
  if (a.fails >= MAX_SAME_FAILED)
    return `This exact "${name}" call already failed ${a.fails} times with the same arguments, so it was not run again. Change the arguments in a real way, or take a different route.`;
  if (risk === "write" && a.oks >= 1 && isOneShotWrite(name))
    return `This exact "${name}" action already succeeded once in this task, so it was not run again (that would do it twice). If the owner truly wants it done again, ask them first; otherwise continue with the next step.`;
  if (risk !== "write" && a.oks >= MAX_SAME_READ_OK)
    return `This exact "${name}" call already returned its result ${a.oks} times, so it was not run again. Use the result you already have, or change the arguments.`;
  return null;
}

// ---------- checkpoint ----------
export type Checkpoint = { round: number; done: string[]; failed: string[]; at: number };

export function updateCheckpoint(cp: Checkpoint | undefined, round: number, name: string, ok: boolean, now: number): Checkpoint {
  const done = [...(cp?.done ?? [])], failed = [...(cp?.failed ?? [])];
  const list = ok ? done : failed;
  if (list[list.length - 1] !== name) list.push(name);
  return { round, done: done.slice(-30), failed: failed.slice(-30), at: now };
}

export function resumeNote(cp: Checkpoint | undefined, round: number, queued: number): string {
  const done = cp?.done.length ?? 0;
  return `Resumed from checkpoint (round ${Math.max(round, cp?.round ?? 0)}${done ? `, ${done} step${done === 1 ? "" : "s"} already done` : ""}${queued ? `, ${queued} queued call${queued === 1 ? "" : "s"} to finish first` : ""}). Nothing already done is repeated.`;
}

// ---------- evidence check of the final answer ----------
export type Claim = { text: string; kind: "url" | "email" | "phone" | "money" | "percent" | "number" | "date" };

const stripCode = (s: string): string =>
  String(s ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ");

const normNum = (raw: string): string => {
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? String(n) : raw.replace(/,/g, "");
};

/** Hard claims only: links, contacts, money, percents, unit numbers and big numbers. Small plain counts ("3 steps") are the agent's own tally, not a fact to prove. */
export function extractClaims(answer: string): Claim[] {
  const text = stripCode(answer);
  const out: Claim[] = [];
  const seen = new Set<string>();
  const add = (kind: Claim["kind"], raw: string) => {
    const t = raw.trim().replace(/[.,;:!?)\]]+$/, "");
    const key = `${kind}:${t.toLowerCase()}`;
    if (t && !seen.has(key)) { seen.add(key); out.push({ text: t, kind }); }
  };
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) add("url", m[0]);
  for (const m of text.matchAll(/\b[\w.+-]+@[\w-]+\.[\w.]{2,}\b/g)) add("email", m[0]);
  for (const m of text.matchAll(/(?:₹|Rs\.?|INR|\$|USD|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|thousand|lakh|crore|million|billion))?|\d[\d,]*(?:\.\d+)?\s?(?:rupees|dollars|euros|pounds)\b/gi)) add("money", m[0]);
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?\s?%/g)) add("percent", m[0]);
  for (const m of text.matchAll(/\+\d[\d\s-]{8,}\d/g)) add("phone", m[0]);
  for (const m of text.matchAll(/\b\d[\d,]*(?:\.\d+)?\s?(?:kg|km|gb|mb|tb|°c|users?|followers?|subscribers?|views?|stars?|reviews?|downloads?|seats?|rooms?)\b/gi)) add("number", m[0]);
  for (const m of text.matchAll(/\b\d(?:\.\d+)?\s?\/\s?(?:5|10)\b/g)) add("number", m[0]); // a rating like 4.5/5
  for (const m of text.matchAll(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{4,}(?:\.\d+)?\b/g)) {
    if (/^(19|20)\d{2}$/.test(m[0])) continue; // a year is a date, not a measured fact
    add("number", m[0]);
  }
  // booking-style dates: "10 Feb 2027", "Feb 10-12, 2027", "2027-02-10", "10/02/2027"
  for (const m of text.matchAll(/\b(?:\d{1,2}\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:\s*[-–]\s*\d{1,2})?(?:,?\s+20\d{2})?\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:,?\s+20\d{2})?\b|\b20\d{2}-\d{2}-\d{2}\b/gi)) add("date", m[0]);
  return out.slice(0, 24);
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** Every (month, day) and (year, month, day) a text mentions, in any common format. */
export function dateKeysIn(text: string): Set<string> {
  const out = new Set<string>();
  const t = String(text ?? "");
  for (const m of t.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) {
    out.add(`${Number(m[2])}-${Number(m[3])}`); out.add(`${m[1]}-${Number(m[2])}-${Number(m[3])}`);
  }
  for (const m of t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?(?:,?\s+(20\d{2}))?\b/gi)) {
    const mo = MONTHS[m[1].toLowerCase()];
    out.add(`${mo}-${Number(m[2])}`); if (m[3]) out.add(`${mo}-${Number(m[3])}`);
    if (m[4]) { out.add(`${m[4]}-${mo}-${Number(m[2])}`); if (m[3]) out.add(`${m[4]}-${mo}-${Number(m[3])}`); }
  }
  for (const m of t.matchAll(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:,?\s+(20\d{2}))?\b/gi)) {
    const mo = MONTHS[m[2].toLowerCase()];
    out.add(`${mo}-${Number(m[1])}`); if (m[3]) out.add(`${m[3]}-${mo}-${Number(m[1])}`);
  }
  return out;
}

const urlKey = (u: string): string => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "").toLowerCase()}${x.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch { return u.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, ""); }
};

/** Numbers as plain values found in a text, with k/lakh/crore/million expanded, so "₹1.5 lakh" matches "150000". */
function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/\d[\d,]*(?:\.\d+)?(?:\s?(k|thousand|lakh|crore|million|billion))?/gi)) {
    const base = Number(m[0].replace(/,/g, "").replace(/[a-z]/gi, ""));
    if (!Number.isFinite(base)) continue;
    const mult = { k: 1e3, thousand: 1e3, lakh: 1e5, crore: 1e7, million: 1e6, billion: 1e9 }[(m[1] ?? "").toLowerCase()] ?? 1;
    out.add(String(base * mult));
    out.add(normNum(m[0].replace(/[a-z]/gi, "")));
  }
  return out;
}

const claimValue = (c: Claim): string => {
  const m = /\d[\d,]*(?:\.\d+)?(?:\s?(k|thousand|lakh|crore|million|billion))?/i.exec(c.text);
  if (!m) return "";
  const base = Number(m[0].replace(/,/g, "").replace(/[a-z]/gi, ""));
  const mult = { k: 1e3, thousand: 1e3, lakh: 1e5, crore: 1e7, million: 1e6, billion: 1e9 }[(m[1] ?? "").toLowerCase()] ?? 1;
  return Number.isFinite(base) ? String(base * mult) : "";
};

/**
 * Claims in the answer that appear neither in the owner's task nor in any tool result.
 * A calculation the answer itself shows ("2 × 500 = 1000") is its own evidence for plain numbers.
 */
export function unsupportedClaims(answer: string, task: string, messages: AgentMsg[]): Claim[] {
  const claims = extractClaims(answer);
  if (!claims.length) return [];
  const evidence: string[] = [task];
  for (const m of messages) for (const b of m.content) if (b.type === "tool_result" && !b.isError) evidence.push(b.content);
  const hay = evidence.join("\n");
  const hayLower = hay.toLowerCase();
  const hayNums = numbersIn(hay);
  const hayUrls = new Set([...hay.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].map((m) => urlKey(m[0])));
  const showsMath = /\d\s*[×x*+=]\s*[₹$€£]?\s*\d|\d\s+[-/]\s+[₹$€£]?\d/.test(stripCode(answer)); // not "4.9/5" (a rating)

  return claims.filter((c) => {
    if (c.kind === "url") {
      if (hayUrls.has(urlKey(c.text)) || hayLower.includes(c.text.toLowerCase().replace(/\/+$/, ""))) return false;
      // a site's home/short link is supported when that host really appeared in a result;
      // a deep invented path on a real host is not
      const key = urlKey(c.text), host = key.split("/")[0], depth = key.split("/").filter(Boolean).length - 1;
      return !(depth <= 1 && [...hayUrls].some((u) => u.split("/")[0] === host));
    }
    if (c.kind === "email") return !hayLower.includes(c.text.toLowerCase());
    if (c.kind === "phone") {
      const digits = c.text.replace(/\D/g, "");
      const hayPhones = [...hay.matchAll(/\+?\d[\d\s-]{8,}\d/g)].map((m) => m[0].replace(/\D/g, ""));
      return !hayPhones.includes(digits) && !hayLower.includes(c.text.toLowerCase());
    }
    if (c.kind === "date") {
      // a date the owner gave, or one a tool result carried, is fine; a date
      // clearly labelled as an assumption the owner can change is fine too.
      // An invented booking date presented as fact is not.
      if (/assum|if these dates|dates don'?t work|tell me (your|the) dates|change the dates/i.test(answer)) return false;
      const want = dateKeysIn(c.text);
      const have = dateKeysIn(hay);
      return ![...want].some((k) => have.has(k));
    }
    const v = claimValue(c);
    if (v && hayNums.has(v)) return false;
    // a calculation shown in the answer is auditable by the owner, so its result is not "invented";
    // links/contacts above are still checked either way
    if (showsMath) return false;
    return true;
  });
}

export function evidenceNudge(claims: Claim[], available: string[]): string {
  const list = claims.map((c) => `"${c.text}"`).join(", ");
  const how = [
    available.includes("verify.facts") ? "verify.facts against the source page" : "",
    available.includes("web.read") ? "web.read the source" : "",
    available.includes("web.search") ? "web.search for it" : "",
  ].filter(Boolean).join(", or ");
  return `EVIDENCE CHECK: your answer states ${list}, but ${claims.length === 1 ? "it does" : "they do"} not appear in the owner's message or in any tool result of this task. Do not present unverified numbers or links as fact. ${how ? `Check now (${how}), then correct the answer to what the source really says.` : "Correct the answer to what your tool results really say."} If you cannot verify a claim, remove it or keep it only with an explicit "not verified" note next to it.`;
}

export const honestNote = (claims: Claim[]): string =>
  claims.length
    ? `\n\nNote: I could not verify ${claims.map((c) => `"${c.text}"`).join(", ")} against the sources I checked, so please treat ${claims.length === 1 ? "it" : "them"} as unconfirmed.`
    : "";

export const alreadyHonest = (answer: string): boolean =>
  /not verified|could not verify|couldn'?t verify|unconfirmed|not confirmed/i.test(answer);
