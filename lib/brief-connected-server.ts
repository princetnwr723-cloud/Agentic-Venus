// Server-only. What is REALLY connected for an owner: connectors of every recent chat plus Composio sign-ins (saved per owner).
// Needs no AI key, so a missing key can never turn into "nothing is connected".
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveConnectorsSafe } from "@/lib/tools/connectors";
import { accountsOf, executeTool, toolsOf } from "@/lib/composio";

export type Connected = { chatId: string; connectors: Record<string, string>; apps: string[]; known: boolean };

export async function connected(uid: string): Promise<Connected> {
  const q = await getAdminDb().collection("users").doc(uid).collection("chats").orderBy("createdAt", "desc").limit(25).get();
  const stored: Record<string, string> = {};
  for (const d of q.docs) for (const [k, v] of Object.entries((d.data().connectors ?? {}) as Record<string, unknown>)) if (typeof v === "string" && v && !stored[k]) stored[k] = v;
  const { connectors } = await resolveConnectorsSafe(uid, stored);
  let apps: string[] = [], known = true;
  try { apps = [...new Set((await accountsOf(uid, true)).filter((a) => a.status === "ACTIVE").map((a) => a.toolkit))]; }
  catch { known = !process.env.COMPOSIO_API_KEY; }
  return { chatId: q.docs[0]?.id ?? "", connectors, apps, known };
}

/** Connector keys as the suggestion list understands them, counting Composio sign-ins too. */
export function asKeys(c: Connected): Record<string, string> {
  const out = { ...c.connectors };
  const has = (a: string) => c.apps.includes(a);
  if (has("gmail") || has("googlecalendar")) out["oauth:google"] ||= "composio";
  if (has("github")) out.github ||= "composio";
  if (has("slack")) out["oauth:slack"] ||= "composio";
  if (has("telegram")) out.telegram ||= "composio";
  return out;
}

const READS: Record<string, { label: string; tools: string[]; args: () => Record<string, unknown> }> = {
  gmail: { label: "Gmail", tools: ["GMAIL_FETCH_EMAILS"], args: () => ({ query: "is:unread newer_than:2d", max_results: 8 }) },
  googlecalendar: { label: "Calendar", tools: ["GOOGLECALENDAR_EVENTS_LIST", "GOOGLECALENDAR_FIND_EVENT"], args: () => ({ calendarId: "primary", timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 36 * 3600_000).toISOString(), singleEvents: true }) },
  outlook: { label: "Outlook", tools: ["OUTLOOK_LIST_MESSAGES", "OUTLOOK_OUTLOOK_LIST_MESSAGES"], args: () => ({ top: 8 }) },
  slack: { label: "Slack", tools: ["SLACK_SEARCH_MESSAGES"], args: () => ({ query: "to:me", count: 5 }) },
  linear: { label: "Linear", tools: ["LINEAR_LIST_LINEAR_ISSUES"], args: () => ({ first: 8 }) },
  notion: { label: "Notion", tools: ["NOTION_SEARCH_NOTION_PAGE"], args: () => ({ page_size: 5 }) },
};

/** Raw text from Composio apps that the built-in readers do not cover. Failures are named, never hidden. */
export async function readApps(uid: string, c: Connected): Promise<{ digest: string; read: string[]; failed: string[] }> {
  const read: string[] = [], failed: string[] = [], parts: string[] = [];
  const native = c.connectors["oauth:google"] ? ["gmail", "googlecalendar"] : [];
  await Promise.all(c.apps.filter((a) => READS[a] && !native.includes(a)).map(async (app) => {
    const r = READS[app];
    try {
      const tools = await toolsOf(app);
      const tool = r.tools.find((t) => tools.some((x) => x.slug === t));
      const res = tool ? await executeTool(uid, app, tool, r.args()) : null;
      if (!res?.ok) { failed.push(r.label); return; }
      read.push(r.label);
      parts.push(`${r.label}: ${res.text.replace(/\s+/g, " ").slice(0, 1800)}`);
    } catch { failed.push(r.label); }
  }));
  return { digest: parts.join("\n"), read, failed };
}
