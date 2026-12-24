# Landing + Vercel removal (app/agent-only repo)

Prince's direction: this GitHub repo is now **only the app/agent**. The
landing page hissa and the Vercel hissa are removed. The public site
(pricing, docs, Venus Dive page, terms, privacy, video proofs) lives
separately at https://www.agenticvnus.xyz.

Status: local cleanup prepared for Prince's video + permission. **Not
committed** until he approves that exact commit.

## Removed — landing / marketing

- `apps/landing/` (static landing copy: `index.html`, `free/index.html`)
- Routes: `app/pricing/`, `app/docs/`, `app/venus-dive/` (marketing page
  only — the Venus Dive feature, `app/api/venus-dive/` and the PC overlay
  stay), `app/terms/`, `app/privacy/`, `app/free/`
- Components: `components/landing/`, `components/landing2/`,
  `components/legal/`, `components/docs/`, `components/venus-dive/`,
  `components/LandingChatDemo.tsx`, `components/DesktopGate.tsx`
- Docs content that only fed `/docs`: `lib/docs-content.ts`,
  `lib/docs-sections-a.ts`, `lib/docs-sections-b.ts`,
  `lib/docs-sections-c.ts`, root `docs-sections-c.ts`
- `app/sitemap.ts`, `public/demo/` (video proofs — landing keeps its own
  copies), `public/og-image.png`, `docs/LANDING_ONLY_CONVERSION_PLAN.md`
- SEO surface in `app/layout.tsx` (OG/Twitter/keywords/JSON-LD/canonical)
  and `lib/seo.ts` (now app identity only); `app/robots.ts` disallows all.

## Replaced — root + old links

- `app/page.tsx` is now a small **Get the app** screen: Windows / Mac /
  Linux downloads (`lib/download-links.ts`), **Sign in** (`/login`), and
  links out to the landing site. No landing sections, no pricing cards.
- `next.config.mjs` redirects (temporary, so they can change):
  `/pricing`, `/docs`, `/venus-dive`, `/terms`, `/privacy`, `/free`
  → `https://www.agenticvnus.xyz/<same>`. `/start-trial` → `/choose-plan`
  is unchanged.
- In-app links updated: Upgrade → `/choose-plan` (was `/pricing`);
  signed-out `/choose-plan` → `/login`; Terms/Privacy/Help/Support and the
  Venus Dive download fallback → the landing site URLs.
- `lib/app-home.ts`: web sign-in is `/login`, web home is the chat
  workspace; marketing paths still bounce inside the native app / PWA so
  marketing never appears in the app.

## Removed — Vercel (hosting)

There was **no `vercel.json` and no `.vercel/`** in the repo. What existed:

- `@vercel/functions` dependency + `waitUntil` in 7 files
  (`app/api/chat/stream/route.ts`, `lib/channels.ts`, `lib/mission.ts`,
  `lib/pc-start-server.ts`, `lib/voice-calls.ts`, `lib/voice-rt.ts`,
  `lib/whop-server.ts`) → replaced with fire-and-forget
  (`void Promise.resolve(job).catch(() => {})`). Background work already
  lives in the bridge Worker + E2B sandbox, not in the request. Dependency
  removed from `package.json` and `package-lock.json`.
- Env fallbacks: `VERCEL_URL` (link-wallet, voice-server),
  `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` (monitor → `APP_ENV`,
  `GIT_COMMIT_SHA`/`RELEASE_SHA`), `VERCEL_API_TOKEN` /
  `VERCEL_PROJECT_ID` / `VERCEL_TEAM_ID` (`.env.example` + sites server).
  Set `NEXT_PUBLIC_APP_URL` to the app host instead.
- `lib/sites-server.ts`: Vercel Domains API calls deleted. Custom domains
  are recorded in Firestore and served by `middleware.ts`
  (`/site/__domain`) on whatever host runs the app; the operator adds the
  domain to that host by hand. `CUSTOM_DOMAIN_CNAME` / `CUSTOM_DOMAIN_A`
  have **no provider default** any more — set them to your host's target.
  `lib/site-domain.ts` defaults cleared the same way.
- `middleware.ts`: `.vercel.app` host exemption removed.
- Geo headers: `x-vercel-ip-*` → `cf-iplatitude/cf-iplongitude`
  (+ `x-geo-*`), country from `cf-ipcountry` only.
- Self-call depth: `x-vercel-id` → our own `x-venus-hops` header
  (`lib/hops.ts`, set by the agent worker kick). Same guard, host-agnostic.
- User-visible "set it in Vercel" strings (setup page, Vault health,
  payments, storage, auth, meetings, connectors…) → "server / bridge
  environment". Docs + `.env.example` + workflows scrubbed the same way;
  `docs/SITES.md` setup rewritten host-agnostic.

## Kept on purpose (not landing, not hosting)

- Chat workspace (`app/dashboard`, `app/home`, `app/m`), agent, checkout /
  choose-plan, connectors, marketplace, business, status, account, setup.
- Published **user** websites (`app/site/[slug]`, subdomain + custom-domain
  serving) — that is an agent feature, not our landing page.
- Android (`mobile/`), desktop/PC + Venus Dive (`desktop/`), bridge
  (`services/bridge/`), E2B (`services/e2b-agent/`, `e2b-template/`),
  Firebase rules.
- The agent's *user* Vercel deploy connector is also removed (Prince said
  remove it completely): catalog card (`lib/tools/catalog.ts`), API preset
  (`lib/tools/api-presets.ts`), provider/brand logos (`lib/tools/brand.ts`,
  `lib/brand-logos.ts`), the `deploy.vercel` fount skill (now generic
  `deploy.site` = Publish to `<name>.agenticvnus.xyz`), website-building
  field text, devops skill keywords, and the dead `/api/deploy` rate-limit
  rule. Published user websites (non-Vercel) stay. Two safety mentions stay
  on purpose: `lib/agent/risk.ts` still flags a `vercel` CLI command on a
  user's PC as a deploy-class risky action, and `lib/vault.ts` still treats
  a legacy `vercelToken` field as a secret so old stored tokens never leak.

## Setup after this change

See README "Setup summary (bridge / Firebase / E2B)" and
`docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md`. Short version: Firebase
(Auth/Firestore + rules), bridge Worker secrets via wrangler, E2B template
+ `E2B_API_KEY` on server/bridge only, `NEXT_PUBLIC_APP_URL` = app host,
`NEXT_PUBLIC_BRIDGE_URL` = bridge URL. Terms/privacy/docs must be live on
the landing site before this ships, because in-app links now point there.
