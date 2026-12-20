// Form-field understanding + secret redaction. PURE (tested with node --test).
//
// Why this exists (20 Dec 2026, X login): the agent typed the user's EMAIL into a field that asked for a
// USERNAME ("Confirm your account"), the site refused, and it looped for 40 steps. That is a code gap,
// not only a model gap: the element list gave the model a label but nothing checked the value against
// the field before typing. This module classifies a field from type/label/placeholder/autocomplete/
// name/id, classifies a value, and BLOCKS a mismatch before anything is typed — for every site/tool.
//
// It also redacts secrets a human or a model wrote in plain text ("password is X", "password mil gaya
// hai (X)", "OTP 123456", api keys, bearer tokens) so they never show in chat, steps, logs or summaries.

export type FieldKind = "email" | "username" | "phone" | "password" | "otp" | "identifier" | "other";
export type FieldInfo = {
  type?: string; label?: string; placeholder?: string; autocomplete?: string;
  name?: string; id?: string; ariaLabel?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const looksLikeEmail = (v: string) => EMAIL_RE.test(String(v ?? "").trim());
export const looksLikePhone = (v: string) => {
  const s = String(v ?? "").trim();
  const digits = s.replace(/\D/g, "").length;
  // With a country code (as the card asks) a real number is 10-15 digits; "1234567" or
  // "+91 12345" is an incomplete paste the site will refuse, so it must not pass here.
  return /^\+?[\d\s()-]{7,20}$/.test(s) && digits >= 10 && digits <= 15;
};

/** What kind of value is this, on its own? */
export function valueKind(v: string): "email" | "phone" | "otp" | "username" | "other" {
  const s = String(v ?? "").trim();
  if (!s) return "other";
  if (looksLikeEmail(s)) return "email";
  if (/^\d{4,8}$/.test(s)) return "otp";
  if (looksLikePhone(s)) return "phone";
  if (/^@?[A-Za-z0-9_.-]{2,40}$/.test(s)) return "username";
  return "other";
}

/**
 * What does this field want? Reads every signal the page gives: input type, autocomplete,
 * label, placeholder, aria-label, name and id. A combined field ("Phone, email, or username")
 * is an "identifier" and accepts any of them; a plain "Username" field is strict.
 */
export function classifyField(f: FieldInfo): FieldKind {
  const type = String(f.type ?? "").toLowerCase();
  const ac = String(f.autocomplete ?? "").toLowerCase();
  // name/id signals arrive as user_name, loginId, mobile-number, emailAddress: split them
  // into words first, or the \b word checks below never see them ("mobile_number" was "other").
  const words = (v?: string) => String(v ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ");
  const hay = [f.label, f.placeholder, f.ariaLabel, words(f.name), words(f.id)].filter(Boolean).join(" ").toLowerCase();

  // A masked one-time-code box is often type=password; the code signal wins, or the saved
  // code fill is blocked as "plain text into a password field" and the login loops.
  if (ac.includes("one-time-code") || /\b(otp|one ?time (code|password)|verification code|security code|2fa|authenticator code)\b/.test(hay)) return "otp";
  if (type === "password" || ac.includes("current-password") || ac.includes("new-password")) return "password";
  if (type === "email" || ac.includes("email")) return "email";
  if (type === "tel" || ac.includes("tel")) return "phone";

  const wantsEmail = /\b(e ?mail)\b/.test(hay);
  const wantsUser = /\b(user ?name|user ?id|login id|handle|screen name)\b/.test(hay) || ac.includes("username");
  const wantsPhone = /\b(phone|mobile|cell|whatsapp|telephone)\b/.test(hay);
  const kinds = [wantsEmail, wantsUser, wantsPhone].filter(Boolean).length;
  if (kinds >= 2) return "identifier"; // "email or username" accepts either
  if (wantsUser) return "username";
  if (wantsEmail) return "email";
  if (wantsPhone) return "phone";
  if (/\bpassword\b|\bpasscode\b|\bpin\b/.test(hay)) return "password";
  return "other";
}

export type FillCheck = { ok: true } | { ok: false; reason: string; ask: string };

/**
 * May `value` be typed into this field? `intended` says what the caller believes the value is
 * ("email" | "password" | "username" | "phone" | "otp" | "text"). A mismatch is blocked BEFORE
 * typing, with a plain-English reason the agent can act on (ask the user / use the saved login).
 */
export function checkFill(field: FieldInfo, value: string, intended: string = "text"): FillCheck {
  const kind = classifyField(field);
  const v = String(value ?? "").trim();
  const vk = valueKind(v);
  const label = (field.label || field.placeholder || field.ariaLabel || kind).slice(0, 60);
  const block = (reason: string, ask: string): FillCheck => ({ ok: false, reason, ask });

  if (kind === "password") {
    if (intended !== "password")
      return block(`"${label}" is a password field — plain text must never be typed into it.`,
        "Use the saved-login fill (secret field password) or ask the user through the private login card.");
    return { ok: true };
  }
  if (intended === "password")
    return block(`"${label}" is not a password field — the password must not be typed here.`,
      "Find the real password field first; if there is none, ask the user.");
  if (kind === "username" && (vk === "email" || intended === "email" || v.replace(/^@/, "").includes("@")))
    return block(`"${label}" asks for a USERNAME, but the value is an email address. Sites reject this and it loops.`,
      "Ask the user for the username (without @), or use the saved login's username. Do not type the email here.");
  if (kind === "email" && vk !== "email")
    return block(`"${label}" asks for an EMAIL address, but the value is not an email.`,
      "Ask the user for the email address, or use the saved login's email.");
  if (kind === "phone" && vk !== "phone")
    return block(`"${label}" asks for a PHONE number, but the value is not a phone number.`,
      "Ask the user for the phone number with country code.");
  if (kind === "otp" && !/^[A-Za-z0-9]{4,8}$/.test(v.replace(/[\s-]/g, "")))
    return block(`"${label}" asks for a one-time CODE, but the value is not a code.`,
      "Ask the user for the code through the private card, or read it from the connected inbox.");
  // A one-time code is a secret: it may only ever go into the code box, never into a
  // search/username/identifier box the caller picked by mistake.
  if (intended === "otp" && kind !== "otp")
    return block(`"${label}" is not a one-time-code field — the code must not be typed here.`,
      "Find the real code field first; if there is none, ask the user.");
  return { ok: true };
}

// ---- login loop guard: the same screen failing again and again must stop and ask the user ----

export type LoginGuardState = { signature: string; fails: number };
export const LOGIN_FAIL_LIMIT = 3;

/** A stable signature for "the same login screen with the same error". */
export function loginSignature(url: string, errorText: string): string {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { host = String(url ?? "").slice(0, 60); }
  // "2 attempts left" -> "1 attempt left" and a quoted username changing must not reset the
  // guard, or the same refusal loops forever with a fresh signature every time.
  const err = String(errorText ?? "").toLowerCase()
    .replace(/"[^"]*"|'[^']*'/g, " ? ").replace(/\d+/g, "#")
    .replace(/\s+/g, " ").trim().slice(0, 120);
  return `${host}|${err}`;
}

/**
 * Feed every failed login attempt (validation error seen on the same screen) through here.
 * After LOGIN_FAIL_LIMIT fails on the same signature, `stop` is true: the agent must stop
 * retrying and show the user a card instead of looping (the X login looped 40 steps).
 */
export function nextLoginGuard(
  state: LoginGuardState | null | undefined,
  signature: string,
  failed: boolean,
): { state: LoginGuardState; stop: boolean } {
  if (!failed) return { state: { signature: "", fails: 0 }, stop: false };
  const fails = state && state.signature === signature ? state.fails + 1 : 1;
  return { state: { signature, fails }, stop: fails >= LOGIN_FAIL_LIMIT };
}

/** Pull the site's own validation message out of page text, so the agent reads WHY it was refused. */
export function validationErrorIn(pageText: string): string {
  const re = /(incorrect|invalid|not recognized|not recognised|couldn't find|could not find|no account|doesn't match|does not match|wrong password|try again|enter a valid|please enter|username.*(taken|not found)|account.*not found)/i;
  const lines = String(pageText ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const hit = lines.find((l) => l.length <= 160 && re.test(l));
  if (hit) return hit.slice(0, 160);
  // The refusal is often one sentence inside a long line (whole page flattened to one line);
  // skipping long lines meant the loop guard never saw the failure at all.
  for (const line of lines) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      const t = sentence.trim();
      if (t && t.length <= 200 && re.test(t)) return t.slice(0, 160);
    }
    const m = re.exec(line);
    if (m) return line.slice(Math.max(0, m.index - 60), m.index + 100).trim().slice(0, 160);
  }
  return "";
}

// ---- secret redaction for chat / steps / logs / summaries ----

export const HIDDEN = "••••";

const NOT_A_SECRET = /^(is|hai|the|your|my|a|an|mil|gaya|kya|karo|do|batao|field|username|email|login|card|manager|reset|change|wrong|incorrect|invalid|expired|bhar|diya|chahie|nahi|nahin|please|enter|type|fill|saved|use|using|with|from|for|and|aur|me|mein|par|se|ko|ka|ki|code|verification|one|time|aaya|aayi|chahiye|bata|dena|karna|hoga|tha|thi|hai\.|nahi\.)$/i;
const SECRET_WORD = "(?:password|passwd|pwd|passcode|pin|otp|api[ _-]?key|secret|token)";

/**
 * Values a person or model declared as a secret in plain text, e.g.
 * "password is X", "password: X", "mera password X hai", "password mil gaya hai (X)".
 * Used to scrub later replies that repeat the value. A quoted value or an explicit
 * "password is ..." clause may be a multi-word passphrase: the whole clause is taken,
 * not just its first word (the rest used to stay visible).
 */
export function extractDeclaredSecrets(text: string): string[] {
  const out = new Set<string>();
  const s = String(text ?? "");
  const add = (raw: string) => {
    const v = raw.replace(/[.:)]+$/, "").trim();
    if (v.length >= 3 && !NOT_A_SECRET.test(v)) out.add(v);
  };
  let m: RegExpExecArray | null;
  // quoted: password is "correct horse battery"
  const quoted = new RegExp(`\\b${SECRET_WORD}\\b\\s*(?:is|hai|:|=|-)?\\s*(["'])([^"'\\n]{3,120})\\1`, "gi");
  while ((m = quoted.exec(s))) add(m[2]);
  // explicit clause: password is correct horse battery staple, ... / password: X hai
  const clause = new RegExp(`\\b${SECRET_WORD}\\b\\s*(?:is|hai|:|=)\\s*([^\\n,;"']{3,120})`, "gi");
  while ((m = clause.exec(s))) {
    const v = m[1].trim().replace(/\s+(hai|please|login karo|use karo)\.?$/i, "");
    if (v && !NOT_A_SECRET.test(v.split(/\s+/)[0])) {
      add(v);
      // also the first word alone, when it looks like a secret by itself, so a later
      // reply repeating just that word is scrubbed too
      const first = v.split(/\s+/)[0];
      if (/[0-9$#@!%*_-]/.test(first) || first.length >= 10) add(first);
    }
  }
  const patterns = [
    new RegExp(`\\b${SECRET_WORD}\\b\\s*(?:is|hai|:|=|-)?\\s*\\(?\\s*["']?([^\\s"',;)]{3,})`, "gi"),
    /\b(?:password|passwd|pwd|passcode)\b[^()\n]{0,40}\(([^()\s]{3,})\)/gi,
  ];
  for (const re of patterns) {
    while ((m = re.exec(s))) add(m[1]);
  }
  return [...out];
}

/** Encoded echoes of a known secret (URL-encoded, JSON-escaped, base64) hide too. */
function secretForms(v: string): string[] {
  const set = new Set<string>([v]);
  try { set.add(encodeURIComponent(v)); } catch { /* lone surrogate */ }
  try { set.add(encodeURIComponent(v).replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase())); } catch { /* ignore */ }
  set.add(JSON.stringify(v).slice(1, -1));
  try {
    const bytes = new TextEncoder().encode(v);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    set.add(btoa(bin));
  } catch { /* no btoa here */ }
  return [...set].filter((x) => x.length >= 3);
}

/**
 * Hide secrets written in plain text. Keeps the sentence readable:
 * "password mil gaya hai (••••)" — the value never shows in chat, steps, logs or summaries.
 */
export function redactSecretsInText(text: string, known: string[] = []): string {
  let out = String(text ?? "");
  if (!out) return out;
  // known values first (longest first), wherever they appear, in any common encoding
  const knownForms = [...known].filter((v) => v && v.length >= 3)
    .flatMap(secretForms).sort((a, b) => b.length - a.length);
  for (const v of knownForms) {
    if (out.includes(v)) out = out.split(v).join(HIDDEN);
  }
  // declared in this very text (longest first: a passphrase before its first word)
  for (const v of extractDeclaredSecrets(out).sort((a, b) => b.length - a.length)) {
    for (const f of secretForms(v)) if (out.includes(f)) out = out.split(f).join(HIDDEN);
  }
  out = out
    // a whole private-key block, and credentials embedded in a URL
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN)
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+(@)/gi, `$1${HIDDEN}$2`)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${HIDDEN}`)
    .replace(/\b(sk[-_][A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|glpat-[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,}|e2b_[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{16,}|xai-[A-Za-z0-9]{16,}|pplx-[A-Za-z0-9]{16,}|hf_[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{16})\b/g, HIDDEN)
    // JWTs (three base64url parts, header starts eyJ)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, HIDDEN)
    // one-time codes, including spaced groups: "otp code: 12 34 56"
    .replace(/\b(otp|one[- ]?time code|verification code|security code)\b(\s*(?:code\s*)?(?:is|hai|:|=)?\s*)(\d[\d\s-]{2,}\d)\b/gi,
      (all, word: string, sep: string, digits: string) => {
        const n = digits.replace(/\D/g, "").length;
        return n >= 4 && n <= 8 ? `${word}${sep}${HIDDEN}` : all;
      });
  return out;
}

const SECRET_ARG_KEY = /(pass(word|wd|code)?|pwd|pin|otp|api[_-]?key|secret|token|authorization|cookie|private[_-]?key|credential)/i;
/**
 * Tool arguments with every secret-looking value hidden, for approval cards, summaries,
 * events and logs. A value under a secret-named key (password, api_key, token, ...) is
 * hidden whole — redactSecretsInText alone misses JSON like {"api_key":"..."} — and every
 * other string still goes through the plain-text redactor. The real args are untouched:
 * this copy is only ever shown/stored, never executed.
 */
export function redactSecretArgs(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactSecretsInText(value);
  if (!value || typeof value !== "object" || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => redactSecretArgs(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_ARG_KEY.test(k) && !/(name|id|label)$/i.test(k) && v != null && v !== ""
      ? HIDDEN
      : redactSecretArgs(v, depth + 1);
  }
  return out;
}
export const redactArgsJson = (args: unknown): string => {
  try { return JSON.stringify(redactSecretArgs(args)) ?? ""; } catch { return ""; }
};
