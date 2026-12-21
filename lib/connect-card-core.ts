// Connect cards, defensively: a lite model sometimes WRITES `composio.connect({"app":"gmail"})`
// as text (even in a code block) instead of calling the tool. The owner must never see that raw
// code: every such pattern, in a new reply or an old saved message, becomes a real Connect card
// and the code is stripped from the visible text. Pure + tested; rendering lives in ConnectCard.tsx.

export type ConnectCardData = { v: 1; app: string; name: string; logo: string; chatId: string };

const KNOWN: Record<string, { name: string; logo: string }> = {
  gmail: { name: "Gmail", logo: "/logos/gmail.svg" },
  github: { name: "GitHub", logo: "/logos/github.svg" },
  slack: { name: "Slack", logo: "/logos/slack.svg" },
  notion: { name: "Notion", logo: "/logos/notion.svg" },
  googlecalendar: { name: "Google Calendar", logo: "/logos/googlecalendar.svg" },
  googlesheets: { name: "Google Sheets", logo: "/logos/googlesheets.svg" },
  googledrive: { name: "Google Drive", logo: "" },
  firecrawl: { name: "Firecrawl", logo: "" },
  hubspot: { name: "HubSpot", logo: "" },
  stripe: { name: "Stripe", logo: "" },
  youtube: { name: "YouTube", logo: "" },
  twitter: { name: "X (Twitter)", logo: "" },
  linkedin: { name: "LinkedIn", logo: "" },
  instagram: { name: "Instagram", logo: "" },
  facebook: { name: "Facebook", logo: "" },
  whatsapp: { name: "WhatsApp", logo: "" },
  telegram: { name: "Telegram", logo: "" },
  discord: { name: "Discord", logo: "" },
  zoom: { name: "Zoom", logo: "" },
  outlook: { name: "Outlook", logo: "" },
  shopify: { name: "Shopify", logo: "" },
};

/** "google-sheets" / "Google Sheets" / "google_sheets" -> one slug the connect flow understands. */
export function appSlug(raw: string): string {
  const s = String(raw ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  const alias: Record<string, string> = {
    googlemail: "gmail", gcalendar: "googlecalendar", calendar: "googlecalendar",
    sheets: "googlesheets", spreadsheet: "googlesheets", drive: "googledrive",
    x: "twitter",
  };
  return alias[s] ?? s;
}

export function appDisplay(slug: string): { name: string; logo: string } {
  const known = KNOWN[slug];
  if (known) return known;
  const name = slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) || "App";
  return { name, logo: "" }; // AppLogo falls back to Composio's logo service by slug, then a letter tile
}

const cardFor = (rawApp: string, chatId: string, name?: string, logo?: string): ConnectCardData | null => {
  const app = appSlug(rawApp);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(app)) return null;
  const d = appDisplay(app);
  let safeLogo = d.logo;
  if (logo && /^\/logos\/[a-z0-9_-]+\.svg$/i.test(logo)) safeLogo = logo;
  else if (logo) {
    try { const u = new URL(logo); if (u.protocol === "https:" && /(^|\.)composio\.dev$/.test(u.hostname)) safeLogo = u.toString(); } catch { /* keep local/empty */ }
  }
  return { v: 1, app, name: (name && name.length <= 80 ? name : d.name), logo: safeLogo, chatId };
};

/**
 * Pull every connect-card pattern out of assistant text.
 * Handles: ```composio {json}``` blocks anywhere, composio.connect({...}) / composio.connect {...}
 * inline or in any code fence, single or double quotes, {"app":...} or {"name":...}.
 * Returns cleaned text (raw code gone) + deduped cards in order.
 */
export function extractConnectCards(text: string, chatId: string): { text: string; cards: ConnectCardData[] } {
  const found: Array<{ at: number; card: ConnectCardData }> = [];
  const seen = new Set<string>();
  const add = (at: number, rawApp: unknown, name?: unknown, logo?: unknown) => {
    if (typeof rawApp !== "string" || !rawApp.trim()) return;
    const card = cardFor(rawApp, chatId, typeof name === "string" ? name : undefined, typeof logo === "string" ? logo : undefined);
    if (card && !seen.has(card.app)) { seen.add(card.app); found.push({ at, card }); }
  };
  let out = String(text ?? "");

  // 1) proper server blocks, anywhere in the message (not only when the whole message is one)
  out = out.replace(/```composio\s*\n?([\s\S]*?)```/gi, (m, body: string, offset: number) => {
    try { const j = JSON.parse(body.trim()); add(offset, j?.app ?? j?.name, j?.name, j?.logo); } catch { /* malformed block: still strip it, never show raw JSON */ }
    return "\n";
  });

  // 2) the model wrote the call as text: composio.connect({"app": "gmail"}) and friends
  out = out.replace(/composio\s*\.\s*connect\s*\(?\s*\{([^{}]*)\}\s*\)?/gi, (_m, inner: string, offset: number) => {
    const m = /["']?(?:app|name|toolkit|service)["']?\s*[:=]\s*["']([^"']+)["']/i.exec(inner);
    if (m) add(offset, m[1]);
    return "\n";
  });
  // composio.connect("gmail") / composio.connect('gmail')
  out = out.replace(/composio\s*\.\s*connect\s*\(\s*["']([^"']+)["']\s*\)/gi, (_m, app: string, offset: number) => { add(offset, app); return "\n"; });

  const cards = found.sort((a, b) => a.at - b.at).map((f) => f.card);
  if (!cards.length) return { text: out, cards };
  // tidy what the code left behind: empty fences, a lone "json" label, 3+ blank lines
  out = out
    .replace(/```[a-z]*\s*```/gi, "")
    .replace(/^\s*json\s*$/gim, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: out, cards };
}

/** Server side: rewrite a final answer so saved messages carry proper ```composio blocks (cards on every client). */
export function embedConnectCards(text: string, chatId: string): string {
  const { text: clean, cards } = extractConnectCards(text, chatId);
  if (!cards.length) return text;
  const blocks = cards.map((c) => "```composio\n" + JSON.stringify(c) + "\n```").join("\n\n");
  return clean ? `${clean}\n\n${blocks}` : blocks;
}
