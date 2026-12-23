import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { readBody, requestStatus, publicError } from "@/lib/request";
import { assertPaidAccess } from "@/lib/paid-access-server";
import { resolveValue, vaultDelete, vaultGet, vaultPut } from "@/lib/vault";
import { runBrowser } from "@/lib/browser-server";
import { loginSiteMatches, OTP_CARD_TTL_MS } from "@/lib/login-card-core";

export const runtime = "nodejs";
export const maxDuration = 60;

const profileName = (uid: string, chatId: string, url?: string) => {
  let host = "default";
  try { host = new URL(String(url || "https://default.local")).hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-").slice(0, 70) || "default"; } catch { /* default */ }
  return `browser-profile:${uid.slice(0, 28)}:${chatId.slice(0, 28)}:${host}`.slice(0, 90);
};

/** The saved login for a site, decrypted on the server only. The password never reaches the browser or the model.
 *  Same rules as /api/creds: exact site only (loginSiteMatches — a look-alike name that merely
 *  contains the saved name never gets the password), a one-time login is deleted after this
 *  first read, and a one-time code is handed over once, only while fresh, then deleted. */
const CRED_FIELDS = [["email", "e"], ["username", "u"], ["phone", "ph"], ["password", "p"]] as const;
type Creds = Partial<Record<"email" | "username" | "phone" | "password" | "otp", string>>;
async function credsFor(uid: string, site: string, usedFields: string[] = []): Promise<Creds | undefined> {
  if (!site.trim()) return undefined;
  const userRef = getAdminDb().collection("users").doc(uid);
  const snap = await userRef.get();
  const all = ((snap.data() as { pcCredentials?: Record<string, Record<string, unknown>> } | undefined)?.pcCredentials ?? {});
  const entries = Object.entries(all)
    .filter(([k]) => loginSiteMatches(k, site))
    .sort(([a], [b]) => Number(b === site) - Number(a === site));
  for (const [k, v] of entries) {
    const out: Creds = {};
    for (const [field] of CRED_FIELDS) {
      const ph = v?.[field];
      if (typeof ph === "string" && ph) out[field] = await resolveValue(uid, ph);
    }
    const otpPh = typeof v?.otp === "string" ? v.otp : "";
    const otpFresh = otpPh && typeof v?.otpAt === "number" && Date.now() - v.otpAt <= OTP_CARD_TTL_MS;
    if (otpFresh) out.otp = await resolveValue(uid, otpPh);
    if (!Object.keys(out).length) {
      if (otpPh) {
        await userRef.update(new FieldPath("pcCredentials", k, "otp"), FieldValue.delete()).catch(() => {});
        await userRef.update(new FieldPath("pcCredentials", k, "otpAt"), FieldValue.delete()).catch(() => {});
        await vaultDelete(uid, `cred.${k}.otp`).catch(() => {});
      }
      continue;
    }
    // One-time fields die only when this step actually fills them: reading the username
    // step must not delete a password held for the next screen.
    const onceFields = Array.isArray(v?.onceFields) && v.onceFields.length
      ? (v.onceFields as string[]) : v?.once === true ? CRED_FIELDS.map(([f]) => f as string) : [];
    const consumed = onceFields.filter((f) => out[f as keyof Creds] && (!usedFields.length || usedFields.includes(f)));
    if (consumed.length) {
      for (const f of consumed) {
        await userRef.update(new FieldPath("pcCredentials", k, f), FieldValue.delete()).catch(() => {});
        const suffix = CRED_FIELDS.find(([x]) => x === f)?.[1];
        if (suffix) await vaultDelete(uid, `cred.${k}.${suffix}`).catch(() => {});
      }
      const left = onceFields.filter((f) => !consumed.includes(f));
      await userRef.update(new FieldPath("pcCredentials", k, "onceFields"), left).catch(() => {});
      await userRef.update(new FieldPath("pcCredentials", k, "once"), left.length > 0).catch(() => {});
    }
    if (otpPh) {
      await userRef.update(new FieldPath("pcCredentials", k, "otp"), FieldValue.delete()).catch(() => {});
      await userRef.update(new FieldPath("pcCredentials", k, "otpAt"), FieldValue.delete()).catch(() => {});
      await vaultDelete(uid, `cred.${k}.otp`).catch(() => {});
    }
    return out;
  }
  return undefined;
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req, { allowJob: true });
    const uid = String(body.uid || "");
    await assertPaidAccess(uid); // trial-only: cloud browser work needs a plan/trial
    const chatId = String(body.chatId || "");
    const persistProfile = body.persistProfile !== false && Boolean(uid && chatId);
    let session = body.session ?? null;

    // Persist the complete Playwright storage state server-side. This keeps cookies,
    // localStorage and other browser state across separate browser invocations while
    // never exposing the profile to the model or client storage.
    if (persistProfile) {
      const name = profileName(uid, chatId, body.url || (session as { url?: string } | null)?.url);
      const saved = await vaultGet(uid, name).catch(() => null);
      if (saved) {
        try {
          const parsed = JSON.parse(saved) as { url?: string; cookies?: any[]; storageState?: unknown };
          session = { ...(session || {}), ...parsed, ...(session || {}) };
        } catch { /* ignore corrupt profile; current session wins */ }
      }
    }

    const usedSecretFields = (Array.isArray(body.ops) ? body.ops : [])
      .filter((o: any) => o && (o.op === "secret" || o.op === "secret_label") && typeof o.field === "string").map((o: any) => o.field as string);
    const creds = body.creds ?? (typeof body.credSite === "string" ? await credsFor(uid, body.credSite, usedSecretFields) : undefined);
    const r = await runBrowser({
      session,
      url: typeof body.url === "string" ? body.url : undefined,
      ops: Array.isArray(body.ops) ? body.ops : [],
      creds,
    });

    if (persistProfile) {
      const name = profileName(uid, chatId, r.session.url);
      const safe = JSON.stringify({
        url: r.session.url,
        cookies: r.session.cookies.slice(0, 250),
        storageState: r.session.storageState,
        savedAt: Date.now(),
      });
      if (safe.length <= 700_000) await vaultPut(uid, name, safe);
    }
    return NextResponse.json(r);
  } catch (err) {
    return NextResponse.json({ error: publicError(err, "Browser failed.") }, { status: requestStatus(err) });
  }
}
