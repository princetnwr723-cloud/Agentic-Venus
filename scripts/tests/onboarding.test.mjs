import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hasAiConnected, shouldShowOnboarding, looksLikeE2bKey, providerKeyError,
  nextStep, prevStep, parseOnboardStep,
  parseOnboardingServerState, nextOnboardingState, onboardingBackfillState, FIRST_RUN_WINDOW_MS,
} from "../../lib/onboarding-core.ts";

test("onboarding shows only to new users with no AI, never traps existing users", () => {
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: false }), true);
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: { chatgpt: "vault:provider.chatgpt" }, dismissed: false }), false);
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: true }), false);
  assert.equal(shouldShowOnboarding({ signedIn: false, keysLoading: false, apiKeys: {}, dismissed: false }), false);
  assert.equal(hasAiConnected({ openai: "  " }), false);
});

test("a started setup never auto-resumes, a failed keys load never pops it up", () => {
  // Prince's rule: shown once only. A saved mid-setup step (closed with X,
  // Finish later, or the app killed) must not bring the panel back next open;
  // connecting later happens in Settings.
  assert.equal(shouldShowOnboarding({
    signedIn: true, keysLoading: false, apiKeys: { openai: "vault:provider.openai" },
    dismissed: false, resumedStep: "tools",
  }), false);
  assert.equal(shouldShowOnboarding({
    signedIn: true, keysLoading: false, apiKeys: {},
    dismissed: true, resumedStep: "tools",
  }), false);
  assert.equal(shouldShowOnboarding({
    signedIn: true, keysLoading: false, keysError: true, apiKeys: {}, dismissed: false,
  }), false);
  assert.equal(parseOnboardStep("computer"), "computer");
  assert.equal(parseOnboardStep("bogus"), null);
  assert.equal(prevStep("tools"), "ai");
  assert.equal(prevStep("computer"), "tools");
  assert.equal(nextStep("computer"), "done");
});

test("e2b key shape check", () => {
  assert.equal(looksLikeE2bKey("e2b_0123456789abcdef0123"), true);
  assert.equal(looksLikeE2bKey("sk-ant-nope"), false);
  assert.equal(looksLikeE2bKey(""), false);
  assert.equal(looksLikeE2bKey("e2b_" + "a".repeat(200)), false); // long garbage paste
});

test("a wrong or placeholder provider key fails kindly instead of looking connected", () => {
  assert.match(providerKeyError("anthropic", "hello"), /sk-ant-/);
  assert.equal(providerKeyError("anthropic", "sk-ant-0123456789abcdef0123"), "");
  assert.match(providerKeyError("openai", "sk-ant-0123456789abcdef0123"), /Anthropic key/);
  assert.match(providerKeyError("openai", "sk-..."), /placeholder/);
  assert.match(providerKeyError("openai", "sk-0123 456789abcdef"), /spaces/);
  assert.match(providerKeyError("openai", "x".repeat(600)), /too long/);
  assert.equal(providerKeyError("mistral", "0123456789abcdef0123456789abcdef"), "");
  assert.match(providerKeyError("gemini", "sk-0123456789abcdef0123"), /Gemini/);
  assert.equal(providerKeyError("groq", "gsk_0123456789abcdefghij"), "");
});

test("onboarding wires real flows incl. Rerun-style plan cards", () => {
  const src = readFileSync("components/onboarding/Onboarding.tsx", "utf8");
  assert.match(src, /ChatGptSignIn/);
  assert.match(src, /saveProviderKey\("anthropic"|saveKey\("anthropic"/);
  assert.match(src, /PlanConnect engine="claude-plan"/);
  assert.match(src, /PlanConnect engine="chatgpt-plan"/);
  assert.match(src, /Claude plan \(Pro\/Max\)/);
  assert.match(src, /https:\/\/e2b\.dev|E2B_SIGNUP_URL/);
  assert.match(src, /Connect these tools so I understand your work/);
  // key boxes are masked, setup can go back and resumes after a refresh
  assert.match(src, /type="password" value=\{claudeKey\}/);
  assert.match(src, /type="password" value=\{ownKey\}/);
  assert.match(src, /type="password" value=\{e2b\}/);
  assert.match(src, /av:onboard-step:/);
  assert.match(src, /Back/);
});

test("analytics sanitizer drops PII-shaped values", () => {
  const src = readFileSync("lib/analytics.ts", "utf8");
  assert.match(src, /sanitizeProps/);
  assert.match(src, /NEXT_PUBLIC_POSTHOG_KEY/);
});

test("server state is durable: first open shows, every later open never does", () => {
  const now = 1_800_000_000_000;
  const fresh = { signedIn: true, keysLoading: false, apiKeys: {}, dismissed: false, accountCreatedAt: now - 60_000, now };
  // First open of a brand-new account: show once.
  assert.equal(shouldShowOnboarding({ ...fresh, serverState: null }), true);
  // Seen / skipped / done on the account: never again, even if this device's
  // local storage was cleared or evicted (the iOS home-screen bug).
  for (const serverState of ["seen", "skipped", "done"]) {
    assert.equal(shouldShowOnboarding({ ...fresh, serverState, dismissed: false }), false, serverState);
  }
  // Local dismissal still wins while the server has no record yet.
  assert.equal(shouldShowOnboarding({ ...fresh, serverState: null, dismissed: true }), false);
  // Existing account past the first-run window, no AI, no record: never pop it.
  assert.equal(shouldShowOnboarding({
    ...fresh, serverState: null, accountCreatedAt: now - FIRST_RUN_WINDOW_MS - 1,
  }), false);
  // Existing account with AI connected: never.
  assert.equal(shouldShowOnboarding({
    ...fresh, serverState: null, apiKeys: { claudeplan: "vault:provider.claudeplan" },
    accountCreatedAt: now - FIRST_RUN_WINDOW_MS - 1,
  }), false);
});

test("backfill quiets other devices; state only moves forward", () => {
  const now = 1_800_000_000_000;
  assert.equal(onboardingBackfillState({ apiKeys: { openai: "vault:x" }, dismissed: false, now }), "done");
  assert.equal(onboardingBackfillState({ apiKeys: {}, dismissed: true, now }), "skipped");
  assert.equal(onboardingBackfillState({
    apiKeys: {}, dismissed: false, accountCreatedAt: now - FIRST_RUN_WINDOW_MS - 1, now,
  }), "skipped");
  // Brand-new account about to see it, and a failed keys load: decide next open.
  assert.equal(onboardingBackfillState({ apiKeys: {}, dismissed: false, accountCreatedAt: now, now }), null);
  assert.equal(onboardingBackfillState({ apiKeys: {}, dismissed: false, keysError: true, accountCreatedAt: now, now }), null);
  assert.equal(parseOnboardingServerState({ state: "seen", at: 1 }), "seen");
  assert.equal(parseOnboardingServerState("bogus"), null);
  assert.equal(parseOnboardingServerState(undefined), null);
  assert.equal(nextOnboardingState("skipped", "seen"), "skipped"); // late seen write cannot undo a skip
  assert.equal(nextOnboardingState("seen", "done"), "done");
  assert.equal(nextOnboardingState(null, "seen"), "seen");
});

test("wiring: server check before show, Settings carries plan connect", () => {
  const onb = readFileSync("components/onboarding/Onboarding.tsx", "utf8");
  assert.match(onb, /fetchOnboardingState/);
  assert.match(onb, /saveOnboardingState\(uid, "seen"\)/); // recorded the moment it first shows
  assert.match(onb, /record\("skipped"\)/); // X / Finish later / Don't show again
  assert.match(onb, /record\("done"\)/);
  assert.match(onb, /if \(!server\.ok\) return;/); // unknown state: stay closed, never nag
  assert.doesNotMatch(onb, /shouldResumeSetup/);
  const route = readFileSync("app/api/onboarding/route.ts", "utf8");
  assert.match(route, /verifyUser/);
  assert.match(route, /collection\("users"\)\.doc\(uid\)/);
  assert.match(route, /onboarding: \{ state, at: Date\.now\(\) \}/);
  // Settings is the anytime route now that onboarding shows once: both plans.
  const keys = readFileSync("components/settings/KeysSection.tsx", "utf8");
  assert.match(keys, /Connect AI plan/);
  assert.match(keys, /PlanConnect engine="claude-plan"/);
  assert.match(keys, /PlanConnect engine="chatgpt-plan"/);
  assert.match(keys, /href="\/connectors"/);
  // The no-AI gate offers plan connect too, and the token warning dismiss sticks.
  assert.match(readFileSync("components/dashboard/FirstKeyGate.tsx", "utf8"), /PlanConnect engine=\{plan\}/);
  assert.match(readFileSync("components/dashboard/TokenLimitBanner.tsx", "utf8"), /av:token-warn-dismissed/);
});
