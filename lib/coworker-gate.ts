// Coworker tool gate (pure, safe in the browser, on the server and in tests).
//
// A coworker from the Marketplace can list the apps it is trained on ("requires": ["google"], ["hubspot", "slack"] ...).
// It does NOT start any work until every one of those apps is connected for its chat. Until then it answers with one
// short message that says exactly what to connect. The check lives on the server (lib/coworker-gate-server.ts),
// so editing the page in the browser cannot skip it.

/** Extra connector keys that count as "this app is connected" besides `oauth:<id>`. Composio apps are stored as `composio:<app>`. */
const EXTRA_KEYS: Record<string, string[]> = {
  google: ["composio:gmail", "composio:googlecalendar", "composio:googlesheets", "composio:googledrive", "composio:googledocs"],
  microsoft: ["composio:outlook", "composio:one_drive", "composio:microsoft_teams"],
  slack: ["composio:slack"],
  github_oauth: ["github", "oauth:github", "composio:github"],
  notion_oauth: ["notion", "composio:notion"],
  linear: ["composio:linear"],
  dropbox: ["composio:dropbox"],
  hubspot: ["composio:hubspot"],
  asana: ["composio:asana"],
  zoom: ["composio:zoom"],
  figma: ["composio:figma"],
  webflow: ["composio:webflow"],
  shopify: ["composio:shopify"],
  canva: ["composio:canva"],
  youtube: ["composio:youtube"],
  x: ["composio:twitter"],
  linkedin: ["composio:linkedin"],
  meta: ["composio:facebook", "composio:instagram"],
  reddit: ["composio:reddit"],
  pinterest: ["composio:pinterest"],
};

export const keysFor = (id: string): string[] => [`oauth:${id}`, ...(EXTRA_KEYS[id] ?? [])];

/** "google|microsoft" = either one is enough (for a coworker that works with Gmail OR Outlook). */
export const altsOf = (req: string): string[] => req.split("|").map((x) => x.trim()).filter(Boolean);

/** The required apps that are NOT connected yet. `connected` is the chat's connectors map (a value of "" or null means not connected). */
export function missingTools(requires: readonly string[] | undefined | null, connected: Record<string, unknown> | undefined | null): string[] {
  const c = connected ?? {};
  const on = (k: string) => Boolean(c[k]);
  return (requires ?? []).filter((req) => !altsOf(req).some((id) => keysFor(id).some(on)));
}

const LABEL: Record<string, string> = {
  google: "Google (Gmail, Calendar, Sheets)", microsoft: "Microsoft 365", slack: "Slack", github_oauth: "GitHub", notion_oauth: "Notion",
  linear: "Linear", dropbox: "Dropbox", hubspot: "HubSpot", asana: "Asana", zoom: "Zoom", figma: "Figma", webflow: "Webflow", shopify: "Shopify",
  canva: "Canva", youtube: "YouTube", x: "X (Twitter)", linkedin: "LinkedIn", meta: "Facebook + Instagram", threads: "Threads", tiktok: "TikTok",
  pinterest: "Pinterest", reddit: "Reddit",
};
export const toolLabel = (id: string): string => { const a = altsOf(id).map((x) => LABEL[x] ?? x); return a.length > 1 ? `either ${a.join(" or ")}` : a[0] ?? id; };

/** The one message the coworker shows instead of working. */
export function gateMessage(name: string | undefined, missing: string[]): string {
  const who = (name || "This coworker").trim();
  const list = missing.map(toolLabel);
  const text = list.length <= 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `${who} is trained on ${text} and starts working only after ${list.length === 1 ? "it is" : "they are"} connected. Open Connectors in this chat, connect ${list.length === 1 ? "it" : "them"}, then send your message again.`;
}
