// The browser's own look: a themed new-tab page (agent buddy, speech bubble, big clock in the person's time zone) and the Chrome
// theme colour. The page is a tiny static site served from 127.0.0.1:8765 inside the sandbox; Chrome is pointed to it by policy.
import { NEWTAB_AVATAR_CSS, NEWTAB_HTML } from "./browser-newtab-html";

export const NEWTAB_URL = "http://127.0.0.1:8765/";

/** Chrome managed policy: theme, new tab page, no sign-in nags, extensions, download folder. Same content as e2b-template/chrome-policy.json. */
export const CHROME_POLICY = {
  ExtensionInstallForcelist: ["ddkjiahejlhfcafbddmgiahcphecmpfh;https://clients2.google.com/service/update2/crx"],
  DownloadDirectory: "/home/user/Downloads",
  PromptForDownloadLocation: false,
  DefaultBrowserSettingEnabled: false,
  MetricsReportingEnabled: false,
  PasswordManagerEnabled: true,
  NewTabPageLocation: NEWTAB_URL,
  HomepageLocation: NEWTAB_URL,
  HomepageIsNewTabPage: true,
  RestoreOnStartup: 5,
  BrowserThemeColor: "#FFD9CC",
  BrowserSignin: 0,
  SyncDisabled: true,
  BookmarkBarEnabled: false,
  PromotionalTabsEnabled: false,
  TranslateEnabled: false,
};

const newtabHtml = () => NEWTAB_HTML;

export type NewTabConfig = { name?: string; hex?: string; tz?: string; lang?: string; svg?: string };

/** The buddy picture comes from the person's own browser (the same component as in the chat). Keep only plain drawing markup. */
export function cleanBuddySvg(raw: unknown): string {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 60_000 || !/^<(div|svg)[\s>]/i.test(s) || !/<svg[\s>]/i.test(s)) return "";
  s = s.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<(iframe|object|embed|link|meta|foreignObject)[\s\S]*?(<\/\1>|\/>)/gi, "");
  // the buddy pictures live on the app, the sandbox page is served from somewhere else
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
  if (/^https?:\/\/[^\s"'<>]+$/.test(origin)) s = s.replace(/href="\/buddies\//g, `href="${origin}/buddies/`);
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/javascript:/gi, "");
  return s;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/**
 * Bash that (re)writes the new-tab page, the Chrome policy and starts the little web server. Safe to run again and again.
 * config.js is only rewritten when a config is given (a first start with no config keeps whatever is there, or an empty default).
 */
export function newtabSetupScript(cfg?: NewTabConfig): string {
  const conf = cfg
    ? `window.VENUS=${JSON.stringify({
        name: String(cfg.name ?? "").slice(0, 40),
        hex: /^#[0-9a-fA-F]{6}$/.test(cfg.hex ?? "") ? cfg.hex : "",
        tz: String(cfg.tz ?? "").slice(0, 60),
        lang: String(cfg.lang ?? "").slice(0, 20),
        svg: cleanBuddySvg(cfg.svg),
      }).replace(/</g, "\\u003c")};`
    : "";
  // Atomic temp+rename writes: the little web server serves these files while overlapping
  // ensure calls rewrite them, and a truncated index.html/config.js broke the new-tab page.
  const atomic = (content: string, dest: string) =>
    `T=$(mktemp /tmp/venus-newtab.XXXXXX) && echo ${b64(content)} | base64 -d > "$T" && mv -f "$T" ${dest}`;
  return [
    "mkdir -p /home/user/venus-newtab",
    atomic(newtabHtml(), "/home/user/venus-newtab/index.html"),
    atomic(NEWTAB_AVATAR_CSS, "/home/user/venus-newtab/avatar.css"),
    conf
      ? atomic(conf, "/home/user/venus-newtab/config.js")
      : "[ -f /home/user/venus-newtab/config.js ] || echo 'window.VENUS={};' > /home/user/venus-newtab/config.js",
    `sudo mkdir -p /etc/opt/chrome/policies/managed && T=$(mktemp /tmp/venus-policy.XXXXXX) && echo ${b64(JSON.stringify(CHROME_POLICY))} | base64 -d > "$T" && sudo mv -f "$T" /etc/opt/chrome/policies/managed/venus.json`,
  ].join("\n");
}

/** One line, used inside the watchdog loop: keeps the new-tab web server alive. */
export const NEWTAB_SERVER_CMD =
  'pgrep -f "http.server 8765" >/dev/null 2>&1 || { (cd /home/user/venus-newtab && setsid nohup python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 < /dev/null &); sleep 1; }';
