# Desktop downloads — how the buttons work, and how to ship a new build

Verified 19 Dec 2026: GitHub repo `princetnwr723-cloud/Agentic-Venus`,
release **desktop-v0.1.0** (published 08 Nov 2026) is the current "Latest"
release (`ios-latest` is a pre-release, so it does not take "Latest").
Real assets: `AgenticVenus-0.1.0-win-x64.exe`,
`AgenticVenus-0.1.0-mac-arm64.dmg`, `AgenticVenus-0.1.0-mac-x64.dmg`,
`AgenticVenus-0.1.0-linux-x86_64.AppImage`, `SHA256SUMS.txt`.
There is **no** Windows Arm or Linux Arm build.

Every Download button (landing nav + download section, `/venus-dive`,
onboarding/settings PC cards) reads `lib/download-links.ts`, pinned to
that tag. Env overrides: `NEXT_PUBLIC_DOWNLOAD_WINDOWS_URL`,
`NEXT_PUBLIC_DOWNLOAD_MAC_URL` (Apple silicon).

## ⚠️ The current build is old
desktop-v0.1.0 is from 08 Nov — it does **not** contain Venus Dive or the
newer dashboard/onboarding/plan-engine work. Buttons download a working
app, but to serve the new app Prince must publish a new desktop release:

1. Push the current code to GitHub `main` (desktop changes trigger builds).
2. GitHub → Releases → Draft a new release → new tag e.g. `desktop-v0.2.0`
   → Publish (empty release is fine).
3. `.github/workflows/desktop-release.yml` builds Windows/Mac/Linux (+
   Android) and attaches the installers to that release automatically.
4. New asset names follow `desktop/package.json` artifactName
   `AgenticVenus-${os}-${arch}.${ext}` (e.g. `AgenticVenus-win-x64.exe`,
   no version in the name). Update `DESKTOP_RELEASE_TAG` + asset names in
   `lib/download-links.ts` (one place), or set the env overrides in the server environment
   and redeploy. Until then buttons keep serving v0.1.0 — they never break.

## Signing warning
Builds are unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`). Windows
SmartScreen and macOS Gatekeeper will warn "unidentified developer".
Fix later with a Windows code-signing certificate and Apple Developer ID
+ notarisation secrets in the workflow.

## Compatibility (widest possible, Dec 2026)
Electron 33 floor: **Windows 10/11** and **macOS 11 (Big Sur) or later**.
Windows 7/8/8.1 and macOS 10.15 or older cannot run modern
Electron/Chromium at all — no build can fix that; do not claim "all
Windows". Within the supported range the next release builds everything:
Windows NSIS installer + portable, x64 **and** ARM64; one **universal**
Mac dmg + zip (Intel + Apple silicon, `minimumSystemVersion 11.0`);
Linux AppImage x64 + arm64. Config: `desktop/package.json`;
workflow matrix already builds all three OSes and now uploads the Mac
zip too. After publishing the new release, do the one-line switch in
`lib/download-links.ts` (tag + asset names listed there) — until then
buttons keep serving the verified v0.1.0 files.
