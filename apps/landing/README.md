# AgenticVenus landing (static, no Vercel)

Plain HTML/CSS. No build step, no framework, no server. Host it on
**Cloudflare Pages** (free, static) so the marketing page costs nothing and
never touches the app's CPU budget again.

## Deploy (Cloudflare Pages)

1. Copy the assets in (they are not duplicated in git):
   - `public/logo.png` → `apps/landing/logo.png`
   - `public/demo/` → `apps/landing/demo/` (3 MP4s + 3 posters)
2. Cloudflare dashboard → Workers & Pages → Create → Pages → Upload assets,
   or with Wrangler: `npx wrangler pages deploy apps/landing --project-name agenticvenus-landing`
3. Custom domain: attach the apex/`www` domain to the Pages project; point
   `app.` at wherever the app shell is served. See
   `docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md` for the screenshot-by-screenshot
   version and `docs/LANDING_ONLY_CONVERSION_PLAN.md` for converting the old
   repo to landing-only (plan only — not executed in Kadam 1).

## Rules kept here

- Trial copy stays minimal (Prince, 22 Dec): "$1 for 3 days, then $29/mo",
  "$1 for 3 days, then $59/mo", "$5 for 3 days, then $100/mo",
  "Billed monthly", buttons "Start for $1" / "Start for $5".
- Video proofs use `preload="none"` — nothing downloads until a visitor
  presses play.
- No free-plan offer: trial-only since 23 Dec. The CTA goes to the app,
  where sign-up goes straight to the paid trial.
- English only.
