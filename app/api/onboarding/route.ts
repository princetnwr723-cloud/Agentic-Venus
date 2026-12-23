import { NextResponse } from "next/server";
import { verifyUser } from "@/lib/server-auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { nextOnboardingState, parseOnboardingServerState } from "@/lib/onboarding-core";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 30;

// Durable per-account first-run state at users/{uid}.onboarding = { state, at }.
// This is what stops the setup panel reappearing on every app open: iOS
// home-screen storage is separate and evictable, the account record is not.
// The browser never touches the document directly; it goes through here.
const ref = (uid: string) => getAdminDb().collection("users").doc(uid);
const fail = (m: string, s = 500) => NextResponse.json({ error: m }, { status: s });
const status = (e: unknown) => (e instanceof Error && /sign in|Session missing|token|auth/i.test(e.message) ? 401 : 400);

export async function GET(req: Request) {
  try {
    const { uid } = await verifyUser(req, new URL(req.url).searchParams.get("uid") ?? undefined);
    const data = (await ref(uid).get()).data() as { onboarding?: unknown } | undefined;
    return NextResponse.json({ state: parseOnboardingServerState(data?.onboarding) });
  } catch (e) { return fail(publicError(e, "Could not load setup state."), status(e)); }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { uid } = await verifyUser(req, body.uid);
    const incoming = parseOnboardingServerState(body.state);
    if (!incoming) return fail('state must be "seen", "skipped" or "done".', 400);
    const doc = ref(uid);
    const data = (await doc.get()).data() as { onboarding?: unknown } | undefined;
    const state = nextOnboardingState(parseOnboardingServerState(data?.onboarding), incoming);
    if (state !== parseOnboardingServerState(data?.onboarding)) {
      await doc.set({ onboarding: { state, at: Date.now() } }, { merge: true });
    }
    return NextResponse.json({ state });
  } catch (e) { return fail(publicError(e, "Could not save setup state."), status(e)); }
}
