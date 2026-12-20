import { NextResponse } from "next/server";
import { connect, exec, sandboxPaused } from "@/lib/e2b-server";
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import { readBody, requestStatus } from "@/lib/request";
import { activateTab, addressFromInput, closeTab, goTo, listTabs, navigate, newTab, signInGoogle } from "@/lib/pc-browser";

export const runtime = "nodejs";
export const maxDuration = 60;

type Saved = Record<string, { email: string; password: string }>;

/** The agent's own Google login (one for the whole account, the same in every chat). Decrypted on the server only. */
async function agentGoogle(uid: string): Promise<{ email: string; password: string } | null> {
  const snap = await getAdminDb().collection("users").doc(uid).get();
  const all = ((snap.data() as { pcCredentials?: Saved } | undefined)?.pcCredentials ?? {}) as Saved;
  const key = Object.keys(all).find((k) => k === "google" || k === "gmail" || k === "googlecom" || k === "googleaccount");
  if (!key) return null;
  return { email: await resolveValue(uid, all[key].email), password: await resolveValue(uid, all[key].password) };
}

// The Cloud browser's own toolbar: tabs, address bar, back / forward / reload, and the profile (the agent's Google account).
export async function POST(req: Request) {
  try {
    const b = await readBody(req);
    const action = String(b.action || "list");
    const apiKey = String(b.apiKey ?? "");
    const sandboxId = String(b.sandboxId ?? "");
    const id = String(b.id ?? "");

    if (action === "account") {
      const g = await agentGoogle(String(b.uid));
      return NextResponse.json({ email: g?.email ?? null });
    }
    if (!sandboxId) return NextResponse.json({ error: "Missing computer." }, { status: 400 });

    if (action === "signin") {
      const g = await agentGoogle(String(b.uid));
      if (!g) return NextResponse.json({ error: "Save the agent's Google account in the profile first." }, { status: 400 });
      await signInGoogle(apiKey, sandboxId, g.email, g.password);
      return NextResponse.json({ ok: true });
    }

    if (action === "go") {
      const url = await goTo(apiKey, sandboxId, id, String(b.url ?? ""));
      return NextResponse.json({ ok: true, url });
    }
    if (action === "back" || action === "forward" || action === "reload") {
      await navigate(apiKey, sandboxId, id, action);
      return NextResponse.json({ ok: true });
    }

    // The tab strip polls "list" every few seconds. That poll must neither wake a paused
    // browser nor reset its idle clock, or the browser could never auto-pause while the
    // panel is open and would burn credits forever.
    if (action === "list" || action === "screen") {
      if (await sandboxPaused(apiKey, sandboxId)) {
        return NextResponse.json(action === "list" ? { tabs: [], down: true, paused: true } : { w: 0, h: 0, paused: true });
      }
      const sb = await connect(apiKey, sandboxId, { keepTimeout: true });
      if (action === "list") return NextResponse.json(await listTabs(sb));
      const r = await exec(sb, "DISPLAY=:0 xdotool getdisplaygeometry", 8_000).catch(() => null);
      const [w, h] = (r?.stdout ?? "").trim().split(/\s+/).map(Number);
      return NextResponse.json({ w: w || 0, h: h || 0 });
    }

    const sb = await connect(apiKey, sandboxId);
    switch (action) {
      case "new": {
        const url = typeof b.url === "string" && b.url.trim() ? addressFromInput(b.url) : undefined;
        return NextResponse.json({ ok: true, id: await newTab(sb, url) });
      }
      case "activate":
        await activateTab(sb, id);
        return NextResponse.json({ ok: true });
      case "close":
        await closeTab(sb, id);
        return NextResponse.json({ ok: true });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "The browser toolbar failed." }, { status: requestStatus(err) });
  }
}
