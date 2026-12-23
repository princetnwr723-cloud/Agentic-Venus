import { NextResponse } from "next/server";
import { processInbound, resendConfig, verifyResendSignature } from "@/lib/resend-server";
import { runAfter } from "@/lib/channels";

export const runtime = "nodejs";
export const maxDuration = 60;

// Resend inbound webhook ("email.received"). The signature is verified over
// the RAW body before anything is parsed or trusted. Processing (fetch mail,
// route to the coworker, start the always-on run) happens after the 200 so
// Resend never retries a slow delivery; processInbound is idempotent anyway.
export async function POST(req: Request) {
  const cfg = resendConfig();
  if (!cfg) return NextResponse.json({ ok: false, error: "Email is not set up yet." }, { status: 503 });
  const raw = await req.text();
  const ok = verifyResendSignature(cfg.webhookSecret, {
    id: req.headers.get("svix-id") ?? "",
    timestamp: req.headers.get("svix-timestamp") ?? "",
    signature: req.headers.get("svix-signature") ?? "",
  }, raw);
  if (!ok) return NextResponse.json({ ok: false, error: "Bad signature." }, { status: 401 });

  let event: { type?: string; data?: { email_id?: string } } = {};
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: "Bad payload." }, { status: 400 }); }
  if (event.type !== "email.received" || !event.data?.email_id) return NextResponse.json({ ok: true, ignored: true });

  const origin = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(req.url).origin;
  runAfter(processInbound(String(event.data.email_id), origin).catch((e) => console.error("[resend] inbound failed", e)));
  return NextResponse.json({ ok: true });
}
