import {
  collection, addDoc, doc, getDoc, getDocs, updateDoc, deleteDoc, query, orderBy, runTransaction, serverTimestamp, arrayUnion, type Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { AvatarColor } from "@/lib/bots";
import type { ProviderId } from "@/lib/providers";

/** replyTo = the earlier agent reply (or the selected part of it) the owner clicked the reply icon on. */
/** `thread` = which conversation of the coworker a message belongs to. Missing = the "main" conversation (all old messages). */
export type ChatMessage = { role: "user" | "assistant"; content: string; at: number; replyTo?: { at: number; preview: string }; reaction?: string; thread?: string; team?: TeamMark;
  /** Group chat: which member agent spoke (buddy + name above the message). */
  from?: { chatId: string; name: string; color: string };
  /** Group chat: what kind of member message this is. */
  kind?: "task" | "result" | "handoff" | "report" | "note" };

/** Legacy mark from the removed team system; old messages still render, nothing new writes it. */
export type TeamMark = { member: string; kind: "task" | "result" | "handoff" | "wait" | "report" };

/** Extra conversations of one coworker. The main one is implied and is not listed. A title of "" means "name it after the first message". */
export type ThreadMeta = { id: string; title: string; at: number };

export type Chat = {
  id: string;
  agentName: string;
  agentColor: AvatarColor;
  provider: ProviderId;
  model: string;
  messages: ChatMessage[];
  threads?: ThreadMeta[];
  pcSandboxId?: string | null;
  pcPaused?: boolean;
  pcPersistence?: "lifecycle" | "autoPause" | "none";
  pcLastSeenAt?: number;
  pcRecoveryCount?: number;
  pcRecoveryPath?: string | null;
  pcLastBackupAt?: number;
  codeWs?: string | null;
  /** The GitHub repository that is cloned in this chat's Venus Apps workspace (set by the server on /clone). */
  repo?: { owner: string; name: string; branch: string; at: number } | null;
  connectors?: Record<string, string>;
  /** Apps this coworker is trained on (set by the Marketplace on the server). It does not work until all of them are connected. */
  requires?: string[];
  /** The workspace this coworker lives in. Missing = the default workspace. */
  workspace?: string;
  /** The Main chat: the owner's personal agent. It works alone, like every agent, until put in a group. */
  main?: boolean;
  /** "group" = a group chat of member agents; absent = one single agent (alone by default). */
  kind?: "agent" | "group";
  /** Group only: member agent chat ids (2-6). Members keep their own chat/memory/tools/browser. */
  groupMembers?: string[];
  /** Group only: the shared goal/context every member works from. */
  groupGoal?: string;
  /** Archived coworkers are hidden from the sidebar (Settings → Archived brings them back). Nothing is deleted. */
  archived?: boolean;
  createdAt?: Timestamp;
};

function chatsCol(uid: string) {
  return collection(db, "users", uid, "chats");
}

/** When a chat was last active: the time of its newest message, or (no messages yet) the time it was created. */
export function lastActivity(c: Pick<Chat, "messages" | "createdAt">): number {
  const msgs = Array.isArray(c.messages) ? c.messages : [];
  let at = 0;
  for (let i = msgs.length - 1; i >= 0 && i >= msgs.length - 5; i--) { const v = Number(msgs[i]?.at); if (Number.isFinite(v) && v > at) at = v; }
  const created = c.createdAt && typeof c.createdAt.toMillis === "function" ? c.createdAt.toMillis() : 0;
  return Math.max(at, created);
}

/** The chat with the newest message first (a brand new chat counts from the moment it was created). */
export function byRecent<T extends Pick<Chat, "messages" | "createdAt">>(list: T[]): T[] {
  return [...list].sort((a, b) => lastActivity(b) - lastActivity(a));
}

export async function listChats(uid: string): Promise<Chat[]> {
  const q = query(chatsCol(uid), orderBy("createdAt", "desc"));
  const snap = await getDocs(q);
  return byRecent(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Chat, "id">) })));
}

export async function createChat(
  uid: string,
  init: { agentName: string; agentColor: AvatarColor; provider: ProviderId; model: string; workspace?: string; main?: boolean; kind?: "agent" | "group"; groupMembers?: string[]; groupGoal?: string }
): Promise<Chat> {
  const ref = await addDoc(chatsCol(uid), {
    ...init, messages: [], pcSandboxId: null, pcPaused: false, codeWs: null, createdAt: serverTimestamp(),
  });
  return { id: ref.id, messages: [], pcSandboxId: null, pcPaused: false, codeWs: null, ...init };
}

/** Adds messages without overwriting what the server (missions, calls, connector updates) posted meanwhile. */
export async function appendChatMessages(uid: string, chatId: string, msgs: ChatMessage[]) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { messages: arrayUnion(...msgs) });
}

export async function updateChatMessages(uid: string, chatId: string, messages: ChatMessage[]) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { messages });
}

/**
 * Set (or clear) the reaction on ONE message, in a transaction over the freshest copy of the chat.
 * Writing back the whole array this screen happens to hold would erase a message the server (or
 * another tab) appended in the meantime. Only the first message with that time is touched, so a
 * legacy pair stamped in the same millisecond does not both get the reaction.
 */
export async function reactToMessage(uid: string, chatId: string, at: number, reaction: string | undefined): Promise<boolean> {
  const ref = doc(db, "users", uid, "chats", chatId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const messages = ((snap.data() as { messages?: ChatMessage[] }).messages ?? []).slice();
    const i = messages.findIndex((m) => m.at === at);
    if (i < 0) return false;
    const copy = { ...messages[i] };
    if (reaction) copy.reaction = reaction; else delete copy.reaction;
    messages[i] = copy;
    tx.update(ref, { messages });
    return true;
  });
}

/** Delete one conversation (its messages + its tab) over the freshest chat, in one transaction. */
export async function deleteChatThread(uid: string, chatId: string, threadId: string): Promise<{ messages: ChatMessage[]; threads: ThreadMeta[] } | null> {
  const ref = doc(db, "users", uid, "chats", chatId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as { messages?: ChatMessage[]; threads?: ThreadMeta[] };
    const messages = (data.messages ?? []).filter((m) => m.thread !== threadId);
    const threads = (data.threads ?? []).filter((t) => t.id !== threadId);
    tx.update(ref, { messages, threads });
    return { messages, threads };
  });
}

export async function updateChatThreads(uid: string, chatId: string, threads: ThreadMeta[]) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { threads });
}

/** Group chat fields (members, name, goal). Agents themselves are never touched by this. */
export async function updateGroupChat(
  uid: string,
  chatId: string,
  patch: { groupMembers?: string[]; groupGoal?: string; agentName?: string },
): Promise<void> {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { ...patch }).catch(() => {});
}

export async function updateChatArchived(uid: string, chatId: string, archived: boolean) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { archived });
}

/** Moves one coworker to another workspace ("" = the default workspace). */
export async function updateChatWorkspace(uid: string, chatId: string, workspace: string) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { workspace });
}

export async function updateChatModel(uid: string, chatId: string, provider: ProviderId, model: string) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { provider, model });
}

export async function updateChatPc(
  uid: string,
  chatId: string,
  pcSandboxId: string | null,
  pcPaused = false,
  meta?: { persistence?: Chat["pcPersistence"]; recovery?: boolean; recoveryPath?: string | null; backup?: boolean },
) {
  const patch: Record<string, unknown> = { pcSandboxId, pcPaused, pcLastSeenAt: Date.now() };
  if (meta?.persistence) patch.pcPersistence = meta.persistence;
  if (meta?.recoveryPath !== undefined) patch.pcRecoveryPath = meta.recoveryPath;
  if (meta?.backup) patch.pcLastBackupAt = Date.now();
  if (meta?.recovery) {
    const current = await getDoc(doc(db, "users", uid, "chats", chatId));
    const row = current.exists() ? current.data() as { pcRecoveryCount?: number } : undefined;
    patch.pcRecoveryCount = Number(row?.pcRecoveryCount ?? 0) + 1;
  }
  await updateDoc(doc(db, "users", uid, "chats", chatId), patch);
}

export async function updateChatCode(uid: string, chatId: string, codeWs: string | null) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { codeWs });
}

export async function updateChatConnectors(uid: string, chatId: string, connectors: Record<string, string>) {
  await updateDoc(doc(db, "users", uid, "chats", chatId), { connectors });
}

export async function deleteChat(uid: string, chatId: string) {
  await deleteDoc(doc(db, "users", uid, "chats", chatId));
}
