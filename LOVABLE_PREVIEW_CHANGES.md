# Website preview window, Lovable style

Open any artifact (website, app, project) and the window now has:

- Top bar: Upgrade (Pro), Share project, Publish, more actions
- Tabs: Preview, Files, Code, More
- Preview tools: device size, refresh, page picker with search, full screen
- Files: every file with size and download, whole project as .zip
- Code: file list with Search code, coloured read-only code, Copy, Download
- More: Analytics, Database (Connect Supabase), Domains (custom domain, Pro), Env keys, Security, Settings
- Publish window: Not published / Live, website URL (edit, copy), Add domain (Pro), Connect Supabase, security findings, Publish

## New files
components/artifacts/{CodePanel,FilesPanel,MoreHub,PublishPanels,SupabaseConnect}.tsx, components/artifacts/useSite.ts,
lib/site-security.ts, lib/site-domain.ts, scripts/tests/site-security.test.mjs

## Changed files
components/artifacts/ArtifactViewer.tsx (rebuilt), components/artifacts/EnvPanel.tsx (can sit inside More),
lib/sites-server.ts, app/api/sites/route.ts, app/api/site-public/route.ts, app/site/[slug]/page.tsx, middleware.ts, .env.example
Removed: components/artifacts/SitePanel.tsx (replaced by the windows above)

## Custom domain (Pro only)
Owner and Pro accounts can add a domain in More > Domains. Free accounts see the Upgrade button.
Set APP_HOSTS in the server environment (all host names of the app itself) so other hosts are served as customer websites.
Custom domains are recorded in Firestore and served by middleware; add each domain to your host by hand (no hosting-provider API in this repo).
