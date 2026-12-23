// Which logo and which colour belong to a tool or an app, so a reply can show "Firecrawl → 3 pricing pages crawled"
// with Firecrawl's own logo. Pure code (no imports): used in the browser, on the server and in tests.
//
// Safety: a logo is only ever loaded from a fixed host (Composio's logo service by app slug, or the favicon service for a
// domain that is written HERE in this file). A model or a web page can never choose a domain or a URL for a logo.

export type BrandIcon = "globe" | "file" | "mail" | "map" | "image" | "code" | "calendar" | "message" | "video" | "phone" | "search" | "wrench" | "sparkles";

export type Brand = {
  /** the name shown in the chip ("Firecrawl") */
  label: string;
  /** Composio logo slug (https://logos.composio.dev/api/<slug>) */
  slug?: string;
  /** fixed domain for the favicon fallback */
  domain?: string;
  /** brand colour, used for the letter tile when no logo loads */
  color: string;
  /** a built-in tool without a brand: shown as an icon instead of a logo */
  icon?: BrandIcon;
};

type Row = [aliases: string, label: string, slug: string, domain: string, color: string];

// aliases = lower-case words separated by spaces; any of them in a tool / app name picks the row
const ROWS: Row[] = [
  ["firecrawl", "Firecrawl", "firecrawl", "firecrawl.dev", "#F26B1D"],
  ["producthunt product_hunt product-hunt", "Product Hunt", "producthunt", "producthunt.com", "#DA552F"],
  ["semrush", "Semrush", "semrush", "semrush.com", "#FF642D"],
  ["hackernews hacker_news hacker-news ycombinator", "Hacker News", "hackernews", "news.ycombinator.com", "#FF6600"],
  ["ahrefs", "Ahrefs", "ahrefs", "ahrefs.com", "#2F6BFF"],
  ["similarweb", "Similarweb", "similarweb", "similarweb.com", "#092540"],
  ["gmail", "Gmail", "gmail", "gmail.com", "#EA4335"],
  ["googlecalendar google_calendar googlecalendar", "Google Calendar", "googlecalendar", "calendar.google.com", "#4285F4"],
  ["googlesheets google_sheets sheets", "Google Sheets", "googlesheets", "sheets.google.com", "#0F9D58"],
  ["googledrive google_drive drive", "Google Drive", "googledrive", "drive.google.com", "#1FA463"],
  ["googledocs google_docs", "Google Docs", "googledocs", "docs.google.com", "#4285F4"],
  ["googlemeet google_meet", "Google Meet", "googlemeet", "meet.google.com", "#00897B"],
  ["outlook", "Outlook", "outlook", "outlook.com", "#0A64C8"],
  ["microsoft office365 office_365", "Microsoft 365", "microsoft_teams", "microsoft.com", "#0078D4"],
  ["slack slackbot", "Slack", "slack", "slack.com", "#4A154B"],
  ["discord", "Discord", "discord", "discord.com", "#5865F2"],
  ["telegram", "Telegram", "telegram", "telegram.org", "#27A7E7"],
  ["whatsapp", "WhatsApp", "whatsapp", "whatsapp.com", "#25D366"],
  ["twilio sms", "Twilio", "twilio", "twilio.com", "#F22F46"],
  ["notion", "Notion", "notion", "notion.so", "#2B2B2B"],
  ["github github_oauth", "GitHub", "github", "github.com", "#24292F"],
  ["gitlab", "GitLab", "gitlab", "gitlab.com", "#FC6D26"],
  ["linear", "Linear", "linear", "linear.app", "#5E6AD2"],
  ["jira", "Jira", "jira", "atlassian.com", "#0052CC"],
  ["asana", "Asana", "asana", "asana.com", "#F06A6A"],
  ["trello", "Trello", "trello", "trello.com", "#0079BF"],
  ["airtable", "Airtable", "airtable", "airtable.com", "#18BFFF"],
  ["hubspot", "HubSpot", "hubspot", "hubspot.com", "#FF7A59"],
  ["salesforce", "Salesforce", "salesforce", "salesforce.com", "#00A1E0"],
  ["pipedrive", "Pipedrive", "pipedrive", "pipedrive.com", "#1A1A1A"],
  ["zendesk", "Zendesk", "zendesk", "zendesk.com", "#03363D"],
  ["intercom", "Intercom", "intercom", "intercom.com", "#1F8DED"],
  ["mailchimp", "Mailchimp", "mailchimp", "mailchimp.com", "#FFB300"],
  ["stripe", "Stripe", "stripe", "stripe.com", "#635BFF"],
  ["paypal", "PayPal", "paypal", "paypal.com", "#003087"],
  ["razorpay", "Razorpay", "razorpay", "razorpay.com", "#2D6BF4"],
  ["shopify", "Shopify", "shopify", "shopify.com", "#7AB55C"],
  ["quickbooks", "QuickBooks", "quickbooks", "quickbooks.intuit.com", "#2CA01C"],
  ["zapier", "Zapier", "zapier", "zapier.com", "#FF4F00"],
  ["figma", "Figma", "figma", "figma.com", "#F24E1E"],
  ["canva", "Canva", "canva", "canva.com", "#00C4CC"],
  ["dropbox", "Dropbox", "dropbox", "dropbox.com", "#0061FF"],
  ["calendly", "Calendly", "calendly", "calendly.com", "#006BFF"],
  ["zoom", "Zoom", "zoom", "zoom.us", "#2D8CFF"],
  ["linkedin", "LinkedIn", "linkedin", "linkedin.com", "#0A66C2"],
  ["twitter x oauth_x", "X", "twitter", "x.com", "#111111"],
  ["youtube", "YouTube", "youtube", "youtube.com", "#FF0000"],
  ["reddit", "Reddit", "reddit", "reddit.com", "#FF4500"],
  ["instagram", "Instagram", "instagram", "instagram.com", "#E4405F"],
  ["facebook meta", "Facebook", "facebook", "facebook.com", "#1877F2"],
  ["tiktok", "TikTok", "tiktok", "tiktok.com", "#111111"],
  ["pinterest", "Pinterest", "pinterest", "pinterest.com", "#E60023"],
  ["threads", "Threads", "threads", "threads.net", "#111111"],
  ["openai chatgpt", "OpenAI", "openai", "openai.com", "#10A37F"],
  ["anthropic claude", "Claude", "anthropic", "claude.ai", "#D97757"],
  ["gemini google_gemini", "Gemini", "gemini", "gemini.google.com", "#4796E3"],
  ["grok xai", "xAI (Grok)", "xai", "x.ai", "#111111"],
  ["openrouter", "OpenRouter", "openrouter", "openrouter.ai", "#6566F1"],
  ["mistral", "Mistral", "mistral", "mistral.ai", "#FF7000"],
  ["cohere", "Cohere", "cohere", "cohere.com", "#39594D"],
  ["perplexity", "Perplexity", "perplexity", "perplexity.ai", "#20808D"],
  ["groq", "Groq", "groq", "groq.com", "#F55036"],
  ["deepseek", "DeepSeek", "deepseek", "deepseek.com", "#4D6BFE"],
  ["e2b", "E2B", "e2b", "e2b.dev", "#FF8800"],
  ["opencode", "OpenCode", "opencode", "opencode.ai", "#201D1D"],
  ["supabase", "Supabase", "supabase", "supabase.com", "#3ECF8E"],
  ["vercel", "Vercel", "vercel", "vercel.com", "#111111"],
  ["wikipedia", "Wikipedia", "wikipedia", "wikipedia.org", "#4B4B4B"],
];

// Built-in tools of the agent that have no brand: a clear icon and a plain name.
type Built = [test: RegExp, label: string, icon: BrandIcon, color: string];
const BUILT: Built[] = [
  [/^(web|browser|net|dns|domain|scout)[._]/i, "Web", "globe", "#3B82F6"],
  [/^(file|pdf|docx|xlsx|pptx|csv|zip|attachments)[._]/i, "Files", "file", "#F59E0B"],
  [/^(mail|email|smtp|gmail)[._]/i, "Email", "mail", "#EA4335"],
  [/^vmaps?[._]/i, "Maps", "map", "#10B981"],
  [/^image[._]/i, "Images", "image", "#EC4899"],
  [/^video[._]/i, "Video", "video", "#EF4444"],
  [/^(voice|phone|telephony)[._]/i, "Calls", "phone", "#22C55E"],
  [/^calendar[._]/i, "Calendar", "calendar", "#4285F4"],
  [/^(notify|bot|channel|messages?)[._]/i, "Messages", "message", "#6366F1"],
  [/^(repo|code|dev|reverse)[._]/i, "Code", "code", "#64748B"],
  [/^(search|leads)[._]/i, "Search", "search", "#8B5CF6"],
  [/^handoff[._]/i, "Booking links", "globe", "#D4A017"],
  [/^shop[._]/i, "Shopping", "globe", "#F97316"],
  [/^email[._]/i, "Coworker email", "mail", "#EA4335"],
];

const bySlug = new Map<string, Brand>();
const byAlias = new Map<string, Brand>();
for (const [aliases, label, slug, domain, color] of ROWS) {
  const b: Brand = { label, slug, domain, color };
  bySlug.set(slug, b);
  for (const a of aliases.split(" ")) byAlias.set(a, b);
}

const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9_ .:-]/g, "");

/** "firecrawl", "Product Hunt", "product-hunt" ... → the brand, or null. Looks at the whole name, never at part of a word. */
export function brandByName(name: string): Brand | null {
  const n = norm(name).trim();
  if (!n) return null;
  const compact = n.replace(/[\s-]+/g, "");
  return byAlias.get(n) ?? byAlias.get(compact) ?? byAlias.get(n.replace(/\s+/g, "_")) ?? bySlug.get(compact) ?? null;
}

/** The brand that a tool call belongs to: composio_<app>.TOOL, gmail.search, mcp__server__tool, composio.run with a TOOL name ... */
export function brandForTool(name: string, input?: Record<string, unknown>): Brand | null {
  const raw = String(name ?? "").replace(/__/g, ".").toLowerCase();
  if (!raw) return null;
  // composio.run {tool:"GMAIL_SEND_EMAIL"}: the first word of the tool is the app
  if (raw === "composio.run" && input && typeof input.tool === "string") {
    const app = input.tool.split("_")[0];
    return brandByName(app);
  }
  if (raw === "composio.connect" && input && typeof input.app === "string") return brandByName(input.app);
  const head = raw.replace(/^mcp\./, "").replace(/^(composio|oauth|api)_/, "").split(".")[0];
  const hit = brandByName(head);
  if (hit) return hit;
  // mcp.<server>.<tool>: the server is the brand
  const parts = raw.split(".");
  if (parts[0] === "mcp" && parts[1]) return brandByName(parts[1]);
  return null;
}

/** What to show for a tool call: its brand, or a built-in icon with a plain name, or a neutral wrench. */
export function brandOrBuiltin(name: string, input?: Record<string, unknown>): Brand {
  const b = brandForTool(name, input);
  if (b) return b;
  const n = String(name ?? "").replace(/__/g, ".");
  for (const [re, label, icon, color] of BUILT) if (re.test(n)) return { label, icon, color };
  const word = n.split(/[.:/]/).filter(Boolean)[0]?.replace(/^composio_/, "").replace(/[-_]+/g, " ").trim() ?? "";
  const label = word ? word.charAt(0).toUpperCase() + word.slice(1, 28) : "Tool";
  return { label, icon: "wrench", color: "#6B7280" };
}

/** Tools that are the agent's own bookkeeping: they never get a chip. */
export const HIDDEN_TOOL = /^(plan|tools|memory|profile|recall|skill|proactive|mission|goal|routine|brain|learn)[._]|^composio[._](search|apps)$/i;

// Logos bundled with the app (public/logos/<slug>.svg): onboarding and the landing demo must never
// depend on an outside server to look professional. Other brands still load from the fixed hosts below.
const LOCAL_LOGOS = new Set(["gmail", "googlecalendar", "googlesheets", "slack", "notion", "github", "openai", "anthropic", "gemini", "openrouter", "e2b", "xai", "mistral", "cohere", "perplexity", "groq", "deepseek", "opencode"]);

export function logoUrls(b: Brand | null): string[] {
  if (!b) return [];
  const out: string[] = [];
  if (b.slug && LOCAL_LOGOS.has(b.slug)) out.push(`/logos/${b.slug}.svg`);
  if (b.slug && /^[a-z0-9_-]{1,40}$/.test(b.slug)) out.push(`https://logos.composio.dev/api/${b.slug}`);
  if (b.domain && /^[a-z0-9.-]{3,60}$/.test(b.domain)) out.push(`https://www.google.com/s2/favicons?domain=${b.domain}&sz=128`);
  return out;
}

/** A short, honest phrase about what a tool call did. Built only from OUR words and counts: text from a web page or a tool result is never copied. */
export function stepPhrase(name: string, ok: boolean, resultText: string, count = 1): string {
  if (!ok) return "didn’t finish";
  const n = String(name ?? "").replace(/__/g, ".").toLowerCase();
  const text = String(resultText ?? "");
  const items = (text.match(/^\s*(?:\d{1,3}[.)]|[-*•])\s+\S/gm) ?? []).length;
  const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const k = count > 1 ? count : 0;
  // Plain, professional words only: no internal counts, no "calls done".
  if (/^handoff[._]/.test(n)) return "Prepared booking links";
  if (/^shop[._]/.test(n)) return "Found options to buy";
  if (/^video[._]/.test(n)) return "Made your video";
  if (/search|find|query|lookup|list/.test(n)) {
    if (/mail|gmail|email/.test(n)) return "Checked email";
    if (/image/.test(n)) return "Found photos";
    if (/vmaps/.test(n)) return "Found places";
    return "Searched the web";
  }
  if (/^file[._]|pdf|docx|xlsx|pptx|csv|zip/.test(n)) return "File ready";
  if (/read|fetch|open|crawl|scrape|browser|extract/.test(n)) return "Read the page";
  if (/send|post|reply|draft/.test(n)) return "Sent";
  if (/create|put|write|update|save/.test(n)) return "Saved";
  if (/connect/.test(n)) return "Connected";
  return "Done";
}
