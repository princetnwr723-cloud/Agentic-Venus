# Funnel analytics

Code is wired; it stays silent until you add a key. Events (no PII, enums only):
`visitor` (landing), `login`, `ai_connected` (route: chatgpt-plan / claude-api-key / api-key-<provider>),
`tool_connected` (tool), `first_card_yes`, `checkout_started` (plan), `demo_yes` (landing sample).

## Option A — PostHog (recommended, free tier)
1. Create a project at posthog.com, copy the Project API Key (`phc_...`).
2. Vercel → Settings → Environment Variables: `NEXT_PUBLIC_POSTHOG_KEY=phc_...` (all environments).
3. Redeploy. In PostHog, build a funnel: visitor → login → ai_connected → tool_connected → first_card_yes → checkout_started.

## Option B — your own endpoint
Set `NEXT_PUBLIC_ANALYTICS_URL=https://your-endpoint` — it receives `POST {event, props, anon, ts}`.
`anon` is a random browser id, never an email or user id.

Until one of these is set, nothing is sent anywhere.
