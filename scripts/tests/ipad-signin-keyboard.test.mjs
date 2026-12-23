import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

import {
  isIPad, isIOS, socialSignInMode, openExternalMode, shouldRetryAsRedirect,
  encodeRedirectPending, decodeRedirectPending, redirectReturnState,
  friendlySocialSignInError, REDIRECT_PENDING_MAX_MS,
} from "../../lib/social-signin-core.ts";
import { tapFocusAction, isTextFieldTag } from "../../lib/keyboard-core.ts";

// Prince, 23 Dec 2026: iPad home-screen app, Google sign-in page, keyboard
// never appears. Then: keyboard not coming anywhere on iPad.

const IPAD_PWA = { // iPadOS desktop UA inside the home-screen app
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  platform: "MacIntel", maxTouchPoints: 5, standalone: true,
};
const IPAD_SAFARI = { ...IPAD_PWA, standalone: false };
const IPAD_OLD_UA = {
  userAgent: "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15",
  platform: "iPad", maxTouchPoints: 5, standalone: false,
};
const IPHONE = {
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15",
  platform: "iPhone", maxTouchPoints: 5, standalone: false,
};
const MAC = { ...IPAD_SAFARI, maxTouchPoints: 0 }; // same UA, no fingers: a real Mac
const WINDOWS = {
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
  platform: "Win32", maxTouchPoints: 0, standalone: false,
};
const ANDROID_TAB = {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36",
  platform: "Linux armv8l", maxTouchPoints: 5, standalone: false,
};
const ANDROID_PWA = { ...ANDROID_TAB, standalone: true };

test("iPad is detected even with the desktop Mac user agent", () => {
  assert.equal(isIPad(IPAD_PWA), true);
  assert.equal(isIPad(IPAD_SAFARI), true);
  assert.equal(isIPad(IPAD_OLD_UA), true);
  assert.equal(isIPad(MAC), false); // touch points are the tell
  assert.equal(isIPad(IPHONE), false);
  assert.equal(isIOS(IPHONE), true);
  assert.equal(isIOS(WINDOWS), false);
});

test("social sign-in: full-page redirect on iPad/iPhone/installed app, popup on desktop", () => {
  assert.equal(socialSignInMode(IPAD_PWA), "redirect"); // Prince's exact case
  assert.equal(socialSignInMode(IPAD_SAFARI), "redirect");
  assert.equal(socialSignInMode(IPHONE), "redirect");
  assert.equal(socialSignInMode(ANDROID_PWA), "redirect");
  assert.equal(socialSignInMode(MAC), "popup");
  assert.equal(socialSignInMode(WINDOWS), "popup");
  assert.equal(socialSignInMode(ANDROID_TAB), "popup");
});

test("off-site pages (connect, portal, hosted checkout) follow the same rule", () => {
  assert.equal(openExternalMode(IPAD_PWA), "full-page");
  assert.equal(openExternalMode(IPHONE), "full-page");
  assert.equal(openExternalMode(WINDOWS), "new-tab");
  assert.equal(openExternalMode(ANDROID_TAB), "new-tab");
});

test("a blocked desktop popup retries as redirect; a user-closed popup does not", () => {
  assert.equal(shouldRetryAsRedirect("auth/popup-blocked"), true);
  assert.equal(shouldRetryAsRedirect("auth/operation-not-supported-in-this-environment"), true);
  assert.equal(shouldRetryAsRedirect("auth/popup-closed-by-user"), false);
  assert.equal(shouldRetryAsRedirect("auth/cancelled-popup-request"), false);
});

test("redirect return: signed in, plain error once, cancelled, and never a loop", () => {
  const now = 1_700_000_000_000;
  const pending = decodeRedirectPending(encodeRedirectPending("Google", now), now + 60_000);
  assert.deepEqual(pending, { provider: "Google", at: now });
  assert.deepEqual(redirectReturnState(pending, true, ""), { kind: "signed-in", provider: "Google" });
  const err = redirectReturnState(pending, false, "auth/account-exists-with-different-credential");
  assert.equal(err.kind, "error");
  assert.match(err.message, /another sign-in method/);
  assert.deepEqual(redirectReturnState(pending, false, ""), { kind: "cancelled", provider: "Google" });
  // marker consumed -> next load is a plain no-op, so returning cannot loop
  assert.deepEqual(redirectReturnState(null, false, ""), { kind: "none" });
  // stale or broken markers are ignored, not acted on
  assert.equal(decodeRedirectPending(encodeRedirectPending("Google", now), now + REDIRECT_PENDING_MAX_MS + 1), null);
  assert.equal(decodeRedirectPending("not json", now), null);
  assert.equal(decodeRedirectPending(null, now), null);
});

test("sign-in errors are plain English, never a raw Firebase code", () => {
  for (const code of ["auth/popup-closed-by-user", "auth/missing-initial-state", "auth/network-request-failed", "auth/whatever"]) {
    const msg = friendlySocialSignInError(code, "Google");
    assert.doesNotMatch(msg, /auth\//, code);
    assert.ok(msg.length > 10, code);
  }
  assert.match(friendlySocialSignInError("auth/missing-initial-state", "Google"), /sign in with email/);
});

test("every sign-in surface uses the shared redirect/popup decision", () => {
  for (const f of ["components/auth/LoginScreen.tsx", "app/mcp/page.tsx", "app/mcp-authorize/page.tsx", "app/native-login/page.tsx"]) {
    const src = read("../../" + f);
    assert.match(src, /startSocialSignIn\(auth,/, f);
    assert.doesNotMatch(src, /signInWithPopup/, f);
  }
  const ctx = read("../../lib/auth-context.tsx");
  assert.match(ctx, /consumeSocialRedirectResult\(auth\)/); // return handled on any page
  assert.match(ctx, /socialRedirectPending\(\)/); // loading held: no login flash, no bounce loop
  const login = read("../../components/auth/LoginScreen.tsx");
  assert.match(login, /socialRedirectPending\(\)/); // buddy loader while returning, never the form
});

test("keyboard rescue: programmatic focus and swallowed taps get a real keyboard", () => {
  const base = { isTextField: true, disabledOrReadOnly: false, alreadyFocused: false, programmaticFocus: false, coarsePointer: true };
  assert.equal(tapFocusAction(base), "focus"); // tap swallowed before focus landed
  assert.equal(tapFocusAction({ ...base, alreadyFocused: true, programmaticFocus: true }), "refocus"); // autoFocus caret, no keyboard
  assert.equal(tapFocusAction({ ...base, alreadyFocused: true }), "none"); // user's own tap focused it
  assert.equal(tapFocusAction({ ...base, coarsePointer: false }), "none"); // desktop untouched
  assert.equal(tapFocusAction({ ...base, disabledOrReadOnly: true }), "none");
  assert.equal(tapFocusAction({ ...base, isTextField: false }), "none");
  assert.equal(isTextFieldTag("TEXTAREA", "", false), true);
  assert.equal(isTextFieldTag("INPUT", "password", false), true);
  assert.equal(isTextFieldTag("INPUT", "checkbox", false), false);
  assert.equal(isTextFieldTag("INPUT", "file", false), false);
  assert.equal(isTextFieldTag("DIV", "", true), true);
});

test("typing boxes are always selectable/tappable, whatever chrome wraps them", () => {
  const css = read("../../app/app-feel.css");
  // the global exemption that beats user-select:none ancestors
  // (message shells wrap the login card; header/rail wrap search)
  assert.match(css, /textarea,\s*\nselect,\s*\n\[contenteditable="true"\] \{[^}]*-webkit-user-select: text !important/);
  assert.match(css, /\[data-msg\]:has\(input, textarea, select\) \{\s*\n\s*content-visibility: visible;/);
  assert.match(css, /html\[data-touch="1"\] input[^{]*\{ font-size: 16px; \}/); // no iOS auto-zoom
  const kv = read("../../components/KeyboardViewport.tsx");
  assert.match(kv, /tapFocusAction\(/);
  assert.match(kv, /addEventListener\("click", onClick\)/);
  // viewport never blocks zoom/keyboard
  const layout = read("../../app/layout.tsx");
  assert.doesNotMatch(layout, /maximumScale|userScalable/);
  // login inputs: 16px, hints, focus scrolls above the keyboard
  const authCss = read("../../components/auth/auth.css");
  assert.match(authCss, /\.au-input \{[^}]*font-size: 16px/);
  const login = read("../../components/auth/LoginScreen.tsx");
  assert.match(login, /inputMode="email"/);
  assert.match(login, /scrollIntoView/);
});
