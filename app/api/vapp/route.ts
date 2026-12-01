import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { addRecord, deleteRecord, getApp, listApps, listRecords, updateRecord } from "@/lib/vapp-server";
import { cleanBlock } from "@/lib/vapp-core";

export const runtime = "nodejs";
export const maxDuration = 30;

const APP_ID = /^[A-Za-z0-9_-]{1,80}$/;
const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);

// The signed-in owner's side of a Venus App: the chat card reads the live snapshot and edits records through here.
// Everything is scoped by the verified uid (readBody forces it), so one user can never reach another user's app.
export async function POST(req: Request) {
  try {
    const body = await readBody(req, { maxBytes: 256 * 1024 });
    const uid = String(body.uid), action = str(body.action, 20), appId = str(body.appId, 90);
    // every app of this owner (the "Apps" button in the chat header)
    if (action === "list") return NextResponse.json({ ok: true, apps: await listApps(uid) }, { headers: { "Cache-Control": "no-store" } });
    if (!APP_ID.test(appId)) throw new RequestError("Missing app id.", 400);
    const app = await getApp(uid, appId);
    if (!app) throw new RequestError("This app was not found in your account.", 404);

    if (action === "snapshot") {
      const known = Number(body.rev);
      if (Number.isFinite(known) && known === app.rev && body.force !== true) return NextResponse.json({ ok: true, changed: false, rev: app.rev });
      const recs = await listRecords(uid, appId);
      return NextResponse.json({ ok: true, changed: true, rev: app.rev, version: app.version, slug: app.slug ?? null, spec: app.spec, recs }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "rec_add") {
      const coll = str(body.collection, 40);
      if (!cleanBlock({ type: "table", collection: coll }, app.spec)) throw new RequestError("Unknown collection.", 400);
      const rec = await addRecord(uid, appId, app, coll, body.data);
      return NextResponse.json({ ok: true, rec });
    }
    if (action === "rec_status" || action === "rec_update") {
      const id = str(body.id, 40); if (!id) throw new RequestError("Missing record id.", 400);
      const rec = await updateRecord(uid, appId, app, id, action === "rec_status" ? { status: body.status } : { data: body.data });
      return NextResponse.json({ ok: true, rec });
    }
    if (action === "rec_delete") {
      const id = str(body.id, 40); if (!id) throw new RequestError("Missing record id.", 400);
      return NextResponse.json({ ok: true, deleted: await deleteRecord(uid, appId, id) });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "App request failed." }, { status: requestStatus(e) });
  }
}
