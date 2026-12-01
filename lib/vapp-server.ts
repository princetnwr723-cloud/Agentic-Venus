// Server-only storage for Venus Apps (Firebase Admin; the browser never touches these collections, firestore.rules keep them closed).
//   users/{uid}/vapps/{appId}                 the app: spec, version, rev (bumped on every change), n (record count), slug
//   users/{uid}/vapps/{appId}/versions/{v}    older specs, so any change can be rolled back (last 20 kept)
//   users/{uid}/vapps/{appId}/records/{id}    the data: one document per order, booking, customer, expense ...
//   vappPublic/{slug}                         public link -> owner + app (nothing else is stored there)
// One app per chat: appId is derived from the chat id, so every chat has its own app.
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  LIMITS, buildOrderLines, cleanRecord, cleanSpec, newId, orderCode, publicFields, safeAppId, slugify, statusOf, summarizeSpec, upiLink,
  type AppSummaryInfo, type Rec, type VApp,
} from "@/lib/vapp-core";

export type AppDoc = { spec: VApp; version: number; rev: number; n: number; chatId: string; slug?: string; createdAt: number; updatedAt: number };
type Stored = Omit<Rec, "id"> & { pk?: string };

const db = () => getAdminDb();
const appRef = (uid: string, appId: string) => db().collection("users").doc(uid).collection("vapps").doc(appId);
const recs = (uid: string, appId: string) => appRef(uid, appId).collection("records");
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export const appIdFor = (chatId: string) => safeAppId(chatId);

export async function getApp(uid: string, appId: string): Promise<AppDoc | null> {
  const s = await appRef(uid, appId).get();
  if (!s.exists) return null;
  const d = s.data() as Partial<AppDoc>;
  return { spec: cleanSpec(d.spec), version: d.version ?? 1, rev: d.rev ?? 0, n: d.n ?? 0, chatId: d.chatId ?? "", slug: d.slug, createdAt: d.createdAt ?? 0, updatedAt: d.updatedAt ?? 0 };
}
export type AppSummary = AppSummaryInfo & { appId: string; chatId: string; title: string; icon: string; kind: string; accent: string; version: number; records: number; slug: string | null; createdAt: number; updatedAt: number };
/** Every app of this owner, newest change first: what the "Apps" button in the chat header shows. */
export async function listApps(uid: string, limit = 60): Promise<AppSummary[]> {
  const q = await db().collection("users").doc(uid).collection("vapps").orderBy("updatedAt", "desc").limit(Math.min(limit, 100)).get();
  return q.docs.map((d) => {
    const x = d.data() as Partial<AppDoc>, spec = cleanSpec(x.spec);
    return {
      appId: d.id, chatId: x.chatId ?? "", title: spec.title, icon: spec.icon, kind: spec.kind, accent: spec.accent, version: x.version ?? 1,
      records: Math.max(0, x.n ?? 0), slug: x.slug ?? null, createdAt: x.createdAt ?? 0, updatedAt: x.updatedAt ?? 0, ...summarizeSpec(spec),
    };
  });
}
export async function createApp(uid: string, chatId: string, spec: VApp): Promise<{ appId: string; app: AppDoc }> {
  const appId = appIdFor(chatId);
  if (appId === "c_") throw new Error("Apps only work from a chat.");
  const now = Date.now();
  await db().runTransaction(async (tx) => {
    const ref = appRef(uid, appId);
    if ((await tx.get(ref)).exists) throw new Error("This chat already has an app. Change it with vapp.update, or start a new chat for a separate app.");
    tx.set(ref, { spec: clean(spec), version: 1, rev: 1, n: 0, chatId, createdAt: now, updatedAt: now });
    tx.set(ref.collection("versions").doc("1"), { spec: clean(spec), at: now, note: "created" });
  });
  return { appId, app: (await getApp(uid, appId))! };
}
/** Saves a new spec as the next version. Older versions stay for rollback. */
export async function saveSpec(uid: string, appId: string, spec: VApp, note: string): Promise<number> {
  const ref = appRef(uid, appId); const now = Date.now();
  const v = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref); if (!s.exists) throw new Error("This chat has no app yet. Create one with vapp.create.");
    const next = ((s.data() as Partial<AppDoc>).version ?? 1) + 1;
    tx.update(ref, { spec: clean(spec), version: next, rev: FieldValue.increment(1), updatedAt: now });
    tx.set(ref.collection("versions").doc(String(next)), { spec: clean(spec), at: now, note: String(note).slice(0, 200) });
    if (next > 20) tx.delete(ref.collection("versions").doc(String(next - 20)));
    return next;
  });
  return v;
}
export async function listVersions(uid: string, appId: string): Promise<Array<{ v: number; at: number; note: string }>> {
  const q = await appRef(uid, appId).collection("versions").get();
  return q.docs.map((d) => ({ v: Number(d.id), at: Number(d.data().at) || 0, note: String(d.data().note ?? "") })).sort((a, b) => b.v - a.v).slice(0, 20);
}
export async function versionSpec(uid: string, appId: string, v: number): Promise<VApp | null> {
  const s = await appRef(uid, appId).collection("versions").doc(String(v)).get();
  return s.exists ? cleanSpec((s.data() as { spec?: unknown }).spec) : null;
}

// ---------------- records ----------------
const toRec = (id: string, d: Stored): Rec => ({ id, c: d.c, d: d.d ?? {}, status: d.status ?? "", ts: d.ts ?? 0, ut: d.ut ?? 0, ...(d.src ? { src: d.src } : {}) });
export async function listRecords(uid: string, appId: string, limit = 1000): Promise<Rec[]> {
  const q = await recs(uid, appId).orderBy("ts", "desc").limit(Math.min(limit, 1500)).get();
  return q.docs.map((d) => toRec(d.id, d.data() as Stored));
}
export async function getRecord(uid: string, appId: string, id: string): Promise<(Rec & { pk?: string }) | null> {
  const s = await recs(uid, appId).doc(id).get();
  if (!s.exists) return null;
  const d = s.data() as Stored; return { ...toRec(s.id, d), ...(d.pk ? { pk: d.pk } : {}) };
}
export async function addRecord(uid: string, appId: string, app: AppDoc, coll: string, input: unknown, src: Rec["src"] = "owner", extra: { pk?: string } = {}): Promise<Rec> {
  if (app.n >= LIMITS.records) throw new Error(`This app holds ${LIMITS.records} records already. Delete or archive old ones first.`);
  const { d, status } = cleanRecord(app.spec, coll, input);
  if (!Object.keys(d).length) throw new Error("Nothing to save: no field had a usable value.");
  const now = Date.now(), id = newId(10);
  const body: Stored = { c: coll, d, status, ts: now, ut: now, src, ...(extra.pk ? { pk: extra.pk } : {}) };
  const b = db().batch();
  b.set(recs(uid, appId).doc(id), clean(body));
  b.update(appRef(uid, appId), { rev: FieldValue.increment(1), n: FieldValue.increment(1), updatedAt: now });
  await b.commit();
  return toRec(id, body);
}
/** Many records at once (CSV import). Bad rows are skipped and counted, never fatal. */
export async function addMany(uid: string, appId: string, app: AppDoc, coll: string, inputs: unknown[]): Promise<{ added: number; skipped: number; firstError?: string }> {
  const room = Math.max(0, LIMITS.records - app.n);
  let added = 0, skipped = 0, firstError: string | undefined;
  const rows: Array<{ id: string; body: Stored }> = [];
  const base = Date.now();
  for (const input of inputs) {
    if (rows.length >= room) { skipped++; firstError ??= "The app is full."; continue; }
    try {
      const { d, status } = cleanRecord(app.spec, coll, input, { now: base });
      if (!Object.keys(d).length) { skipped++; continue; }
      rows.push({ id: newId(10), body: { c: coll, d, status, ts: base + rows.length, ut: base + rows.length, src: "agent" } });
    } catch (e) { skipped++; firstError ??= e instanceof Error ? e.message : "bad row"; }
  }
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400), b = db().batch();
    for (const r of part) b.set(recs(uid, appId).doc(r.id), clean(r.body));
    b.update(appRef(uid, appId), { rev: FieldValue.increment(1), n: FieldValue.increment(part.length), updatedAt: Date.now() });
    await b.commit(); added += part.length;
  }
  return { added, skipped, firstError };
}
export async function updateRecord(uid: string, appId: string, app: AppDoc, id: string, patch: { data?: unknown; status?: unknown }): Promise<Rec> {
  const ref = recs(uid, appId).doc(id);
  const prev = await ref.get(); if (!prev.exists) throw new Error("That record does not exist (it may have been deleted).");
  const old = prev.data() as Stored;
  const coll = old.c;
  const inp: Record<string, unknown> = { ...(patch.data && typeof patch.data === "object" ? (patch.data as Record<string, unknown>) : {}) };
  if (patch.status !== undefined) inp.status = patch.status;
  const { d, status } = cleanRecord(app.spec, coll, inp, { partial: true, prevStatus: old.status });
  const keep = { ...(old.d ?? {}), ...d };
  const now = Date.now();
  const body: Stored = { ...old, d: keep, status: patch.status !== undefined ? statusOf(app.spec, coll, patch.status) : old.status, ut: now };
  const b = db().batch();
  b.set(ref, clean(body));
  b.update(appRef(uid, appId), { rev: FieldValue.increment(1), updatedAt: now });
  await b.commit();
  return toRec(id, body);
}
export async function deleteRecord(uid: string, appId: string, id: string): Promise<boolean> {
  const ref = recs(uid, appId).doc(id);
  const s = await ref.get(); if (!s.exists) return false;
  const b = db().batch(); b.delete(ref);
  b.update(appRef(uid, appId), { rev: FieldValue.increment(1), n: FieldValue.increment(-1), updatedAt: Date.now() });
  await b.commit(); return true;
}

// ---------------- publishing ----------------
const publicRef = (slug: string) => db().collection("vappPublic").doc(slug);
export async function publish(uid: string, appId: string, app: AppDoc): Promise<string> {
  let slug = app.slug;
  if (!slug) {
    const base = slugify(app.spec.title) || "app";
    for (let i = 0; i < 5 && !slug; i++) {
      const cand = `${base}-${newId(4)}`;
      if (!(await publicRef(cand).get()).exists) slug = cand;
    }
    if (!slug) throw new Error("Could not make a free link. Try again.");
    await appRef(uid, appId).update({ slug });
  }
  await publicRef(slug).set({ uid, appId, at: Date.now() });
  return slug;
}
export async function loadPublic(slug: string): Promise<{ uid: string; appId: string; app: AppDoc } | null> {
  const s = String(slug || "").toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(s)) return null;
  const p = await publicRef(s).get(); if (!p.exists) return null;
  const { uid, appId } = p.data() as { uid?: string; appId?: string };
  if (!uid || !appId) return null;
  const app = await getApp(uid, appId);
  if (!app || !app.spec.public?.enabled) return null;
  return { uid, appId, app };
}
export async function publicMenu(uid: string, appId: string): Promise<Rec[]> {
  const q = await recs(uid, appId).where("c", "==", "menu").limit(300).get();
  return q.docs.map((d) => toRec(d.id, d.data() as Stored));
}
/** Per-app daily cap on public submissions, so a link that leaks cannot fill the database. */
async function takePublicSlot(uid: string, appId: string, cap = 400): Promise<void> {
  const ref = appRef(uid, appId), day = new Date().toISOString().slice(0, 10);
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref); const d = (s.data() ?? {}) as { pub?: { day: string; n: number }; n?: number };
    const n = d.pub?.day === day ? d.pub.n : 0;
    if (n >= cap) throw new Error("This page is getting too many requests today. Please call the business directly.");
    if ((d.n ?? 0) >= LIMITS.records) throw new Error("This business cannot take more requests right now.");
    tx.update(ref, { pub: { day, n: n + 1 } });
  });
}
export type PublicResult = { id: string; code: string; key: string; total?: number; status: string; upi?: { pa: string; link: string } };

/** A customer's order, booking or enquiry. Only the fields the owner exposes are read; prices are recomputed from the stored menu. */
export async function createPublic(slug: string, body: Record<string, unknown>): Promise<PublicResult> {
  const p = await loadPublic(slug); if (!p) throw new Error("This page is not available.");
  const cfg = p.app.spec.public!;
  await takePublicSlot(p.uid, p.appId);
  const pk = newId(16);
  let input: Record<string, unknown> = {};
  let total: number | undefined;
  for (const f of publicFields(p.app.spec)) if (body[f.key] !== undefined) input[f.key] = body[f.key];
  if (cfg.kind === "order") {
    const menu = await publicMenu(p.uid, p.appId);
    const r = buildOrderLines(menu, body.lines);
    if ("error" in r) throw new Error(r.error);
    const table = String(body.table ?? "").slice(0, 20);
    input = { ...input, table: table || undefined, lines: r.lines, total: r.total, pay: "Unpaid", source: "QR" };
    total = r.total;
  } else input.source = "Online";
  const col = p.app.spec.collections[cfg.collection];
  if (!col) throw new Error("This page is not set up yet.");
  const rec = await addRecord(p.uid, p.appId, p.app, cfg.collection, input, "public", { pk });
  const out: PublicResult = { id: rec.id, code: orderCode(rec.id), key: pk, status: rec.status, ...(total !== undefined ? { total } : {}) };
  if (cfg.upi && total) {
    out.upi = { pa: cfg.upi, link: upiLink(cfg.upi, p.app.spec.title, total, `Order ${out.code}`) };
  }
  return out;
}
/** What a customer may see about their own order: status and payment only, and only with the key they were given. */
export async function publicStatus(slug: string, id: string, key: string): Promise<{ status: string; pay: string; code: string } | null> {
  const p = await loadPublic(slug); if (!p) return null;
  const r = await getRecord(p.uid, p.appId, String(id).slice(0, 40));
  if (!r || !r.pk || r.pk !== key) return null;
  return { status: r.status, pay: String(r.d.pay ?? ""), code: orderCode(r.id) };
}
/** The customer says "I paid". The owner still confirms it; this only flags the order. */
export async function publicClaimPaid(slug: string, id: string, key: string): Promise<boolean> {
  const p = await loadPublic(slug); if (!p) return false;
  const r = await getRecord(p.uid, p.appId, String(id).slice(0, 40));
  if (!r || !r.pk || r.pk !== key || r.d.pay === "Paid") return false;
  await updateRecord(p.uid, p.appId, p.app, r.id, { data: { pay: "Claimed" } });
  return true;
}
