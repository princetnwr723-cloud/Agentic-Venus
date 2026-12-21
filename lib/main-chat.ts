import type { Chat } from "@/lib/chats";

/** The Main chat: the owner's personal agent. It is a real chat (its own messages,
    tools, computer and memory) and it works ALONE, like every agent, until the
    owner drags its buddy onto another buddy and makes a group (21 Dec 2026).
    There is no team context and no automatic cooperation any more. */

export const MAIN_CHAT_NAME = "Main";

export function isMainChat(chat: Pick<Chat, "main" | "agentName"> | null | undefined): boolean {
  return Boolean(chat && (chat.main === true || chat.agentName === MAIN_CHAT_NAME));
}
