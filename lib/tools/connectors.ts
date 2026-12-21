import { getAdminDb } from "@/lib/firebase-admin";
import { isPlaceholder, resolveValue, vaultPut } from "@/lib/vault";
import { accountsOf, composioConfigured, isSlug } from "@/lib/composio";
import { disabledApps, universalApps } from "@/lib/composio-store";
import type { ToolCtx } from "./types";

/**
 * Opens every saved connector on its own. One connector whose secret cannot be read
 * (for example after the server key changed) no longer breaks all the others:
 * it is reported in `broken` so the UI can say "reconnect".
 *
 * Composio apps: this chat's own + universal + every app the owner is actually SIGNED IN
 * to. That last part is what makes a brand-new chat/coworker know its connected tools
 * from the first message (the owner connected Gmail once; every worker can use it).
 * An app the owner explicitly turned off (all chats, or this chat) stays off.
 */
export async function resolveConnectorsSafe(uid: string, stored: Record<string, string>): Promise<{ connectors: Record<string, string>; broken: string[] }> {
  const connectors: Record<string, string> = {};
  const broken: string[] = [];
  for (const [k, v] of Object.entries(stored)) {
    if (typeof v !== "string") continue;
    if (!isPlaceholder(v)) { connectors[k] = v; continue; }
    try { connectors[k] = await resolveValue(uid, v); } catch { broken.push(k); }
  }
  try {
    const [universal, disabled, signedIn] = await Promise.all([
      universalApps(uid).catch(() => [] as string[]),
      disabledApps(uid).catch(() => [] as string[]),
      composioConfigured()
        ? Promise.race([accountsOf(uid), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("slow")), 8_000))])
            .then((acc) => acc.filter((a) => a.status === "ACTIVE").map((a) => a.toolkit)).catch(() => [] as string[])
        : Promise.resolve([] as string[]),
    ]);
    const off = new Set(disabled);
    for (const app of [...universal, ...signedIn]) {
      if (!isSlug(app) || off.has(app) || stored[`composio-off:${app}`]) continue;
      if (!connectors[`composio:${app}`]) connectors[`composio:${app}`] = "1";
    }
    // an app switched on explicitly for THIS chat wins over a global off
    for (const k of Object.keys(stored)) {
      if (k.startsWith("composio:") && stored[k] && !connectors[k]) connectors[k] = stored[k];
    }
  } catch { /* the chat's own apps still work */ }
  return { connectors, broken };
}

/** The name a connector gets inside the encrypted vault (the Connectors window uses the same rule). */
export const vaultNameFor = (chatId: string, key: string) => `conn.${chatId.toLowerCase()}.${key.toLowerCase().replace(/[^a-z0-9:]+/g, "_")}`;

/** Lets a tool save something for this chat (token refresh, the agent's inbox login, a connector the owner asked for in the chat) into the encrypted vault. */
export function makeCtx(uid: string, chatId: string, site?: { baseUrl?: string; origin?: string; model?: { provider: string; model: string }; vision?: ToolCtx["vision"] }): ToolCtx {
  const chatRef = getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);
  return {
    uid, chatId,
    baseUrl: site?.baseUrl, origin: site?.origin, model: site?.model, vision: site?.vision,
    save: async (key, value) => {
      const ph = await vaultPut(uid, vaultNameFor(chatId, key), value);
      await chatRef.update({ [`connectors.${key}`]: ph });
    },
  };
}
