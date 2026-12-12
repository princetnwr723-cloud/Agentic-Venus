import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { listReviews, loadRoute, loadRules, saveRoute, saveRules } from "@/lib/agent/review-server";
import { CATEGORIES, CATEGORY_LABEL } from "@/lib/agent/review-core";

export const runtime = "nodejs";
export const maxDuration = 20;

// The owner's rules for the auto-review gate, the model routing switch and the review log.
// Background-job tokens are NOT accepted here (readBody refuses them by default): an agent can never write its own rules.
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const uid = String(body.uid);
    const action = String(body.action || "get");
    if (action === "get") return NextResponse.json({ ok: true, rules: await loadRules(uid), route: await loadRoute(uid), categories: CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABEL[c] })) });
    if (action === "save") {
      if (!Array.isArray(body.rules)) throw new RequestError("rules must be a list.", 400);
      return NextResponse.json({ ok: true, rules: await saveRules(uid, body.rules) });
    }
    if (action === "route") return NextResponse.json({ ok: true, route: await saveRoute(uid, { mode: body.mode }) });
    if (action === "reviews") return NextResponse.json({ ok: true, reviews: await listReviews(uid, Number(body.limit) || 60) });
    throw new RequestError("Unknown action.", 400);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Rules request failed." }, { status: requestStatus(err) });
  }
}
