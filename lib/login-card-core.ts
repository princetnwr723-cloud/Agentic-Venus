// Secure login card core. PURE (tested with node --test).
//
// The Muse-style login card: when the agent needs a login, the OWNER sees one card in the chat
// with exactly the boxes that site asks for (email / username / phone / password / one-time code,
// each its own box). The values go straight from the card to the encrypted vault / the browser
// fill; the model, the chat and the step log only ever see the field NAMES and "••••".
//
// This module decides: which fields a card shows, whether what the owner typed fits each field
// (a username box never accepts an email — the X login bug), and the model-safe wording.

import { looksLikeEmail, looksLikePhone, redactSecretsInText } from "./form-field-core.ts";

export type LoginFieldKind = "email" | "username" | "phone" | "password" | "otp";
export const LOGIN_FIELDS: readonly LoginFieldKind[] = ["email", "username", "phone", "password", "otp"];

/** password and otp are secrets: hidden box, never shown, never saved for next time (otp) / vault only (password). */
export const isSecretField = (f: LoginFieldKind) => f === "password" || f === "otp";
/** Fields that may be kept in the vault when "Save for next time" is ticked. A one-time code never is. */
export const isSavableField = (f: LoginFieldKind) => f !== "otp";

// autoComplete is OFF for identity + password on purpose (23 Dec 2026, Prince's
// iPhone video): this card collects ANOTHER site's login on our domain, so iOS
// Password AutoFill has nothing valid to offer — tapping the password box opened
// a blank iCloud Keychain sheet and the keyboard vanished (only the Done bar
// stayed, typing blind). "off" keeps the real keyboard. A one-time code keeps
// "one-time-code" so the SMS code can still be offered above the keyboard.
export const FIELD_META: Record<LoginFieldKind, { label: string; placeholder: string; inputType: string; autoComplete: string; inputMode?: string }> = {
  email: { label: "Email", placeholder: "you@example.com", inputType: "email", autoComplete: "off", inputMode: "email" },
  username: { label: "Username", placeholder: "Your username (without @)", inputType: "text", autoComplete: "off" },
  phone: { label: "Phone number", placeholder: "+91 98765 43210", inputType: "tel", autoComplete: "off", inputMode: "tel" },
  password: { label: "Password", placeholder: "Your password", inputType: "password", autoComplete: "off" },
  otp: { label: "One-time code", placeholder: "123456", inputType: "text", autoComplete: "one-time-code" },
};

/** Card lifetime: the agent waits this long, then the card expires cleanly (matches the runner ask deadline). */
export const LOGIN_CARD_TTL_MS = 30 * 60_000;
/** A one-time code is short-lived: its card says so and expires sooner. */
export const OTP_CARD_TTL_MS = 5 * 60_000;
// Any card carrying a code expires with the code, not 25 minutes after it went stale.
export const loginCardTtl = (fields: LoginFieldKind[]) => (fields.includes("otp") ? OTP_CARD_TTL_MS : LOGIN_CARD_TTL_MS);

const ALIASES: Record<string, LoginFieldKind> = {
  email: "email", "e-mail": "email", mail: "email",
  username: "username", user: "username", handle: "username", userid: "username", "user-id": "username", loginid: "username",
  phone: "phone", mobile: "phone", tel: "phone", telephone: "phone", whatsapp: "phone",
  password: "password", passcode: "password", pin: "password",
  otp: "otp", code: "otp", "one-time-code": "otp", "verification-code": "otp", "2fa": "otp", totp: "otp",
};

/**
 * Which boxes the card shows. The agent names the fields the PAGE asks for; anything unknown is
 * dropped, duplicates removed, order kept identity-first then password then code. No fields named
 * (old callers) = the classic email + password card.
 */
export function normalizeLoginFields(input: unknown): LoginFieldKind[] {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,]+/) : [];
  const out: LoginFieldKind[] = [];
  for (const r of raw) {
    const f = ALIASES[String(r ?? "").toLowerCase().trim()];
    if (f && !out.includes(f)) out.push(f);
  }
  if (!out.length) return ["email", "password"];
  const order: LoginFieldKind[] = ["email", "username", "phone", "password", "otp"];
  return order.filter((f) => out.includes(f));
}

/** Clean one typed value for its field (strip a leading @ from a username, spaces/dashes from a code). */
export function cleanLoginValue(field: LoginFieldKind, value: unknown): string {
  // A non-string from the wire (number/object) is not a typed value: never String() it
  // into "[object Object]" and save that as the password.
  if (typeof value !== "string") return "";
  const v = value;
  if (field === "username") return v.trim().replace(/^@+/, "");
  if (field === "otp") return v.replace(/[\s-]/g, "").trim();
  if (field === "password") return v; // never trim a password: spaces can be part of it
  return v.trim();
}

/** Why this value does not fit this box, in plain English for the card; "" when it fits. */
export function loginValueError(field: LoginFieldKind, value: unknown): string {
  const v = cleanLoginValue(field, value);
  if (!v) return `Enter your ${FIELD_META[field].label.toLowerCase()}.`;
  switch (field) {
    case "email": return v.length <= 254 && looksLikeEmail(v) ? "" : "That does not look like an email address.";
    case "username":
      if (v.includes("@")) return "This site asks for a username, not an email. Type the username without @.";
      return /^[A-Za-z0-9_.-]{1,64}$/.test(v) ? "" : "Usernames use letters, numbers, dots, dashes and underscores.";
    case "phone": return looksLikePhone(v) ? "" : "Enter the phone number with country code, like +91 98765 43210.";
    case "otp": return /^[A-Za-z0-9]{4,8}$/.test(v) ? "" : "The code is 4-8 letters or digits.";
    case "password": return v.length > 512 ? "That password is too long." : "";
  }
}

export type LoginValues = Partial<Record<LoginFieldKind, string>>;

/** Validate the whole card before anything is sent. Returns per-field errors (empty = ready). */
export function validateLoginCard(fields: LoginFieldKind[], values: LoginValues): Partial<Record<LoginFieldKind, string>> {
  const errors: Partial<Record<LoginFieldKind, string>> = {};
  for (const f of fields) {
    const e = loginValueError(f, values[f] ?? "");
    if (e) errors[f] = e;
  }
  return errors;
}

/** The cleaned values that may leave the card (only the asked fields, each cleaned for its box). */
export function cleanedLoginValues(fields: LoginFieldKind[], values: LoginValues): LoginValues {
  const out: LoginValues = {};
  for (const f of fields) out[f] = cleanLoginValue(f, values[f] ?? "");
  return out;
}

/**
 * What the MODEL / chat / step log may see after the owner fills the card: field names only,
 * every value hidden. This string must never contain a typed value.
 */
export function modelSafeLoginNote(site: string, fields: LoginFieldKind[]): string {
  const names = fields.map((f) => FIELD_META[f].label.toLowerCase()).join(", ");
  const safeSite = redactSecretsInText(String(site ?? "").replace(/\s+/g, " ").trim().slice(0, 60)) || "the site";
  return `Login details for ${safeSite} were entered privately (${names}: ••••). ` +
    `The system fills and submits the login itself, step by step, and verifies the result — do NOT fill login inputs yourself and do NOT ask for this login again. ` +
    `Read the next screen: if you are logged in, continue the original task at once; only if a NEW box appears (for example a code) that the system has not already asked for, ask with a card for ONLY that field. Never ask for them in chat.`;
}

/** Vault slot suffix per field under cred.<site>.* (email/password keep their historic e/p slots). */
export const VAULT_SUFFIX: Record<LoginFieldKind, string> = { email: "e", username: "u", phone: "ph", password: "p", otp: "otp" };

/** Normalised site key for the vault (same rule the creds route matches on). */
export const loginSiteKey = (site: string) => String(site ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);

const SITE_TLD = /(com|org|net|info|biz|dev|app|io|co|in|me|tv|cc)$/;
const SITE_TLD_LONG = /(com|org|net|info|biz)$/;
/**
 * The same site, however it was named: "X", "x.com" and "www.x.com" are one saved login;
 * "gmail" and "gmail.com" are one. A look-alike is NOT: "gmailphish.com" and
 * "notgmail.com" never match the saved "gmail" login (the old substring match handed the
 * saved password to any site whose name merely contained the saved name).
 * A bare name keeps its ending ("linkedin" is not "linked" + ".in"); only a dotted host,
 * or a stored key like "linkedincom", has its ending stripped.
 */
export function canonicalLoginSite(site: string): string {
  const raw = String(site ?? "").toLowerCase().trim().replace(/^https?:\/\//, "");
  const host = raw.split(/[/?#]/)[0];
  let k = loginSiteKey(host);
  if (host.startsWith("www.")) k = k.replace(/^www/, "");
  const tld = host.includes(".") ? SITE_TLD : SITE_TLD_LONG;
  const m = tld.exec(k);
  if (m && k.length - m[1].length >= 1) k = k.slice(0, -m[1].length);
  return k;
}
export const loginSiteMatches = (savedKey: string, askedSite: string): boolean => {
  const a = canonicalLoginSite(savedKey), b = canonicalLoginSite(askedSite);
  return Boolean(a) && a === b;
};

/**
 * A failed login comes back as a fresh card: keep the fields the site still wants, and if the
 * site's own error names a different identity (it asked for a username, we sent an email), swap
 * the identity box so the owner is asked for the right thing this time.
 */
export function retryLoginFields(fields: LoginFieldKind[], siteError: string): LoginFieldKind[] {
  const err = String(siteError ?? "").toLowerCase();
  let out = [...fields];
  const identity: LoginFieldKind[] = ["email", "username", "phone"];
  const swap = (want: LoginFieldKind) => {
    if (out.includes(want)) return;
    const at = out.findIndex((f) => identity.includes(f));
    if (at >= 0) out[at] = want; else out.unshift(want);
  };
  // Only swap when the error actually asks for / rejects that identity. A generic
  // "wrong password for username" must not turn an email card into a username card.
  if (/\buser ?name\b/.test(err) && !out.includes("username") && /enter|invalid|incorrect|not found|required|use your/.test(err) && !/password/.test(err)) swap("username");
  else if (/\b(e-?mail)\b/.test(err) && !out.includes("email") && /not|invalid|incorrect|enter/.test(err)) swap("email");
  else if (/\b(phone|mobile)\b/.test(err) && !out.includes("phone") && /not|invalid|incorrect|enter/.test(err)) swap("phone");
  if (/\b(code|otp|verification)\b/.test(err) && !out.includes("otp")) out.push("otp");
  return normalizeLoginFields(out);
}

// ---- login STEP order (20 Dec 2026, X login): the card must ask what THIS screen asks ----
//
// X (and Google, Microsoft, banks...) log in in steps: first a username/email screen, THEN a
// password screen, then maybe a code. The model guessed fields ["password"] on the username
// screen, the owner typed the password into the card, and it went nowhere because the site
// wanted the username first. So the card's boxes are derived in CODE from the inputs actually
// visible on the page, never from the model's guess alone: password is asked only when a
// password input is on this screen, a code only on the code screen.

export type PageLoginField = { kind: string; label?: string };

/** A combined "Phone, email, or username" box: ask for the identity it names first (X -> username, Google -> email). */
function identifierAsk(label: string): LoginFieldKind {
  const hay = label.toLowerCase();
  if (/\buser ?name\b|\bhandle\b/.test(hay)) return "username";
  if (/\be-?mail\b/.test(hay)) return "email";
  if (/\b(phone|mobile)\b/.test(hay)) return "phone";
  return "email";
}

/** The login fields visible on the current screen, in card order. */
export function pageLoginFields(page: PageLoginField[] | undefined | null): LoginFieldKind[] {
  const present = new Set<LoginFieldKind>();
  for (const p of page ?? []) {
    const kind = String(p?.kind ?? "").toLowerCase().trim();
    if (kind === "identifier") present.add(identifierAsk(String(p?.label ?? "")));
    else {
      const f = ALIASES[kind];
      if (f) present.add(f);
    }
  }
  const order: LoginFieldKind[] = ["email", "username", "phone", "password", "otp"];
  return order.filter((f) => present.has(f));
}

/**
 * Which boxes the card shows for THIS step. The page wins over the model's request: fields the
 * screen does not show yet (password on the username screen) are NOT asked now — they get their
 * own card on their own screen. With no login input visible, identity comes first and a
 * password/code is never asked blind (a lone code request stays a code card).
 */
export function loginStepFields(page: PageLoginField[] | undefined | null, requested: unknown): LoginFieldKind[] {
  const onPage = pageLoginFields(page);
  if (onPage.length) return onPage;
  const req = normalizeLoginFields(requested);
  if (req.length === 1 && req[0] === "otp") return ["otp"];
  const identity = req.find((f) => f === "email" || f === "username" || f === "phone");
  return [identity ?? "email"];
}

/** One plain line for the model snapshot: what this screen asks, and the exact card to show. */
export function loginScreenNote(page: PageLoginField[] | undefined | null): string {
  const fields = pageLoginFields(page);
  if (!fields.length) return "";
  const names = fields.map((f) => FIELD_META[f].label.toLowerCase()).join(" + ");
  return `LOGIN SCREEN: this screen asks for ${names} only. If you need the owner, ask with fields ${JSON.stringify(fields)} — ` +
    `never ask for a password or code before its own screen appears. Fill, submit, then read the next screen.`;
}

// ---- step saves must not wipe earlier steps ----
//
// A two-step login saves twice (username card, then password card). Replacing the whole saved
// login on the second save deleted the first step — and a password taken early was deleted by
// the username card that followed it. A PARTIAL save (one step) merges; only a COMPLETE save
// (identity + password together) replaces, so a stale field from an old login still dies.
// "Once" (Save for next time unticked) is tracked per field, so a one-time step never turns a
// permanent field one-time, and reading one step never deletes a later step still held.

export type SavedLoginShape = { fields: LoginFieldKind[]; onceFields: LoginFieldKind[] };
export function mergeSavedLogin(
  existing: { fields?: LoginFieldKind[]; once?: boolean; onceFields?: LoginFieldKind[] } | null | undefined,
  given: LoginFieldKind[],
  once: boolean,
): { keep: LoginFieldKind[]; once: boolean; onceFields: LoginFieldKind[] } {
  const identity: LoginFieldKind[] = ["email", "username", "phone"];
  const complete = given.includes("password") && given.some((f) => identity.includes(f));
  const oldFields = (existing?.fields ?? []).filter((f) => LOGIN_FIELDS.includes(f) && f !== "otp");
  const keep = complete ? [] : oldFields.filter((f) => !given.includes(f));
  let onceFields = new Set<LoginFieldKind>(
    existing?.onceFields?.length ? existing.onceFields : existing?.once ? oldFields : [],
  );
  for (const f of given) { if (once) onceFields.add(f); else onceFields.delete(f); }
  const all = [...keep, ...given];
  onceFields = new Set([...onceFields].filter((f) => all.includes(f)));
  return { keep, once: all.length > 0 && all.every((f) => onceFields.has(f)), onceFields: [...onceFields] };
}
