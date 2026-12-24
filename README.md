# AgenticVenus — app & agent

This repository is **only the app and the agent**: the chat workspace, AI
coworkers, tools/connectors, cloud computer (E2B), Venus Dive (PC), Android
and desktop shells, billing/checkout, and the bridge Worker.

There is **no landing page and no Vercel** in this repo. The public site
(pricing, docs, terms, privacy, video proofs) lives separately at
https://www.agenticvnus.xyz. The root route here is a small
**Get the app / Sign in** screen, and old marketing paths
(`/pricing`, `/docs`, `/venus-dive`, `/terms`, `/privacy`, `/free`) redirect
to the landing site. See `docs/REMOVE_VERCEL_LANDING.md`.

An AI agent team that chats, builds websites, makes videos and works on a
browser. The agent is **open source**. The **official hosted service** keeps
its plans, limits and payments on our servers.

## Layout

| Part | Where |
|---|---|
| App UI + API routes (Next.js) | `app/`, `components/`, `lib/` |
| Bridge Worker (verify → queue → start E2B sandbox) | `services/bridge/` |
| Cloud agent runtime | `services/e2b-agent/`, `e2b-template/` |
| Android / iOS shell | `mobile/` |
| Desktop (PC) app + Venus Dive | `desktop/` |
| Published user websites (`<name>.agenticvnus.xyz`, `/site/<name>`) | `app/site/`, `lib/sites-server.ts`, `middleware.ts` |

## How "open" works here

| Part | Where it lives | Can the community change it? |
|---|---|---|
| Agent, tools, UI, artifacts (pages, apps, slides, videos), connectors, skills | this repository | Yes, pull requests welcome |
| Plans, usage limits, payment checks | server code in this repository, running on **our** servers with **our** secrets | Reviewed by maintainers only (see `.github/protected-paths.txt`) |
| Payment data, plan and usage records, API keys | our Firebase project and hosting | Never in the repository |

Why limits cannot be bypassed on the hosted service: the browser and the
code you edit never decide a plan. Every request is checked on our server
against our database (`users/{uid}/billing/*`), which no browser can write
(`firestore.rules`). A modified copy of the code can only talk to **your**
servers, not to ours.

## Self-hosting (honest version)

If you run your own copy you use **your own** Firebase, keys and servers, so
you also set **your own** limits. That is allowed by the license. What you
may not do is use the AgenticVenus name or logo for it, or run a modified
version as a network service without publishing your changes (AGPL-3.0, see
`LICENSE`).

## Quick start

```bash
cp .env.example .env.local     # fill in your own values
npm install
npm run dev
npm run check                  # tests + evals
npx tsc --noEmit               # types
```

## Setup summary (bridge / Firebase / E2B)

Full step-by-step: `docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md` and
`docs/CLOUD_AGENT_ARCHITECTURE.md`.

1. **Firebase** — Auth + Firestore. Deploy rules:
   `firebase deploy --only firestore:rules`. Server env:
   `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
   (+ the public `NEXT_PUBLIC_FIREBASE_*` values). Add your app host to
   Authentication → Authorized domains.
2. **Bridge Worker** (`services/bridge/`, Cloudflare Workers) — thin:
   verify → write the job → start/resume the E2B sandbox. No agent work
   runs in the Worker. `npm install && npm run deploy` (wrangler); secrets
   via `wrangler secret put …` (list in `services/bridge/README.md`).
   Point the app at it with `NEXT_PUBLIC_BRIDGE_URL`.
3. **E2B** — build the template in `e2b-template/`, set `E2B_API_KEY`
   (server/bridge only, never in the app bundle) and `E2B_TEMPLATE*`.
4. **App env** — everything is in `.env.example`. Set
   `NEXT_PUBLIC_APP_URL` to your app host (e.g.
   `https://www.agenticvnus.xyz` — apex, www and /free are landing only;
   the app lives inside the PC/Android apps, never on the web); there is no hosting-provider URL
   fallback any more. Payments: `docs/WHOP_SETUP.md`. Coworker email:
   `docs/RESEND_SETUP.md`. Published sites + custom domains:
   `docs/SITES.md`.

## Contributing

Read `CONTRIBUTING.md`. Security problems: `SECURITY.md`. Name and logo:
`TRADEMARK.md`.
