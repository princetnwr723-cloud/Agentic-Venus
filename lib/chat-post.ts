// Server-only. Puts messages into a chat from the server (shown live in the open chat).
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";

export async function postToChat(uid: string, chatId: string, msgs: Array<{ role: "user" | "assistant"; content: string }>) {
  const base = Date.now();
  await getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId)
    .update({ messages: FieldValue.arrayUnion(...msgs.map((m, i) => ({ role: m.role, content: m.content, at: base + i }))) });
}
