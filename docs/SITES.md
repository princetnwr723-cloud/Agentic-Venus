# Published websites (mystore.agenticvenus.xyz)

The **Publish** button in the artifact window (right side) puts a page, app or deck online at
`https://<name>.mystore.agenticvenus.xyz`. The same page also works at `https://<your app>/site/<name>`.

## One-time setup (Vercel + DNS)
1. Vercel -> Project -> Settings -> Domains: add `mystore.agenticvenus.xyz` **and** the wildcard `*.mystore.agenticvenus.xyz`.
2. DNS (where agenticvenus.xyz is managed): `CNAME  *.mystore  ->  cname.vercel-dns.com` and `CNAME  mystore  ->  cname.vercel-dns.com`.
   For a wildcard domain Vercel needs its nameservers (or the `_acme-challenge` TXT record it shows you) to issue the certificate.
3. Env (optional): `SITES_DOMAIN=mystore.agenticvenus.xyz` (this is the default), `SITES_STATS_TZ_MIN=330` for India days.
4. Redeploy. `middleware.ts` rewrites `<name>.mystore.agenticvenus.xyz` to `/site/<name>`.

## Website settings (button in the artifact window)
Title, description, icon, "count visits", and **your own Supabase**: paste the project URL and the *anon / publishable* key
(never service_role) and run the shown SQL once. The site's `window.storage` then reads and writes the table `venus_kv` in the owner's
Supabase. Without it, the data is kept by AgenticVenus (collection `siteData`).

## Analytics
Visits, unique visitors, last 14 days, referrers, devices, countries, saved items. Anonymous, no cookies (a random id stays in the visitor's browser).

## Firestore
Collections `sites`, `siteStats`, `siteData` are written only by the server. `firestore.rules` denies every client, nothing to change.
