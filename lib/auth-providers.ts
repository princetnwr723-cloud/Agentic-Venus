import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  type Auth,
  type AuthError,
  type AuthProvider,
  type User,
} from "firebase/auth";
import {
  REDIRECT_ERROR_KEY, REDIRECT_PENDING_KEY, decodeRedirectPending,
  encodeRedirectPending, openExternalMode, redirectReturnState,
  shouldRetryAsRedirect, socialSignInMode,
  type RedirectReturn, type SocialSignInEnv, type SocialSignInMode,
} from "@/lib/social-signin-core";

/** The social sign-in providers shown on the login screen. */
export type SocialProviderId = "google" | "apple" | "github";

export const SOCIAL_PROVIDER_LABELS: Record<SocialProviderId, string> = {
  google: "Google",
  apple: "Apple",
  github: "GitHub",
};

export function isSocialProviderId(value: string | null | undefined): value is SocialProviderId {
  return value === "google" || value === "apple" || value === "github";
}

/**
 * Build the Firebase provider for a social sign-in button.
 *
 * Apple and GitHub must also be enabled in Firebase Console →
 * Authentication → Sign-in method. See docs/APPLE_GITHUB_SIGNIN.md.
 * No provider secrets belong in this repo: Firebase holds them.
 */
export function createSocialAuthProvider(provider: SocialProviderId): AuthProvider {
  switch (provider) {
    case "apple": {
      const apple = new OAuthProvider("apple.com");
      apple.addScope("email");
      apple.addScope("name");
      return apple;
    }
    case "github": {
      const github = new GithubAuthProvider();
      github.addScope("user:email");
      return github;
    }
    case "google":
    default:
      return new GoogleAuthProvider();
  }
}

/* ---- popup vs full-page redirect (iPad keyboard fix, 23 Dec 2026) ----
   In the iPad home-screen app, signInWithPopup opens Google's page in a
   cramped sheet and the keyboard never appears. There (and on any iPhone/
   iPad, and any installed app) sign-in goes full page with
   signInWithRedirect: the provider page gets the whole screen and a normal
   keyboard, then returns here. Desktop keeps the popup. See
   lib/social-signin-core.ts for the tested decision logic. */

export function currentSignInEnv(): SocialSignInEnv {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  let standalone = nav.standalone === true;
  try {
    standalone = standalone || window.matchMedia("(display-mode: standalone)").matches;
  } catch { /* older browser: navigator.standalone already checked */ }
  return {
    userAgent: nav.userAgent || "",
    platform: nav.platform || "",
    maxTouchPoints: nav.maxTouchPoints || 0,
    standalone,
  };
}

export function currentSocialSignInMode(): SocialSignInMode {
  return socialSignInMode(currentSignInEnv());
}

/** True when an off-site page should replace this page instead of opening a sheet/new tab. */
export function openExternalFullPage(): boolean {
  return openExternalMode(currentSignInEnv()) === "full-page";
}

/**
 * Open an off-site page (tool connect sign-in, billing portal, hosted
 * checkout). Full page in the installed app / on iPad+iPhone so the page
 * gets a real keyboard; a new tab in a normal browser. Returns false only
 * when a new tab was blocked, so callers can show their fallback link.
 */
export function openExternalPage(url: string): boolean {
  if (openExternalFullPage()) {
    window.location.assign(url);
    return true;
  }
  return window.open(url, "_blank", "noopener,noreferrer") !== null;
}

function markRedirectPending(provider: SocialProviderId) {
  const raw = encodeRedirectPending(SOCIAL_PROVIDER_LABELS[provider], Date.now());
  // localStorage: the return may land in a fresh tab/context in the
  // home-screen app, where sessionStorage from before the redirect is gone.
  try { localStorage.setItem(REDIRECT_PENDING_KEY, raw); } catch { /* private mode */ }
  try { sessionStorage.setItem(REDIRECT_PENDING_KEY, raw); } catch { /* private mode */ }
}

function readRedirectPending() {
  let raw: string | null = null;
  try { raw = localStorage.getItem(REDIRECT_PENDING_KEY); } catch { /* private mode */ }
  if (!raw) { try { raw = sessionStorage.getItem(REDIRECT_PENDING_KEY); } catch { /* private mode */ } }
  return decodeRedirectPending(raw, Date.now());
}

function clearRedirectPending() {
  try { localStorage.removeItem(REDIRECT_PENDING_KEY); } catch { /* private mode */ }
  try { sessionStorage.removeItem(REDIRECT_PENDING_KEY); } catch { /* private mode */ }
}

/** Is a redirect sign-in expected back right now? (Login shows the loader, never the form.) */
export function socialRedirectPending(): boolean {
  return readRedirectPending() !== null;
}

/**
 * Start social sign-in the right way for this device.
 * Resolves with the user for a popup, or "redirecting" when the page is
 * leaving for the provider (the return is handled by
 * consumeSocialRedirectResult on the next load). A blocked desktop popup
 * quietly retries as a redirect instead of dead-ending.
 */
export async function startSocialSignIn(
  auth: Auth,
  provider: SocialProviderId,
): Promise<User | "redirecting"> {
  if (currentSocialSignInMode() === "redirect") {
    markRedirectPending(provider);
    await signInWithRedirect(auth, createSocialAuthProvider(provider));
    return "redirecting"; // page is navigating away; callers stay busy
  }
  try {
    const cred = await signInWithPopup(auth, createSocialAuthProvider(provider));
    return cred.user;
  } catch (err) {
    const code = (err as AuthError)?.code ?? "";
    if (shouldRetryAsRedirect(code)) {
      markRedirectPending(provider);
      await signInWithRedirect(auth, createSocialAuthProvider(provider));
      return "redirecting";
    }
    throw err;
  }
}

let redirectResultPromise: Promise<RedirectReturn> | null = null;

/**
 * Finish a redirect sign-in on page load, exactly once. Safe on every load:
 * with nothing pending it is a no-op. On failure the plain-English message
 * is parked for the login screen to show once; the pending marker is always
 * cleared, so returning can never loop.
 */
export function consumeSocialRedirectResult(auth: Auth): Promise<RedirectReturn> {
  if (redirectResultPromise) return redirectResultPromise;
  redirectResultPromise = (async (): Promise<RedirectReturn> => {
    const pending = readRedirectPending();
    // Nothing expected and Firebase has nothing for us: skip the call on
    // ordinary loads. When a redirect is pending we must ask Firebase.
    if (!pending) return { kind: "none" };
    let hasUser = false;
    let errorCode = "";
    try {
      const cred = await getRedirectResult(auth);
      hasUser = Boolean(cred?.user);
    } catch (err) {
      errorCode = (err as AuthError)?.code ?? "auth/unknown";
    }
    const result = redirectReturnState(pending, hasUser, errorCode);
    clearRedirectPending();
    if (result.kind === "error") {
      try { sessionStorage.setItem(REDIRECT_ERROR_KEY, result.message); } catch { /* private mode */ }
    }
    return result;
  })();
  return redirectResultPromise;
}

/** The parked plain-English redirect error, shown once on the login screen. */
export function takeSocialRedirectError(): string {
  try {
    const msg = sessionStorage.getItem(REDIRECT_ERROR_KEY) || "";
    if (msg) sessionStorage.removeItem(REDIRECT_ERROR_KEY);
    return msg;
  } catch {
    return "";
  }
}
