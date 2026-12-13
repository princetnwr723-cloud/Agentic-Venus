# Published websites (name.agenticvnus.xyz)

The **Publish** button in the artifact window (right side) puts a page, app or deck online at
`https://<name>.agenticvnus.xyz`. The same page also works at `https://<your app>/site/<name>`.

## One-time setup (Vercel + DNS)
1. **Nameservers (easiest, needed for the wildcard SSL).** At the registrar where you bought agenticvnus.xyz, set the nameservers to
   `ns1.vercel-dns.com` and `ns2.vercel-dns.com`. (Wait 5 min to a few hours.)
2. Vercel -> Project -> Settings -> Domains: add all three
   - `agenticvnus.xyz` (main site, optional but recommended)
   - `www.agenticvnus.xyz` (redirect to the main one, optional)
   - `*.agenticvnus.xyz` (every published website)
   Vercel then creates the DNS records and the wildcard certificate by itself (because it manages the nameservers).
   If you keep your registrar's DNS instead: `A  @  -> 76.76.21.21`, `CNAME  *  -> cname.vercel-dns.com`, and add the `_acme-challenge` TXT record Vercel shows you for the wildcard.
3. Env (Vercel -> Settings -> Environment Variables): `SITES_DOMAIN=agenticvnus.xyz` (this is the default), `SITES_STATS_TZ_MIN=330` for India days.
   If the main app moves to the new domain also set `NEXT_PUBLIC_APP_URL=https://agenticvnus.xyz`.
4. Redeploy. `middleware.ts` rewrites `<name>.agenticvnus.xyz` to `/site/<name>`.
   These names are reserved and always stay the normal app: `www, app, api, admin, mail, ftp, static, assets, cdn, dashboard, login, account, support, help, blog, docs, status`.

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
