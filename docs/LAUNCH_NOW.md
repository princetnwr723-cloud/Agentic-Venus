# Launch now — exact order

1. **Deploy this ZIP** (Vercel: upload/redeploy the project from this code). Confirm the site loads and login works.
2. **Env vars** (Vercel → Settings → Environment Variables, then redeploy):
   - Firebase `NEXT_PUBLIC_FIREBASE_*` (already set), `VAULT_KEY`, `ROUTINE_RUNNER_SECRET`.
   - Gumroad: `GUMROAD_ACCESS_TOKEN`, `GUMROAD_PRODUCT_PRO`, `GUMROAD_PRODUCT_PLUS`, `GUMROAD_PRODUCT_MAX` (step 3).
   - Analytics: `NEXT_PUBLIC_POSTHOG_KEY` (docs/ANALYTICS.md). Contact: `NEXT_PUBLIC_CONTACT_EMAIL`.
   - Optional cloud computer for paid plans: `E2B_API_KEY`.
3. **Gumroad**: create 3 membership products — Pro $29, Plus $59, Max $100 / month — "Generate a unique license key per sale" ON.
   Set the Ping URL to `https://www.agenticvnus.xyz/api/billing/gumroad`. Put each product permalink in the env vars above. Details: docs/GUMROAD_SETUP.md.
4. **Test like a user** (fresh account): login → onboarding appears → connect ChatGPT plan (or Claude key); in the PC app also open Coding agents and check Claude Code / Codex / OpenCode cards → connect Gmail →
   a Yes/No card appears → tap Yes → drafts-only work starts. Then buy the cheapest plan yourself and cancel/refund it.
5. **Check numbers**: PostHog funnel visitor → login → ai_connected → tool_connected → first_card_yes → checkout_started.
6. **Android**: follow docs/ANDROID_LAUNCH.md (Play Console, upload key, GitHub secrets, internal test first).
   Remember the Play Billing risk with Gumroad checkout for in-app subscriptions.

## Plan engine test (18 Dec)
- After deploy: connect Claude plan (setup-token) and ChatGPT Plus/Pro (device sign-in), run one coworker command each, verify usage on provider page. Go plan cannot power coworkers. See docs/PLAN_ENGINE.md.
