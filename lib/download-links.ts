/**
 * Desktop download links — one place for every Download button.
 *
 * Verified 19 Dec 2026 against the GitHub release `desktop-v0.1.0`
 * (princetnwr723-cloud/Agentic-Venus, the current "Latest" release;
 * ios-latest is a pre-release so /releases/latest also resolves here).
 * Real assets in that release:
 *   AgenticVenus-0.1.0-win-x64.exe
 *   AgenticVenus-0.1.0-mac-arm64.dmg
 *   AgenticVenus-0.1.0-mac-x64.dmg
 *   AgenticVenus-0.1.0-linux-x86_64.AppImage
 * There is no Windows Arm or Linux Arm build — do not link to one.
 *
 * The tag is pinned on purpose: future builds use artifactName
 * "AgenticVenus-${os}-${arch}.${ext}" (desktop/package.json), so asset
 * names change with the next release. When a new desktop release is
 * published, update DESKTOP_RELEASE_TAG + asset names here (or set the
 * env overrides) — every button follows. See docs/DESKTOP_DOWNLOAD.md.
 */
export const DESKTOP_RELEASE_TAG = "desktop-v0.1.0";

/**
 * Supported systems (Electron 33 floor — Chromium dropped older OSes):
 * Windows 10/11 and macOS 11 (Big Sur) or later. Windows 7/8/8.1 and
 * macOS 10.15 or older cannot run a modern Electron app at all.
 * Next release builds (desktop/package.json): Windows NSIS + portable
 * for x64 AND ARM64, one universal Mac dmg+zip (Intel + Apple silicon),
 * Linux AppImage x64 + arm64. Asset names:
 *   AgenticVenus-win-x64.exe / AgenticVenus-win-arm64.exe
 *   AgenticVenus-win-x64-portable.exe / AgenticVenus-win-arm64-portable.exe
 *   AgenticVenus-mac-universal.dmg / AgenticVenus-mac-universal.zip
 *   AgenticVenus-linux-x64.AppImage / AgenticVenus-linux-arm64.AppImage
 * ONE-LINE SWITCH after publishing that release: set DESKTOP_RELEASE_TAG
 * to the new tag and point DOWNLOAD_LINKS at the names above (or set the
 * env overrides). Until then buttons keep serving the verified v0.1.0
 * files — they never break.
 */
export const SUPPORTED_SYSTEMS = {
  windows: "Windows 10 or 11 · Intel/AMD (x64)",
  mac: "macOS 11 or later · Intel and Apple silicon",
  linux: "Linux AppImage · x64",
  notSupported:
    "Windows 7/8 and macOS 10.15 or older are not supported — modern Electron/Chromium no longer runs on them.",
} as const;
export const DESKTOP_RELEASES_PAGE =
  "https://github.com/princetnwr723-cloud/Agentic-Venus/releases";
const BASE = `https://github.com/princetnwr723-cloud/Agentic-Venus/releases/download/${DESKTOP_RELEASE_TAG}`;

const clean = (v: string | undefined) => v?.trim() || "";

export const DOWNLOAD_LINKS = {
  windows:
    clean(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_URL) ||
    clean(process.env.NEXT_PUBLIC_VENUS_DIVE_WINDOWS_URL) ||
    `${BASE}/AgenticVenus-0.1.0-win-x64.exe`,
  macArm:
    clean(process.env.NEXT_PUBLIC_DOWNLOAD_MAC_URL) ||
    clean(process.env.NEXT_PUBLIC_VENUS_DIVE_MAC_URL) ||
    `${BASE}/AgenticVenus-0.1.0-mac-arm64.dmg`,
  macIntel: `${BASE}/AgenticVenus-0.1.0-mac-x64.dmg`,
  linux: `${BASE}/AgenticVenus-0.1.0-linux-x86_64.AppImage`,
  releases: DESKTOP_RELEASES_PAGE,
};

/** Default Mac download (Apple silicon; Intel is linked beside it). */
export const MAC_DOWNLOAD_URL = DOWNLOAD_LINKS.macArm;
export const WINDOWS_DOWNLOAD_URL = DOWNLOAD_LINKS.windows;

export type DesktopOs = "windows" | "mac" | "linux" | "other";

export function detectDesktopOs(userAgent = "", platform = ""): DesktopOs {
  const s = `${platform} ${userAgent}`.toLowerCase();
  // Phones/tablets get the download section (web app), never a desktop installer they cannot run.
  if (/iphone|ipad|ipod|android/.test(s)) return "other";
  if (/win/.test(s)) return "windows";
  if (/mac/.test(s)) return "mac";
  if (/linux|x11/.test(s)) return "linux";
  return "other";
}

/** Best direct download for a generic "Download" button; falls back to the download section. */
export function downloadUrlForOs(os: DesktopOs): string {
  if (os === "windows") return DOWNLOAD_LINKS.windows;
  if (os === "mac") return DOWNLOAD_LINKS.macArm;
  if (os === "linux") return DOWNLOAD_LINKS.linux;
  return "/#download";
}
