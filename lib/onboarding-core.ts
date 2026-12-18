// Pure first-run logic (tested in scripts/tests/onboarding.test.mjs).
export type OnboardStep = "ai" | "tools" | "computer" | "done";
export const ONBOARD_STEPS: { id: OnboardStep; label: string }[] = [
  { id: "ai", label: "1 · Your AI" }, { id: "tools", label: "2 · Your tools" },
  { id: "computer", label: "3 · My computer" }, { id: "done", label: "Done" },
];
export function hasAiConnected(apiKeys: Record<string, string | undefined> | null | undefined): boolean {
  return Boolean(apiKeys && Object.values(apiKeys).some((v) => typeof v === "string" && v.trim().length > 0));
}
/** Show only to a signed-in user with no AI yet who never dismissed/finished. Existing users are never trapped. */
export function shouldShowOnboarding(o: { signedIn: boolean; keysLoading: boolean; apiKeys?: Record<string, string | undefined> | null; dismissed: boolean }): boolean {
  return o.signedIn && !o.keysLoading && !o.dismissed && !hasAiConnected(o.apiKeys);
}
export function nextStep(step: OnboardStep): OnboardStep {
  return step === "ai" ? "tools" : step === "tools" ? "computer" : "done";
}
/** E2B keys look like e2b_<hex>. Accept that shape only, so a wrong paste fails kindly here, not later. */
export function looksLikeE2bKey(v: string): boolean { return /^e2b_[A-Za-z0-9_-]{16,}$/.test(v.trim()); }
export const E2B_SIGNUP_URL = "https://e2b.dev";
export const ONBOARD_TOOLS = [
  { id: "gmail", label: "Gmail", why: "I find the emails that need you and draft replies." },
  { id: "calendar", label: "Google Calendar", why: "I brief you before meetings and guard your time." },
  { id: "github", label: "GitHub", why: "I watch your review queue and failing checks." },
  { id: "slack", label: "Slack", why: "I summarise what you missed and draft answers." },
  { id: "notion", label: "Notion", why: "I turn notes into next steps." },
  { id: "sheets", label: "Google Sheets", why: "I flag numbers that moved." },
] as const;
