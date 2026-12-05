/** "mcp.canva.com" -> "canva.com". Pure, so the browser (logos in the Connectors window) and the server share it. */
export function brandDomain(host: string): string {
  const labels = host.toLowerCase().split(".").filter(Boolean);
  while (labels.length > 2 && ["mcp", "api", "www", "app", "auth", "login", "accounts", "id", "sso", "open", "docs", "mcp-server"].includes(labels[0])) labels.shift();
  if (labels.length >= 3 && labels[labels.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(labels[labels.length - 2])) return labels.slice(-3).join(".");
  return labels.slice(-2).join(".");
}

/** Brand-logo slug on cdn.simpleicons.org for a site. Pure, so every logo in the Connectors window shares it. Unknown slugs 404 and the logo falls back to the site's own icon. */
const SLUG_OVERRIDE: Record<string, string> = {
  "x.com": "x", "twitter.com": "x", "facebook.com": "meta", "instagram.com": "instagram", "fb.com": "meta",
  "googleapis.com": "google", "google.com": "google", "gmail.com": "gmail", "youtube.com": "youtube",
  "microsoft.com": "microsoft", "live.com": "microsoft", "office.com": "microsoft", "microsoftonline.com": "microsoft",
  "atlassian.com": "atlassian", "atlassian.net": "atlassian", "myshopify.com": "shopify", "hubapi.com": "hubspot",
  "dropboxapi.com": "dropbox", "notion.so": "notion", "notion.com": "notion", "t.me": "telegram", "api.slack.com": "slack",
};
export function brandSlug(domain: string): string {
  const d = domain.toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  if (SLUG_OVERRIDE[d]) return SLUG_OVERRIDE[d];
  return (d.split(".")[0] || "").replace(/[^a-z0-9]/g, "");
}

/** Logo for every card in the "Apps" tab. `domain` is the brand's site (also the fallback icon), `slug` overrides the brand-logo name. */
export type LogoSpec = { domain: string; slug?: string };
export const PROVIDER_LOGO: Record<string, LogoSpec[]> = {
  // built-in OAuth apps
  google: [{ domain: "google.com" }], microsoft: [{ domain: "microsoft.com" }], slack: [{ domain: "slack.com" }],
  github_oauth: [{ domain: "github.com" }], notion_oauth: [{ domain: "notion.so", slug: "notion" }], linear: [{ domain: "linear.app" }],
  dropbox: [{ domain: "dropbox.com" }], hubspot: [{ domain: "hubspot.com" }], asana: [{ domain: "asana.com" }], zoom: [{ domain: "zoom.us", slug: "zoom" }],
  figma: [{ domain: "figma.com" }], webflow: [{ domain: "webflow.com" }], shopify: [{ domain: "shopify.com" }], canva: [{ domain: "canva.com" }],
  youtube: [{ domain: "youtube.com" }], x: [{ domain: "x.com", slug: "x" }], linkedin: [{ domain: "linkedin.com" }],
  meta: [{ domain: "facebook.com", slug: "meta" }, { domain: "instagram.com" }], threads: [{ domain: "threads.net", slug: "threads" }],
  tiktok: [{ domain: "tiktok.com" }], pinterest: [{ domain: "pinterest.com" }], reddit: [{ domain: "reddit.com" }],
  // key / token apps (the plugin cards)
  github: [{ domain: "github.com" }], notion: [{ domain: "notion.so", slug: "notion" }], telegram: [{ domain: "telegram.org", slug: "telegram" }],
  whatsapp: [{ domain: "whatsapp.com" }], sms: [{ domain: "twilio.com" }], slackbot: [{ domain: "slack.com" }], email: [{ domain: "resend.com" }],
  webhook: [{ domain: "slack.com" }, { domain: "discord.com" }], vercel: [{ domain: "vercel.com" }],
  smtp: [{ domain: "gmail.com" }, { domain: "outlook.com", slug: "microsoftoutlook" }],
};
