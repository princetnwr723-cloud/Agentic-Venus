# Funnel analytics

Code is wired; it stays silent until you add a key. No PII ever: event names + small enums only
(route, tool, plan, pathname — never query strings, emails or user ids). `anon` is a random browser id.

Events: `$pageview` (every route change, pathname only — autocapture-lite, `components/AnalyticsPageview.tsx`),
`visitor` (landing), `login`, `ai_connected` (route), `tool_connected` (tool), `first_card_yes`,
`checkout_started` (plan), `demo_yes`, `venus_dive_view`, `venus_dive_download_click`, `download_click`.
Clicks: put `data-track="venus_dive_download_click"` on any element and clicks are counted automatically
(allowlist in `lib/analytics.ts` — unknown names are dropped).

## Option A — PostHog (recommended, free tier)
1. posthog.com → create project → copy the Project API Key (`phc_...`). Note the region you picked: **US or EU**.
2. Vercel → your project → Settings → Environment Variables (all environments):
   - `NEXT_PUBLIC_POSTHOG_KEY=phc_...`
   - `NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com` for a US project, or
     `https://eu.i.posthog.com` for an EU project. **Wrong host = events silently dropped.**
     This is the #1 reason "PostHog me kuch nahi aa raha" — check region first.
3. Redeploy (NEXT_PUBLIC_ vars are baked at build time). Open the site, click around, then
   PostHog → Activity: you should see `$pageview` within a minute.
4. Funnel: `$pageview` → `login` → `ai_connected` → `tool_connected` → `first_card_yes` → `checkout_started`.
   Venus Dive: `$pageview` (path=/venus-dive) / `venus_dive_view` → `venus_dive_download_click`.

## Option B — your own endpoint
Set `NEXT_PUBLIC_ANALYTICS_URL=https://your-endpoint` — it receives `POST {event, props, anon, ts}`.

Until one of these is set, nothing is sent anywhere, and /status shows Analytics as not set up.
