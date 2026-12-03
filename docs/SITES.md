# Hosted sites (name.yourdomain.com)

Every chat can publish the website it built on **our** address, like `priya-cakes.agenticvnus.xyz`, with HTTPS, a visit counter,
a "Made by AgenticVenus" line at the bottom, and a backend for its forms.

## One-time setup

1. **Domain.** Buy one domain (for example `agenticvnus.xyz`).
2. **Vercel → Project → Settings → Domains.** Add `agenticvnus.xyz` and `*.agenticvnus.xyz`.
3. **Nameservers.** A wildcard needs Vercel DNS: at the registrar set the nameservers to `ns1.vercel-dns.com` and `ns2.vercel-dns.com`. Wait until Vercel shows "Valid Configuration" (minutes to a few hours).
4. **Environment variables** (Vercel → Settings → Environment Variables), then redeploy:
   - `SITES_DOMAIN=agenticvnus.xyz`
   - `SITES_STATS_TZ_MIN=330` (optional: the day boundary of the counters; default is UTC)
   - `NEXT_PUBLIC_APP_URL` must be the app's own address (the badge links to it).
5. Nothing to deploy for the database: the new `hostedSites` collection is server-only (`firestore.rules` denies everything that is not listed).

The old `*.vercel.app` address keeps working. Callback URLs of OAuth / payment tools stay on the app's address: sites never need them.

## How it works

- `middleware.ts` sends every request of a host `<name>.<SITES_DOMAIN>` to `app/s/[slug]/[[...path]]/route.ts`, `/api/*` included, so none of the app is reachable through a site's address. The route also refuses any request whose `Host` header is not that site's own address, so a site can never run on the app's origin.
- Files live in Firestore (`hostedSites/{name}/files`). Static sites only: HTML, CSS, JS, images, or a built `dist/` folder. At most 200 files, 650 KB per file, 6 MB per site.
- `site.publish` (agent tool, the owner approves) reads the chat's workspace, refuses dotfiles, `node_modules`, key files, and any page that contains a Supabase service key / Stripe live key / private key.
- Every HTML page gets `window.AV` and the badge (a shadow-DOM element: the site's CSS cannot restyle it). Visits are counted on the server when the page is served: bots, prefetches and repeat visits of the same day are not counted; no personal data and no IP are stored (a cookie holds today's date, nothing else).
- Backend choice per site (Sites panel → Backend):
  - **Managed:** a form posting to `/_av/submit/<name>` (JSON or a normal HTML form) is saved for the owner (caps: 500 a day, 5000 in total, 8 per visitor per 10 minutes, hidden field `_hp` is a spam trap).
  - **Own Supabase:** the owner pastes the project URL + anon key (public, put into the page as `window.AV.supabase`). An optional secret key is stored encrypted in the vault, only used by the server for the read-only Data preview.

## Plans (lib/site-plan.ts, the one place to change them)

There is no free plan: the free trial and "no plan" get the small tier. The server cuts every number to the tier before it is sent; visits are counted for everybody, so upgrading reveals the history that was already collected (within the tier's window).

| | Live sites | History | Visit breakdowns | Store / booking page numbers |
|---|---|---|---|---|
| Trial | 1 | 7 days | top pages | order / booking counts |
| Pro | 3 | 30 days | + where visitors came from | + money earned |
| Plus | 5 | 90 days | + countries, mobile vs desktop | + best-selling items |
| Max | 10 | 90 days | all | + busiest hours |
| Max 2x / Ultra | 15 / 25 | 90 days | all | all |
| Owner (OWNER_EMAILS) | 50 | 90 days | all | all |

The same numbers reach the agent (`site.stats`, `vapp.insights`) and the owner (Apps button → Websites, or an app → numbers).

## Venus Apps (stores, booking pages)

- The public page `/a/<slug>` counts its own visits (once when it opens: browsers only, one visitor per day, table QR codes count as `/table/<n>`) and shows "Made by AgenticVenus" at the bottom.
- If SITES_DOMAIN is set, `<slug>.<SITES_DOMAIN>` sends the visitor to that page (a Venus App is not a static site, so it is opened on the app's own address).

## Known limits

- No custom domain of the user's own yet (planned: Vercel Domains API).
- No Next.js servers or databases on the site itself. Use the Vercel deploy for those.
- Hosting user content on a shared domain needs an abuse process: set `suspended: true` on `hostedSites/{name}` to take a site down at once.
- Stats are per UTC day (or `SITES_STATS_TZ_MIN`), counters are never deleted automatically.
