// Server-only half of the coworker tool gate (the rules themselves are in lib/coworker-gate.ts).
import { getAdminDb } from "@/lib/firebase-admin";
import { universalApps } from "@/lib/composio-store";
import { RequestError } from "@/lib/request";
import { gateMessage, missingTools } from "@/lib/coworker-gate";

/** What a chat needs and what is still missing. Apps the owner switched on for ALL chats (Composio "universal") count as connected. */
export async function gateState(uid: string, chatId: string): Promise<{ requires: string[]; missing: string[]; name: string }> {
  const snap = await getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId).get();
  const d = (snap.data() ?? {}) as { requires?: unknown; connectors?: Record<string, unknown>; agentName?: string };
  const requires = Array.isArray(d.requires) ? (d.requires as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 8) : [];
  if (!requires.length) return { requires, missing: [], name: d.agentName ?? "" };
  const connected: Record<string, unknown> = { ...(d.connectors ?? {}) };
  try { for (const app of await universalApps(uid)) connected[`composio:${app}`] = "1"; } catch { /* the chat's own apps still count */ }
  return { requires, missing: missingTools(requires, connected), name: d.agentName ?? "" };
}

/** Throws (HTTP 409) with the "connect these apps first" message when a coworker's required apps are not all connected. */
export async function assertTools(uid: string, chatId: string): Promise<void> {
  if (!chatId || !/^[A-Za-z0-9_-]{4,160}$/.test(chatId)) return;
  const g = await gateState(uid, chatId);
  if (g.missing.length) throw new RequestError(gateMessage(g.name, g.missing), 409);
}
