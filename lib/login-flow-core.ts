// Login flow decisions in CODE, not left to the model (23 Dec 2026, Prince's X video).
//
// What went wrong on video: the owner filled the login card, then the model had to
// remember to fill + submit + read the next screen. It wandered onto X onboarding
// steps 6-8 and then asked for a fresh EMPTY login card — a loop. This module is
// the deterministic decision the runner (lib/pc-runner-script.ts mirrors it) and
// the tests share: after a card is filled, the system itself fills the screen,
// submits, reads what came next, and either continues the task (logged in),
// asks ONLY for the next step's missing box, retries with the site's exact
// reason, or stops with a plain reason. It never re-shows an empty card for a
// step that was already filled, and never asks again once logged in.
import type { LoginFieldKind } from "./login-card-core.ts";

export type LoginScreenState = {
  /** current page URL after submit */
  url: string;
  /** login boxes visible on the screen now */
  pageFields: LoginFieldKind[];
  /** the site's own refusal text, "" when none */
  formError: string;
  /** fields the owner already filled (this login, all steps) */
  filledFields: LoginFieldKind[];
  /** fields we hold a saved value for (vault / just typed) */
  availableFields: LoginFieldKind[];
  /** how many times this same screen has refused */
  refusals: number;
};

export type LoginNext =
  | { kind: "done"; reason: string }
  | { kind: "fill"; fields: LoginFieldKind[] }
  | { kind: "ask"; fields: LoginFieldKind[]; error: string }
  | { kind: "stop"; reason: string };

const IDENTITY: LoginFieldKind[] = ["email", "username", "phone"];

/** Pages that only exist AFTER a successful login (X onboarding/home, feeds, dashboards). */
export function isLoggedInUrl(url: string): boolean {
  const u = String(url ?? "").toLowerCase();
  if (!u) return false;
  if (/\/i\/(flow\/)?onboarding|\/i\/jf\/onboarding|\/onboarding(\/|\?|$)/.test(u)) return true;
  if (/\/(home|feed|dashboard|inbox|notifications|messages)(\/|\?|#|$)/.test(u)) return true;
  return false;
}

/** Plain-English version of a site refusal, for the card. Never invents a reason. */
export function plainLoginError(siteError: string): string {
  const e = String(siteError ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!e) return "";
  if (/incorrect|wrong password|doesn'?t match|does not match/i.test(e))
    return "The site said the password does not match. Check it and try again.";
  if (/couldn'?t find|could not find|no account|not found|not recognized|not recognised/i.test(e))
    return "The site could not find that account. Check the username or email and try again.";
  if (/too many|rate limit|try again later|temporarily/i.test(e))
    return "The site is asking to wait before trying again. Wait a few minutes, then retry.";
  if (/code|otp|verification/i.test(e) && /invalid|incorrect|expired|wrong/i.test(e))
    return "That code did not work. Type the newest code the site sent.";
  return `The site said: ${e}`;
}

/**
 * The one decision after a login submit (or before asking):
 * - logged-in page, or no login boxes left after a password/code was filled: DONE.
 *   The agent continues the original task; no card ever comes back for this login.
 * - boxes on screen that we already hold values for: FILL them in code, submit again.
 * - boxes we do not hold: ASK only those, with the site's exact reason on a refusal.
 * - the same screen refusing 3 times: STOP with a plain reason (no empty-card loop).
 */
export function nextLoginAction(s: LoginScreenState): LoginNext {
  const page = [...new Set(s.pageFields)];
  const filled = new Set(s.filledFields);
  const available = new Set(s.availableFields);
  const error = plainLoginError(s.formError);

  if (isLoggedInUrl(s.url) && !page.includes("password") && !page.includes("otp"))
    return { kind: "done", reason: "Logged in. The site moved past the login screen." };
  if (!page.length) {
    if (filled.has("password") || filled.has("otp"))
      return { kind: "done", reason: "Logged in. No login boxes are on the screen any more." };
    return { kind: "stop", reason: "The login screen went away before any password was entered, so I could not finish logging in." };
  }
  if (s.refusals >= 3)
    return { kind: "stop", reason: error || "The site refused this login three times, so I stopped instead of asking again and again." };

  const missing = page.filter((f) => !available.has(f));
  if (!missing.length) return { kind: "fill", fields: page };
  // A refusal on a screen we already filled means the typed value was wrong:
  // ask again for exactly those boxes, showing the site's reason — never an
  // empty unexplained card, and the refusals cap above ends the loop.
  return { kind: "ask", fields: missing, error };
}

/** The card always lives in the chat first; the browser panel only points to it. */
export function loginCardPlacement(): { inChat: true; inPanel: "notice" } {
  return { inChat: true, inPanel: "notice" };
}

// ---- browser view fill (no tiny letterbox, no grey bars, no shake) ----

/**
 * Cover geometry for the live browser: the scaled remote screen must fill the
 * box in BOTH dimensions on phone, tablet and PC. Dimensions are rounded to
 * whole pixels and the scale is quantised, so a 1-2px viewport wobble (iOS
 * rubber-band, URL bar, keyboard animation) cannot resize the frame back and
 * forth — that resize loop was the visible shaking.
 */
export function browserFillGeometry(
  boxW: number, boxH: number, screenW: number, screenH: number,
): { width: number; height: number; scale: number } {
  if (boxW <= 0 || boxH <= 0 || screenW <= 0 || screenH <= 0) return { width: 0, height: 0, scale: 1 };
  const raw = Math.max(boxW / screenW, boxH / screenH);
  const scale = Math.ceil(raw * 200) / 200; // quantise up: still covers, stable under wobble
  return { width: Math.ceil(screenW * scale), height: Math.ceil(screenH * scale), scale };
}

/** True when a measured box change is real (rotation, panel resize), not jitter. */
export function isRealBoxChange(
  prev: { w: number; h: number }, next: { w: number; h: number },
): boolean {
  if (prev.w <= 0 || prev.h <= 0) return next.w > 0 && next.h > 0;
  return Math.abs(next.w - prev.w) > 6 || Math.abs(next.h - prev.h) > 6;
}

/**
 * Keyboard viewport guard: publish a new shell height only for a real change.
 * Small deltas (rubber-band, URL-bar creep, keyboard animation frames) are
 * ignored; a keyboard opening/closing (big delta, state flip) always applies.
 * This kills the resize -> relayout -> resize loop that shook the screen and
 * could blur the focused password box on iOS.
 */
export function shouldPublishViewportHeight(
  prevH: number, nextH: number, keyboardWasOpen: boolean, keyboardIsOpen: boolean,
): boolean {
  if (prevH <= 0) return nextH > 0;
  if (keyboardWasOpen !== keyboardIsOpen) return true;
  return Math.abs(nextH - prevH) > 24;
}
