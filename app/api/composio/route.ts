import { NextResponse } from "next/server";
import { readBody, requestStatus } from "@/lib/request";
import { audit } from "@/lib/audit";
import { appBaseUrl } from "@/lib/voice-server";
import { ComposioError, accountsOf, allToolkits, noAuthApps, composioConfigured, connectLink, disconnectApp, isSlug, searchToolkits, toolkitBySlug, toolsOf } from "@/lib/composio";
import { chatApps, setChatApp, setUniversal, universalApps } from "@/lib/composio-store";
import { getAdminDb } from "@/lib/firebase-admin";
import { FieldPath, FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const maxDuration = 60;

const CHAT_ID = /^[A-Za-z0-9_-]{4,160}$/;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** One endpoint for the Connectors screens (the page for ALL chats and the window inside a chat). The owner is always the verified uid. */
export async function POST(req: Request) {
  try {
    const b = await readBody(req, { maxBytes: 8 * 1024 });
    const uid = String(b.uid);
    const action = String(b.action || "");
    const chatId = typeof b.chatId === "string" && CHAT_ID.test(b.chatId) ? b.chatId : "";
    const configured = composioConfigured();

    if (action === "state") {
      const base = { configured, connected: [] as string[], waiting: [] as string[], universal: [] as string[], chat: [] as string[], auto: [] as string[], apps: [] as unknown[] };
      if (!configured) return NextResponse.json(base);
      const [accounts, universal, chat] = await Promise.all([accountsOf(uid, b.fresh === true), universalApps(uid), chatId ? chatApps(uid, chatId) : Promise.resolve([])]);
      const noAuth = await noAuthApps();
      const signedIn = accounts.filter((a) => a.status === "ACTIVE").map((a) => a.toolkit);
      // no-auth apps (Hacker News...) count as connected as soon as they are switched on
      const connected = [...new Set([...signedIn, ...[...universal, ...chat].filter((s) => noAuth.has(s))])];
      const waiting = [...new Set(accounts.filter((a) => a.status === "INITIATED" || a.status === "INITIALIZING").map((a) => a.toolkit))].filter((s) => !connected.includes(s));
      let auto: string[] = [];
      if (chatId) {
        const d = (await getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId).get()).data() as { connectors?: Record<string, string> } | undefined;
        auto = Object.keys(d?.connectors ?? {}).filter((k) => k.startsWith("auto:composio:") && d!.connectors![k] === "1").map((k) => k.slice(14));
      }
      const wanted = new Set([...connected, ...universal, ...chat]);
      const apps = (await allToolkits()).filter((t) => wanted.has(t.slug));
      return NextResponse.json({ ...base, connected, waiting, universal, chat, auto, apps });
    }

    if (!configured) return bad("Composio is not set up yet. Add COMPOSIO_API_KEY to the environment variables and redeploy.", 503);

    if (action === "toolkits") {
      let only: string[] | undefined;
      if (b.filter === "connected") {
        const [acc, uni, noAuth] = await Promise.all([accountsOf(uid), universalApps(uid), noAuthApps()]);
        only = [...new Set([...acc.filter((a) => a.status === "ACTIVE").map((a) => a.toolkit), ...uni.filter((s) => noAuth.has(s))])];
      }
      else if (b.filter === "universal") only = await universalApps(uid);
      else if (b.filter === "chat" && chatId) only = await chatApps(uid, chatId);
      const page = await searchToolkits({
        q: typeof b.q === "string" ? b.q.slice(0, 80) : "",
        category: typeof b.category === "string" && b.category ? b.category.slice(0, 60) : undefined,
        only, page: Number(b.page) || 1, size: Number(b.size) || 36,
      });
      return NextResponse.json(page);
    }

    if (action === "tools") {
      const app = String(b.app || "");
      if (!isSlug(app)) return bad("Unknown app.");
      const [tk, tools] = await Promise.all([toolkitBySlug(app), toolsOf(app)]);
      return NextResponse.json({ app: tk ?? null, tools });
    }

    if (action === "connect") {
      const app = String(b.app || "");
      if (!isSlug(app)) return bad("Unknown app.");
      const tk = await toolkitBySlug(app);
      if (!tk) return bad("Composio has no such app.", 404);
      if (tk.noAuth) {
        // nothing to sign in to: Composio refuses an auth config for these apps, so only switch it on
        if (b.scope === "chat" && chatId) await setChatApp(uid, chatId, app, true);
        else await setUniversal(uid, app, true);
        await audit(uid, { kind: "tool_write", chatId: chatId || "-", text: `composio.enable ${app} (no sign-in needed)` }).catch(() => undefined);
        return NextResponse.json({ ok: true, noAuth: true });
      }
      let base: string;
      try { base = appBaseUrl(req); } catch { base = new URL(req.url).origin; }
      const link = await connectLink(uid, app, `${base}/connectors?connected=${encodeURIComponent(app)}`);
      // switch the app on where the owner started: this chat only, or every chat. The tools appear as soon as the sign-in is done.
      if (b.scope === "chat" && chatId) await setChatApp(uid, chatId, app, true);
      else await setUniversal(uid, app, true);
      await audit(uid, { kind: "tool_write", chatId: chatId || "-", text: `composio.connect ${app} scope=${b.scope === "chat" ? "chat" : "universal"}` }).catch(() => undefined);
      return NextResponse.json({ url: link.url });
    }

    if (action === "toggle") {
      const app = String(b.app || "");
      if (!isSlug(app)) return bad("Unknown app.");
      const on = b.on === true;
      if (b.scope === "chat") {
        if (!chatId) return bad("chatId is required.");
        await setChatApp(uid, chatId, app, on);
      } else await setUniversal(uid, app, on);
      return NextResponse.json({ ok: true });
    }

    if (action === "auto") {
      const app = String(b.app || "");
      if (!isSlug(app) || !chatId) return bad("Unknown app or chat.");
      const ref = getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);
      await ref.update(new FieldPath("connectors", `auto:composio:${app}`), b.on === true ? "1" : FieldValue.delete());
      return NextResponse.json({ ok: true });
    }

    if (action === "disconnect") {
      const app = String(b.app || "");
      if (!isSlug(app)) return bad("Unknown app.");
      const n = await disconnectApp(uid, app);
      await setUniversal(uid, app, false);
      if (chatId) await setChatApp(uid, chatId, app, false).catch(() => undefined);
      await audit(uid, { kind: "tool_write", chatId: chatId || "-", text: `composio.disconnect ${app} accounts=${n}` }).catch(() => undefined);
      return NextResponse.json({ ok: true, removed: n });
    }

    return bad("Unknown action.");
  } catch (e) {
    const status = e instanceof ComposioError ? e.status : requestStatus(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Composio request failed." }, { status });
  }
}
