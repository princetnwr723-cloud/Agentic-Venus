// Connected-tools awareness: every run starts knowing EXACTLY which apps the owner has
// connected (real state, never guessed), what each one can do, and which important apps
// are NOT connected. Compact on purpose: the fast light payload must stay light.
// PURE (tested with node --test), no network, no state.

export type ConnectedStatus = "ready" | "waiting" | "signed-in" | "broken";
export type ConnectedApp = { slug: string; status: ConnectedStatus; tools?: number };

/** Label + the 2-4 main jobs, for the apps owners connect most. Unknown apps still list by name. */
const APP_INFO: Record<string, { label: string; can: string; keys: RegExp }> = {
  gmail: { label: "Gmail", can: "read/search inbox, send, reply, drafts", keys: /inbox|email|mail|gmail/ },
  outlook: { label: "Outlook", can: "read/search inbox, send, reply", keys: /inbox|email|mail|outlook/ },
  googlecalendar: { label: "Google Calendar", can: "see/create/change events and meetings", keys: /calendar|meeting|event|schedule|appointment/ },
  calendly: { label: "Calendly", can: "see bookings and event types", keys: /calendar|booking|meeting/ },
  googlesheets: { label: "Google Sheets", can: "read/append/update spreadsheet rows", keys: /sheet|spreadsheet|excel|rows/ },
  googledrive: { label: "Google Drive", can: "find/read/upload files", keys: /drive|file|document|folder/ },
  github: { label: "GitHub", can: "repos, issues, pull requests, code", keys: /github|repo|code|issue|pull request|\bpr\b/ },
  slack: { label: "Slack", can: "read/search channels, send messages", keys: /slack|channel|team message/ },
  notion: { label: "Notion", can: "search/read/create pages and databases", keys: /notion|page|notes|database/ },
  hubspot: { label: "HubSpot", can: "contacts, deals, CRM notes", keys: /hubspot|crm|lead|deal|contact/ },
  stripe: { label: "Stripe", can: "payments, customers, invoices, refunds", keys: /stripe|payment|invoice|refund|customer/ },
  linear: { label: "Linear", can: "issues and projects", keys: /linear|issue|ticket/ },
  whatsapp: { label: "WhatsApp", can: "send/read messages", keys: /whatsapp|message/ },
  telegram: { label: "Telegram", can: "send/read messages", keys: /telegram|message/ },
  discord: { label: "Discord", can: "read/send channel messages", keys: /discord|channel/ },
  youtube: { label: "YouTube", can: "channel, videos, comments", keys: /youtube|video|channel|subscriber/ },
  twitter: { label: "X (Twitter)", can: "posts, replies, DMs", keys: /tweet|twitter|\bx\b|post/ },
  instagram: { label: "Instagram", can: "posts, comments, DMs", keys: /instagram|reel|post/ },
  linkedin: { label: "LinkedIn", can: "posts, profile, messages", keys: /linkedin|post/ },
  shopify: { label: "Shopify", can: "products, orders, customers", keys: /shopify|order|product|store/ },
  airtable: { label: "Airtable", can: "read/add/update records", keys: /airtable|record|table/ },
  trello: { label: "Trello", can: "boards, lists, cards", keys: /trello|board|card/ },
  zoom: { label: "Zoom", can: "meeting records (joining a call is meeting.join)", keys: /zoom|meeting/ },
};

/** Important apps the agent should know are missing, so it asks to connect instead of wandering. */
export const IMPORTANT_APPS = ["gmail", "googlecalendar", "googlesheets", "googledrive", "github", "slack", "notion", "hubspot", "stripe"];

export const appLabel = (slug: string): string =>
  APP_INFO[slug]?.label ?? slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const canOf = (slug: string): string => APP_INFO[slug]?.can ?? "its tools via composio.search";

/** Role/task relevance: an Inbox Manager sees Gmail first, an accountant sees Sheets/Stripe first. */
function relevance(slug: string, hay: string): number {
  const info = APP_INFO[slug];
  if (!info || !hay) return 0;
  return info.keys.test(hay) ? 10 : 0;
}

export type ConnectedInput = {
  apps: ConnectedApp[];
  /** Non-Composio connections in this chat, already labelled (e.g. "Google (Gmail, Calendar, Sheets, Drive)"). */
  other?: string[];
  /** Built-in abilities that need no connection, already labelled. */
  builtin?: string[];
  /** Coworker role + name, for ordering. */
  role?: string;
  /** The current task, for ordering. */
  task?: string;
};

/**
 * The compact block that goes into every run's system prompt (new chat, new coworker,
 * Main chat, mission, channel): connected first, waiting/broken named, important
 * missing apps named, and the connected-first rule. Real state only: an app is listed
 * as connected only when the caller verified it (signed in / tools loaded).
 */
export function formatConnectedTools(input: ConnectedInput): string {
  const hay = `${input.role ?? ""} ${input.task ?? ""}`.toLowerCase();
  const bySlug = new Map<string, ConnectedApp>();
  for (const a of input.apps) {
    const slug = String(a.slug ?? "").toLowerCase();
    if (!slug) continue;
    const prev = bySlug.get(slug);
    // ready beats waiting beats signed-in beats broken: never downgrade a verified state
    const rank: Record<ConnectedStatus, number> = { ready: 3, waiting: 2, "signed-in": 1, broken: 0 };
    if (!prev || rank[a.status] > rank[prev.status]) bySlug.set(slug, { ...a, slug });
  }
  const apps = [...bySlug.values()].sort((a, b) => relevance(b.slug, hay) - relevance(a.slug, hay) || a.slug.localeCompare(b.slug));
  const ready = apps.filter((a) => a.status === "ready");
  const signedIn = apps.filter((a) => a.status === "signed-in");
  const waiting = apps.filter((a) => a.status === "waiting");
  const broken = apps.filter((a) => a.status === "broken");
  const known = new Set(apps.map((a) => a.slug));
  const missing = IMPORTANT_APPS.filter((s) => !known.has(s));

  const lines: string[] = ["YOUR CONNECTED TOOLS (real state, checked just now — this is what YOU can use):"];
  if (ready.length) {
    lines.push("Connected and ready to use:");
    for (const a of ready) lines.push(`- ${appLabel(a.slug)}: ${canOf(a.slug)}${a.tools ? ` (${a.tools} tools, find any with composio.search {"app":"${a.slug}"})` : ""}`);
  } else lines.push("Connected and ready to use: no app yet.");
  for (const o of input.other ?? []) lines.push(`- ${o} (connected in this chat)`);
  if (signedIn.length)
    lines.push(`Signed in by the owner but not switched on for this chat yet: ${signedIn.map((a) => appLabel(a.slug)).join(", ")}. Switch one on instantly by CALLING the composio.connect tool (never write it as text/code) (no sign-in needed), then use it. Do this yourself, never ask the owner.`);
  if (waiting.length)
    lines.push(`Switched on but NOT signed in yet: ${waiting.map((a) => appLabel(a.slug)).join(", ")}. CALL the composio.connect tool for it (never write it as text/code) so the owner gets a Connect button; do not pretend it works, and never claim the button exists before the tool result says so.`);
  if (broken.length)
    lines.push(`Saved login cannot be read (owner must press Reconnect in Connectors): ${broken.map((a) => appLabel(a.slug)).join(", ")}.`);
  if (input.builtin?.length) lines.push(`Always available, no connection needed: ${input.builtin.join(", ")}.`);
  if (missing.length)
    lines.push(`Not connected: ${missing.map(appLabel).join(", ")}. Need one: CALL the composio.connect tool (never write it as text/code), owner presses Connect. Never say "no tool for this" — ~2,500 app tools are reachable via Composio.`);
  lines.push(
    "CONNECTED FIRST: a job that matches a connected app uses that app's tool FIRST (email+Gmail, calendar+Calendar, sheet+Sheets). Never open that app's website in the browser when its tool can do it; only on failure use another route (composio.search, then web.search/browser.run).",
    "Owner asks what is connected: answer from THIS list exactly. Never invent a connection or call a connected app missing.",
  );
  return lines.join("\n");
}
