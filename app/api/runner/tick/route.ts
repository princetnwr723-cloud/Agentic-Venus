// Called by your scheduler (GitHub Actions) every few minutes with the same secret as /api/routines/run.
// 1) (removed) 2) finishes jobs nobody is watching (reports to the chat and to every connected chat app,
// forwards questions and payment approvals, switches the computer off), 3) restarts the real-time watcher for running jobs
// and for tasks queued from chat apps, 4) pauses idle computers (saves money).
// Plans: it also counts the time of computer-agent jobs (even with the tab closed) and stops a job
// when the plan's computer time for the current window is used up.
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { GONE_PREFIX, pauseSandbox } from "@/lib/e2b-server";
import { resolveValue } from "@/lib/vault";
import { cronDenied } from "@/lib/cron-auth";
import { processPcJob } from "@/lib/pc-tick";
import { kickWatcher } from "@/lib/pc-start-server";
import { pickE2bKeyFor } from "@/lib/e2b-key-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const IDLE_MS = 30 * 60_000;

type Db = ReturnType<typeof getAdminDb>;
type Ref = FirebaseFirestore.DocumentReference;

export async function POST(req: Request) {
  const t0 = Date.now();
  const denied = cronDenied(req);
  if (denied) return denied;

  try {
    const db: Db = getAdminDb();
    const out: Array<Record<string, unknown>> = [];
    const keyCache = new Map<string, string | undefined>();
    const e2bFor = async (userRef: Ref) => {
      if (!keyCache.has(userRef.path)) {
        const raw = ((await userRef.get()).data() as { e2bKey?: string } | undefined)?.e2bKey;
        keyCache.set(userRef.path, await pickE2bKeyFor(userRef.id, raw ? await resolveValue(userRef.id, raw) : ""));
      }
      return keyCache.get(userRef.path);
    };

    // ---------------- 2) background computer-agent jobs ----------------
    const pcs = await db.collectionGroup("pcJobs").where("running", "==", true).get();
    const kicked = new Set<string>();
    for (const d of pcs.docs) {
      const r = await processPcJob(d, e2bFor);
      out.push(r);
      // nobody has the site open: make sure the real-time watcher is running (it exits at once if one already is)
      if (r.status === "running" && r.watched === false && typeof r.uid === "string" && !kicked.has(r.uid)) { kicked.add(r.uid); kickWatcher(r.uid); }
    }

    // ---------------- 2b) tasks queued from chat apps ----------------
    try {
      const queued = await db.collectionGroup("pcQueue").where("status", "in", ["queued", "setup"]).get();
      const uids = new Set<string>();
      for (const x of queued.docs) { const u = x.ref.parent.parent?.id; if (u) uids.add(u); }
      for (const u of [...uids].slice(0, 20)) if (!kicked.has(u)) { kicked.add(u); kickWatcher(u); }
      out.push({ queued: queued.size });
    } catch (e) {
      out.push({ queue: e instanceof Error ? e.message : "failed" }); // usually the missing collection-group index; the message has the link
    }

    // ---------------- 3) idle reaper: pause computers nobody is using ----------------
    let paused = 0;
    try {
      const chats = await db.collectionGroup("chats").where("pcPaused", "==", false).get();
      for (const c of chats.docs) {
        if (paused >= 10 || Date.now() - t0 > 45_000) break;
        const ch = c.data() as { pcSandboxId?: string | null; pcActiveAt?: number };
        if (!ch.pcSandboxId || !ch.pcActiveAt || Date.now() - ch.pcActiveAt < IDLE_MS) continue;
        const userRef = c.ref.parent.parent;
        if (!userRef) continue;
        const pj = await userRef.collection("pcJobs").doc(c.id).get();
        if ((pj.data() as { running?: boolean } | undefined)?.running) continue;
        const e2bKey = await e2bFor(userRef);
        if (!e2bKey) continue;
        try {
          await pauseSandbox(e2bKey, ch.pcSandboxId);
          await c.ref.update({ pcPaused: true });
          paused++;
        } catch (e) {
          if ((e instanceof Error ? e.message : "").startsWith(GONE_PREFIX)) await c.ref.update({ pcSandboxId: null, pcPaused: false });
        }
      }
    } catch (e) {
      out.push({ reaper: e instanceof Error ? e.message : "failed" }); // usually the missing collection-group index; the message has the link
    }
    out.push({ reaperPaused: paused });

    return NextResponse.json({ pcChecked: pcs.size, results: out });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Runner tick failed." }, { status: 500 });
  }
}
