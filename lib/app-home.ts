// Where "home" and "sign in" are, inside the phone app versus on the website.
// The app must never show the website landing page: its home is the chat
// (/m) and its sign-in page is /app-login. On the website nothing changes.
//
// Detection does not rely only on the Capacitor bridge: the app opens
// /app-login?app=1, and that flag is remembered, so even if the bridge is
// slow or missing the app still behaves like an app, never like the website.

const FLAG = "venus.nativeApp";

export function markNativeApp(): void {
  try { localStorage.setItem(FLAG, "1"); } catch { /* private mode */ }
}

export function isNativeShell(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) { markNativeApp(); return true; }
  try {
    if (new URLSearchParams(window.location.search).get("app") === "1") { markNativeApp(); return true; }
    return localStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

/** Running as the installed home-screen app (PWA), not a browser tab. */
export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(display-mode: standalone)").matches)
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Chat home: /m in the app, the dashboard in the installed PWA, landing on the website. */
export function appHomePath(): string {
  if (isNativeShell()) return "/m";
  return isStandalonePwa() ? "/dashboard" : "/";
}

/**
 * Sign-in: the app's own login in the native app, the plain login screen in the
 * installed PWA (never the landing page), the website home on the web.
 */
export function signInPath(): string {
  if (isNativeShell()) return "/app-login";
  return isStandalonePwa() ? "/login" : "/";
}

// Website-only pages. Inside the app these must bounce to the chat (signed
// in) or the app login (signed out) — the landing page never appears in the app.
export const WEBSITE_ONLY_PATHS = ["/", "/pricing", "/venus-dive", "/login", "/site"];

/** Where a website-only page should go inside the app, or null to stay. Pure, for tests. */
export function nativeBounce(path: string, signedIn: boolean): string | null {
  const clean = path.split(/[?#]/)[0] || "/";
  const websiteOnly = WEBSITE_ONLY_PATHS.some((p) => clean === p || (p !== "/" && clean.startsWith(p + "/")));
  if (websiteOnly) return signedIn ? "/m" : "/app-login";
  if (signedIn && clean.startsWith("/app-login")) return "/m";
  return null;
}

/**
 * Same idea for the installed PWA: website-only pages bounce to the chat
 * (signed in) or the plain login screen (signed out) — the landing page never
 * appears inside the installed app. /login itself stays when signed out.
 * Pure, for tests.
 */
export function pwaBounce(path: string, signedIn: boolean): string | null {
  const clean = path.split(/[?#]/)[0] || "/";
  if (clean === "/login" || clean.startsWith("/login/")) return signedIn ? "/dashboard" : null;
  const websiteOnly = WEBSITE_ONLY_PATHS.some((p) => clean === p || (p !== "/" && clean.startsWith(p + "/")));
  if (websiteOnly) return signedIn ? "/dashboard" : "/login";
  return null;
}
