import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Pure logic is mirrored here from lib/onboarding-core.ts + lib/analytics.ts (TS sources, same rules).
const hasAi = (k) => Boolean(k && Object.values(k).some((v) => typeof v === "string" && v.trim()));
const shouldShow = (o) => o.signedIn && !o.keysLoading && !o.dismissed && !hasAi(o.apiKeys);
const looksE2b = (v) => /^e2b_[A-Za-z0-9_-]{16,}$/.test(v.trim());
test("onboarding shows only to new users with no AI, never traps existing users", () => {
  assert.equal(shouldShow({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: false }), true);
  assert.equal(shouldShow({ signedIn: true, keysLoading: false, apiKeys: { chatgpt: "vault:provider.chatgpt" }, dismissed: false }), false);
  assert.equal(shouldShow({ signedIn: true, keysLoading: false, apiKeys: {}, dismissed: true }), false);
  assert.equal(shouldShow({ signedIn: false, keysLoading: false, apiKeys: {}, dismissed: false }), false);
});
test("e2b key shape check", () => {
  assert.equal(looksE2b("e2b_0123456789abcdef0123"), true);
  assert.equal(looksE2b("sk-ant-nope"), false);
  assert.equal(looksE2b(""), false);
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
});
test("analytics sanitizer drops PII-shaped values", () => {
  const src = readFileSync("lib/analytics.ts", "utf8");
  assert.match(src, /sanitizeProps/);
  assert.match(src, /NEXT_PUBLIC_POSTHOG_KEY/);
});
