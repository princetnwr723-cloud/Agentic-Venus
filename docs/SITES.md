# Published websites (name.agenticvnus.xyz)

The **Publish** button in the artifact window (right side) puts a page, app or deck online at
`https://<name>.agenticvnus.xyz`. The same page also works at `https://<your app>/site/<name>`.

## One-time setup (DNS + host)
Published websites are an app feature (the agent builds them), not the
marketing landing page. Serving is host-agnostic: `middleware.ts` rewrites
`<name>.agenticvnus.xyz` to `/site/<name>`, and a connected custom domain to
`/site/__domain`.
1. **DNS (Cloudflare):** point the wildcard `*.agenticvnus.xyz` at whatever
   host serves this app (the landing site keeps apex/`www`). The host must
   present a wildcard certificate for `*.agenticvnus.xyz`.
2. **Custom domains (Pro):** the domain is recorded in Firestore
   (`addCustomDomain`); add it to your host by hand so TLS + routing exist.
   Set `CUSTOM_DOMAIN_CNAME` / `CUSTOM_DOMAIN_A` to the DNS target your host
   gives customers — there is no hosting-provider default in code any more.
   Also set `APP_HOSTS` (every host name of this app itself) so other hosts
   are treated as customer domains.
3. Env (server environment): `SITES_DOMAIN=agenticvnus.xyz` (this is the
   default), `SITES_STATS_TZ_MIN=330` for India days,
   `NEXT_PUBLIC_APP_URL=https://www.agenticvnus.xyz` (landing host; apex, www and /free are landing only, the app is native-only).
4. Restart. These names are reserved and always stay the normal app:
   `www, app, api, admin, mail, ftp, static, assets, cdn, dashboard, login, account, support, help, blog, docs, status`.

## If the main app also moves to the new domain
- Firebase -> Authentication -> Settings -> Authorized domains: add `agenticvnus.xyz` and `www.agenticvnus.xyz`.
- Paddle: webhook `https://agenticvnus.xyz/api/billing/paddle`, default payment link `https://agenticvnus.xyz/checkout`, approve the domain.
- Google / other OAuth and Composio redirect URLs: add the new domain.
- `desktop/config.json` -> `appUrl`.

## Website settings (button in the artifact window)
Title, description, icon, "count visits", and **your own Supabase**: paste the project URL and the *anon / publishable* key
(never service_role) and run the shown SQL once. The site's `window.storage` then reads and writes the table `venus_kv` in the owner's
Supabase. Without it, the data is kept by AgenticVenus (collection `siteData`).

## Analytics
Visits, unique visitors, last 14 days, referrers, devices, countries, saved items. Anonymous, no cookies (a random id stays in the visitor's browser).

## Firestore
Collections `sites`, `siteStats`, `siteData` are written only by the server. `firestore.rules` denies every client, nothing to change.
