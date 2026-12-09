# Cloud browser + PC panel — changed files

New: lib/pc-guard.ts, lib/pc-browser.ts, app/api/e2b/tabs/route.ts, app/api/e2b/fs/route.ts,
     components/dashboard/pc/{api.ts,BrowserBar.tsx,TerminalTab.tsx,FilesTab.tsx,ChangesTab.tsx,NotReady.tsx}
Replaced: components/dashboard/PcPanel.tsx, app/api/e2b/shell/route.ts, lib/e2b-server.ts (shellStart/shellCheck only)

Copy these over the repo (same paths). No new packages, no env vars. app/dashboard/page.tsx is NOT changed (PcPanel props are the same).
