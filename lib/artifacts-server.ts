// Server-only. Published artifacts live in the collection `publishedArtifacts` (written only by this server; firestore.rules denies every client).
// The link of an artifact is stable: publishing the same artifact of the same chat again updates the same page.
import { createHmac } from "crypto";
import { getAdminDb } from "@/lib/firebase-admin";
import { ARTIFACT_KINDS, makeArtifact, type Artifact, type ArtifactKind } from "@/lib/artifacts";

const col = () => getAdminDb().collection("publishedArtifacts");
export const MAX_PUBLISH_CHARS = 380_000;
const MAX_PER_USER = 200;

const pageId = (uid: string, chat: string, art: string) =>
  createHmac("sha256", process.env.FIREBASE_PRIVATE_KEY || process.env.ARTIFACT_SALT || "dev-salt").update(`${uid}|${chat}|${art}`).digest("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toLowerCase();

export type PublishedView = { id: string; kind: ArtifactKind; title: string; content: string; files?: Artifact["files"]; updatedAt: number };

/** Cleans whatever the browser sent into a real artifact (the same parser the chat uses), so a forged body cannot store anything odd. */
export function cleanInput(raw: unknown): Artifact | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind = String(r.kind ?? "");
  if (!ARTIFACT_KINDS.includes(kind as ArtifactKind)) return null;
  const content = String(r.content ?? "");
  if (!content.trim()) return null;
  return makeArtifact({ type: kind, id: String(r.id ?? ""), title: String(r.title ?? "") }, content);
}

export async function publishArtifact(uid: string, chatId: string, a: Artifact): Promise<{ id: string; path: string }> {
  if (a.content.length > MAX_PUBLISH_CHARS) throw Object.assign(new Error(`This artifact is too big to publish (${Math.round(a.content.length / 1000)} KB, the limit is ${Math.round(MAX_PUBLISH_CHARS / 1000)} KB).`), { status: 413 });
  const id = pageId(uid, chatId || "none", a.id);
  const ref = col().doc(id);
  const cur = await ref.get();
  if (!cur.exists && (await col().where("uid", "==", uid).count().get()).data().count >= MAX_PER_USER) {
    throw Object.assign(new Error(`You already published ${MAX_PER_USER} artifacts. Unpublish some first.`), { status: 400 });
  }
  const now = Date.now();
  await ref.set({ uid, chatId: chatId || "none", artId: a.id, kind: a.kind, title: a.title, content: a.content, createdAt: cur.exists ? Number(cur.data()?.createdAt) || now : now, updatedAt: now, views: cur.exists ? Number(cur.data()?.views) || 0 : 0 });
  return { id, path: `/x/${id}` };
}

export async function unpublishArtifact(uid: string, chatId: string, artId: string): Promise<boolean> {
  const ref = col().doc(pageId(uid, chatId || "none", artId));
  const s = await ref.get();
  if (!s.exists || s.data()?.uid !== uid) return false;
  await ref.delete();
  return true;
}

export async function listPublished(uid: string): Promise<Array<{ id: string; title: string; kind: string; updatedAt: number; views: number; path: string }>> {
  const snap = await col().where("uid", "==", uid).limit(MAX_PER_USER).get();
  return snap.docs.map((d) => { const x = d.data(); return { id: d.id, title: String(x.title ?? ""), kind: String(x.kind ?? ""), updatedAt: Number(x.updatedAt) || 0, views: Number(x.views) || 0, path: `/x/${d.id}` }; }).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What a visitor may see: the artifact itself, never the owner or the chat. */
export async function getPublished(id: string): Promise<PublishedView | null> {
  const clean = String(id || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (clean.length < 8 || clean.length > 20) return null;
  const s = await col().doc(clean).get();
  if (!s.exists) return null;
  const x = s.data() as Record<string, unknown>;
  const a = cleanInput({ kind: x.kind, id: x.artId, title: x.title, content: x.content });
  if (!a) return null;
  return { id: clean, kind: a.kind, title: a.title, content: a.content, files: a.files, updatedAt: Number(x.updatedAt) || 0 };
}
export async function countView(id: string): Promise<void> {
  try { const { FieldValue } = await import("firebase-admin/firestore"); await col().doc(id).update({ views: FieldValue.increment(1) }); } catch { /* a counter must never break a page */ }
}
