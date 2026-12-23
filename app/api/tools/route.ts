import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { readBody, requestStatus, publicError } from "@/lib/request";
import { audit } from "@/lib/audit";
import { identityLog } from "@/lib/identity-log";
import { buildCatalog, callTool } from "@/lib/tools/registry";
import { makeCtx, resolveConnectorsSafe } from "@/lib/tools/connectors";
import { safeId } from "@/lib/tools/catalog";
import { appBaseUrl } from "@/lib/voice-server";
import { assertPaidAccess } from "@/lib/paid-access-server";

export const runtime = "nodejs";
export const maxDuration = 60;

function clean(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (typeof val === "string") out[k] = val;
  return out;
}

async function logIdentityTool(uid: string, chatId: string, name: string, text: string) {
  if (name === "identity.inbox") {
    const a = /(?:inbox|address): ?(\S+@\S+?)[.\s]?$/m.exec(text) ?? /(\S+@\S+\.\w+)/.exec(text);
    if (/Created/.test(text)) await identityLog(uid, { chatId, kind: "created", site: "mail.tm", text: `Inbox created${a ? ": " + a[1] : ""}` });
    return;
  }
  if (name === "identity.read_mail" || name === "identity.wait_for_mail") {
    const from = /From: (\S+)/.exec(text)?.[1] ?? "";
    const subject = /Subject: (.*)/.exec(text)?.[1] ?? "";
    const codes = /DETECTED CODES: (.*)/.exec(text)?.[1]?.trim() ?? "none";
    if (!from) return;
    const site = (from.split("@")[1] ?? "unknown").split(".").slice(-2).join(".");
    await identityLog(uid, { chatId, kind: codes !== "none" ? "otp" : "mail", site, text: `${subject}${codes !== "none" ? " — code " + codes : ""}` });
  }
}

/** Which saved connector does a tool name belong to? (github.x -> github, oauth_google.request -> oauth:google ...) */
function brokenOwner(name: string, broken: string[]): string | undefined {
  const src = name.split(".")[0];
  return broken.find((k) => k === src || ("mcp_" + safeId(k.slice(4))) === src || ("oauth_" + safeId(k.slice(6))) === src || ("api_" + safeId(k.slice(4))) === src);
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req, { allowJob: true });
    const uid = String(body.uid);
    const chatId = String(body.chatId || "");
    if (!chatId) return NextResponse.json({ ok: false, text: "chatId is missing." }, { status: 400 });

    // Connectors are ALWAYS read from the server's copy (the client cannot inject its own).
    // Each one is opened separately: a connector whose secret can no longer be read is reported, it does not break the others.
    const chatRef = getAdminDb().collection("users").doc(uid).collection("chats").doc(chatId);
    const stored = clean(((await chatRef.get()).data() as { connectors?: unknown } | undefined)?.connectors);
    const { connectors, broken } = await resolveConnectorsSafe(uid, stored);
    // The address the agent needs when it hands the owner a sign-in button from the chat.
    let baseUrl: string | undefined;
    try { baseUrl = appBaseUrl(req); } catch { baseUrl = undefined; }
    const ctx = makeCtx(uid, chatId, { baseUrl, origin: new URL(req.url).origin });

    if (body.action === "list") {
      const cat = await buildCatalog(connectors, ctx);
      return NextResponse.json({ ...cat, errors: [...cat.errors, ...broken.map((k) => `${k} — saved login can't be read (server key changed). Reconnect it in Connectors.`)], broken });
    }

    if (body.action === "call") {
      const name = String(body.name || "");
      // Trial-only: executing tools needs a plan/trial. connect.* is settings
      // (connecting an app) and stays open; listing tools stays open above.
      if (!name.startsWith("connect.")) await assertPaidAccess(uid);
      const owner = brokenOwner(name, broken);
      if (owner) {
        return NextResponse.json({ ok: false, text: `The saved login for "${owner}" can't be read any more (the server's encryption key changed). Tell the user: open Connectors and press Reconnect for it.` });
      }
      const r = await callTool(connectors, name, body.args, body.approved === true, { force: body.force === true, ctx });
      if (r.ok && r.risk === "write") {
        // connect.* arguments can hold an API key or token: only the service name is logged.
        const shown = name.startsWith("connect.") ? JSON.stringify({ name: (body.args as { name?: unknown } | undefined)?.name ?? "" }) : JSON.stringify(body.args ?? {}).slice(0, 220);
        await audit(uid, { kind: "tool_write", chatId, text: `${name} ${shown} approved=${body.approved === true} tainted=${body.force === true}` });
      }
      if (r.ok && name.startsWith("identity.")) await logIdentityTool(uid, chatId, name, r.text);
      return NextResponse.json(r);
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, text: publicError(err, "Tool request failed.") }, { status: requestStatus(err) });
  }
}
