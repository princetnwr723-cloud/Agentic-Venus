// Proactive start, server side: a tool was just connected, so the teammate starts by itself.
// It switches the watcher engine on, scans the connected sources for real signals, adds the starter
// jobs for the new tool, and puts Yes / No cards in front of the owner (dashboard cards + Main chat).
// Nothing with outside impact runs until the owner says yes (decideProposal starts a drafts-only mission).
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { loadAgent } from "@/lib/voice-calls";
import { addProposal, getSettings, listProposals, runWatchersForUser, saveSettings } from "@/lib/watchers-server";
import { connectedMessage, pickCards, starterProposals } from "@/lib/proactive-start-core";

const label = (tool: string) => tool.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim() || "Tool";

export async function onToolConnected(uid: string, rawTool: string, site: string): Promise<{ ok: boolean; cards: number; message: string }> {
  const tool = String(rawTool ?? "").slice(0, 60);
  // 1. Watching is on from now on: connecting a tool is the owner saying "work with this".
  const settings = await getSettings(uid);
  if (!settings.enabled) await saveSettings(uid, { enabled: true });

  // 2. Real signals first (unread mail with deadlines, meetings, reviews), through the watcher scan.
  await runWatchersForUser(uid, site, Date.now(), true).catch(() => ({ found: 0, sent: 0 }));

  // 3. Starter jobs for the new tool, capped so the owner sees at most three fresh cards.
  let chatId: string | null = null;
  try { chatId = (await loadAgent(uid)).chatId; } catch { /* no chat yet: cards still wait in the dashboard */ }
  const answered = new Set((await listProposals(uid, 100)).map((p) => p.id));
  const fresh = pickCards(starterProposals(tool, Date.now()), answered, 3);
  let added = 0;
  if (chatId) {
    for (const p of fresh) if (await addProposal(uid, chatId, p, site, false).catch(() => false)) added++;
  }

  // 4. Tell the owner in the chat itself, in English, what just happened and what a yes does.
  const pending = (await listProposals(uid, 30)).filter((p) => p.status === "pending").length;
  const message = connectedMessage(label(tool), Math.min(pending, 3));
  if (chatId) {
    await getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId)
      .update({ messages: FieldValue.arrayUnion({ role: "assistant", content: message, at: Date.now() }) })
      .catch(() => {});
  }
  return { ok: true, cards: added, message };
}
