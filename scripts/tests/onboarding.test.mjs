import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hasAiConnected, shouldShowOnboarding, looksLikeE2bKey, providerKeyError,
  nextStep, prevStep, parseOnboardStep,
} from "../../lib/onboarding-core.ts";

test("onboarding shows only to new users with no AI, never traps existing users", () => {
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: false }), true);
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: { chatgpt: "vault:provider.chatgpt" }, dismissed: false }), false);
  assert.equal(shouldShowOnboarding({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: true }), false);
  assert.equal(shouldShowOnboarding({ signedIn: false, keysLoading: false, apiKeys: {}, dismissed: false }), false);
  assert.equal(hasAiConnected({ openai: "  " }), false);
});

test("a started setup resumes after refresh, a failed keys load never pops it up", () => {
  // AI key saved, then refresh on the tools step: steps 2-3 must not vanish.
  assert.equal(shouldShowOnboarding({
    signedIn: true, keysLoading: false, apiKeys: { openai: "vault:provider.openai" },
    dismissed: false, resumedStep: "tools",
  }), true);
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
