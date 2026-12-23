// The tools the universal agent installed on the user's computers (apt, pip, npm, cargo, go, GitHub releases ...).
// They are remembered in the account, so a fresh computer gets the same tools back in the background.
//   get     -> the remembered tool names (newest first)   (the agent's job token may call this)
//   record  -> remember tools that were just installed     (the agent's job token may call this)
//   forget  -> remove tools from the list                  (only the signed-in user)
import { NextResponse } from "next/server";
import { authFromRequest } from "@/lib/job-token";
import { getAdminDb } from "@/lib/firebase-admin";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_TOOLS = 80;
const fail = (m: string, s = 500) => NextResponse.json({ error: m }, { status: s });
const okName = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,60}$/.test(s);
type Entry = { n: string; at: number };

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = await authFromRequest(req, body.uid);
    const action = String(body.action || "");
    const ref = getAdminDb().collection("users").doc(auth.uid).collection("pcTools").doc("manifest");
    const names: string[] = (Array.isArray(body.tools) ? body.tools : []).filter(okName).slice(0, 30);

    if (action === "get") {
      const list = ((await ref.get()).data()?.tools ?? []) as Entry[];
      return NextResponse.json({ tools: list.sort((a, b) => b.at - a.at).map((e) => e.n) });
    }

    if (action === "record" || action === "forget") {
      if (action === "forget" && auth.job) return fail("Background jobs cannot do that.", 403);
      if (!names.length) return NextResponse.json({ ok: true, tools: [] });
      const db = getAdminDb();
      const tools = await db.runTransaction(async (tx) => {
        const cur = (((await tx.get(ref)).data()?.tools ?? []) as Entry[]).filter((e) => e && okName(e.n));
        const next = action === "record"
          ? [...cur.filter((e) => !names.includes(e.n)), ...names.map((n) => ({ n, at: Date.now() }))]
          : cur.filter((e) => !names.includes(e.n));
        const kept = next.sort((a, b) => b.at - a.at).slice(0, MAX_TOOLS);
        tx.set(ref, { tools: kept, updatedAt: Date.now() });
        return kept;
      });
      return NextResponse.json({ ok: true, tools: tools.map((e) => e.n) });
    }
    return fail("Unknown action.", 400);
  } catch (err) {
    return fail(publicError(err, "Tools request failed."));
  }
}
