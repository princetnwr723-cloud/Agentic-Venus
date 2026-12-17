import type { Chat } from "@/lib/chats";
import { PRESET_AGENTS } from "@/lib/bots";

/** The Main chat: the owner's personal agent, like Muse's main chat.
    It is a real chat (its own messages, tools, computer and memory), and on every
    message it is told about every coworker bot and their latest work, so it can
    answer with the whole team's context and hand work to the right bot. */

export const MAIN_CHAT_NAME = "Main";

export function isMainChat(chat: Pick<Chat, "main" | "agentName"> | null | undefined): boolean {
  return Boolean(chat && (chat.main === true || chat.agentName === MAIN_CHAT_NAME));
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Context block injected into every Main chat message: who the bots are and what they last did. */
export function mainChatContext(chats: Chat[], mainId: string): string {
  const bots = chats.filter((c) => c.id !== mainId && !c.archived && !isMainChat(c));
  const roster = bots.length
    ? bots
        .slice(0, 24)
        .map((c) => {
          const role = PRESET_AGENTS.find((a) => a.name === c.agentName)?.role;
          const recent = c.messages
            .slice(-3)
            .map((m) => `${m.role === "user" ? "Owner" : c.agentName}: ${clip(m.content, 160)}`)
            .join(" | ");
          return `- ${c.agentName}${role ? ` (${role})` : ""}${recent ? ` — recent: ${recent}` : " — no messages yet"}`;
        })
        .join("\n")
    : "- (no coworker bots yet)";
  return (
    `\n\n=== MAIN CHAT ===\nYou are Main, the owner's personal agent inside AgenticVenus — the one chat that knows everything, like the main chat in Muse. ` +
    `The owner talks to you for anything: questions, plans, and real work. You have your own tools, browser/computer and memory, and you also know every coworker bot below and their latest work. ` +
    `Use that context without being asked: refer to what a bot already did, reuse their results, and when a job fits a bot better, say so and use collab.ask (agent, query) to read their work or hand the job to the team. ` +
    `Never invent a bot or work that is not listed below.\n\nYOUR COWORKER BOTS:\n${roster}\n=== END MAIN CHAT ===`
  );
}
