/**
 * Which way social sign-in (Google / Apple / GitHub) opens: a popup window
 * or a full-page redirect.
 *
 * Prince's iPad photo (23 Dec 2026): in the home-screen (standalone PWA) app,
 * Firebase `signInWithPopup` opens Google's sign-in page in a cramped sheet —
 * cropped, shifted left, and the keyboard never appears, so he cannot type.
 * A full-page redirect gives Google/Apple/GitHub the whole screen and a
 * normal keyboard, then returns here signed in. Desktop browsers keep the
 * popup, which works well there.
 *
 * Pure logic only (no Firebase, no DOM) so it is unit-tested directly.
 */

export type SocialSignInEnv = {
  userAgent: string;
  /** navigator.platform, e.g. "MacIntel" on iPadOS desktop mode. */
  platform: string;
  /** navigator.maxTouchPoints — an iPad pretending to be a Mac still has fingers. */
  maxTouchPoints: number;
  /** Home-screen installed app: display-mode standalone or iOS navigator.standalone. */
  standalone: boolean;
};

export type SocialSignInMode = "popup" | "redirect";

/** iPad, including iPadOS 13+ which sends a desktop Mac user agent. */
export function isIPad(env: SocialSignInEnv): boolean {
  if (/iPad/i.test(env.userAgent)) return true;
  // iPadOS desktop UA: "Macintosh" + touch points. A real Mac reports 0
  // (trackpad/mouse are not touch points), so this never misfires on desktop.
  return /Macintosh|MacIntel/i.test(`${env.userAgent} ${env.platform}`) && env.maxTouchPoints > 1;
}

export function isIOS(env: SocialSignInEnv): boolean {
  return /iPhone|iPod/i.test(env.userAgent) || isIPad(env);
}

/**
 * Redirect (full page) wherever popups are unreliable or cramped:
 * - every iPhone/iPad, in Safari and in the home-screen app alike — iOS
 *   popup sheets crop provider pages and can swallow the keyboard;
 * - any home-screen installed app (standalone), where a "popup" is really
 *   an in-app sheet with the same problems.
 * Desktop and Android browser tabs keep the popup.
 */
export function socialSignInMode(env: SocialSignInEnv): SocialSignInMode {
  if (isIOS(env) || env.standalone) return "redirect";
  return "popup";
}

/**
 * Other off-site pages opened from the app (tool connect sign-in, billing
 * portal, hosted checkout fallback): same rule — in the home-screen app a
 * new-tab sheet is cramped and keyboard-hostile, so go full page; in a
 * normal browser tab a new tab keeps the app where it was.
 */
export function openExternalMode(env: SocialSignInEnv): "full-page" | "new-tab" {
  return env.standalone || isIOS(env) ? "full-page" : "new-tab";
}

/** Popup failures that should quietly retry as a full-page redirect. */
export function shouldRetryAsRedirect(code: string): boolean {
  return (
    code === "auth/popup-blocked" ||
    code === "auth/operation-not-supported-in-this-environment" ||
    code === "auth/web-storage-unsupported"
  );
}

/* ---- remembering "we left for Google and are coming back" ---- */

export const REDIRECT_PENDING_KEY = "av:social-redirect-pending";
export const REDIRECT_ERROR_KEY = "av:social-redirect-error";
/** A redirect round trip older than this is stale (user wandered off). */
export const REDIRECT_PENDING_MAX_MS = 10 * 60_000;

export type RedirectPending = { provider: string; at: number };

export function encodeRedirectPending(provider: string, at: number): string {
  return JSON.stringify({ provider, at });
}

export function decodeRedirectPending(raw: string | null | undefined, now: number): RedirectPending | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<RedirectPending>;
    if (typeof p.provider !== "string" || typeof p.at !== "number") return null;
    if (now - p.at < 0 || now - p.at > REDIRECT_PENDING_MAX_MS) return null;
    return { provider: p.provider, at: p.at };
  } catch {
    return null;
  }
}

export type RedirectReturn =
  | { kind: "none" } // normal page load, nothing to do
  | { kind: "signed-in"; provider: string } // back from the provider, signed in
  | { kind: "error"; provider: string; message: string } // back, but it failed: say so plainly, once
  | { kind: "cancelled"; provider: string }; // back with no result and no error: user backed out

/**
 * Decide what a page load means after a possible redirect sign-in.
 * `hasUser` = Firebase getRedirectResult returned a credential;
 * `errorCode` = it threw. The pending marker is consumed either way, so
 * this can never loop: the next load is "none".
 */
export function redirectReturnState(
  pending: RedirectPending | null,
  hasUser: boolean,
  errorCode: string,
): RedirectReturn {
  if (hasUser) return { kind: "signed-in", provider: pending?.provider ?? "" };
  if (errorCode) {
    return {
      kind: "error",
      provider: pending?.provider ?? "",
      message: friendlySocialSignInError(errorCode, pending?.provider ?? ""),
    };
  }
  if (pending) return { kind: "cancelled", provider: pending.provider };
  return { kind: "none" };
}

/** Plain-English sign-in errors. Never a raw Firebase code on screen. */
export function friendlySocialSignInError(code: string, providerLabel = ""): string {
  const who = providerLabel ? `${providerLabel} sign-in` : "Sign-in";
  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
    case "auth/redirect-cancelled-by-user":
      return `${who} was closed before finishing. Tap the button to try again.`;
    case "auth/popup-blocked":
      return `${who} was blocked by the browser. Tap the button to try again.`;
    case "auth/account-exists-with-different-credential":
      return "That email already has an account with another sign-in method. Sign in with that method first.";
    case "auth/operation-not-allowed":
      return `${who} is not enabled yet. Enable it in Firebase Authentication.`;
    case "auth/unauthorized-domain":
      return "This web address is not allowed for sign-in yet. Add it to Authorized domains in Firebase.";
    case "auth/network-request-failed":
      return "No internet connection. Check it and try again.";
    case "auth/too-many-requests":
      return "Too many tries. Wait a few minutes and try again.";
    case "auth/missing-initial-state":
    case "auth/web-storage-unsupported":
      return `${who} could not finish in this browser. Try again, or sign in with email below.`;
    case "auth/user-disabled":
      return "This account has been disabled.";
    default:
      return `${who} did not finish. Try again.`;
  }
}
