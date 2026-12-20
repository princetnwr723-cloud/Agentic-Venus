import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { authFromRequest } from "@/lib/job-token";
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue, vaultDelete } from "@/lib/vault";
import { audit } from "@/lib/audit";
import { readBody, requestStatus } from "@/lib/request";
import { loginSiteMatches, OTP_CARD_TTL_MS } from "@/lib/login-card-core";

export const runtime = "nodejs";
export const maxDuration = 30;

const FIELDS = [["email", "e"], ["username", "u"], ["phone", "ph"], ["password", "p"]] as const;

// The agent types the saved login into the page it is working on (on the visible screen). The AI model never sees it.
// Only the fields the owner entered on the secure login card come back (email / username / phone / password).
// A login saved with "Save for next time" unticked is one-time: it is deleted right after this first read.
// A one-time code rides the same way, once, and only while it is still fresh.
export async function POST(req: Request) {
  try {
    const body = await readBody(req, { allowJob: true, maxBytes: 16 * 1024 });
    const auth = await authFromRequest(req, body.uid);
    if (!auth.job) return NextResponse.json({ error: "Only the running task can use saved logins." }, { status: 403 });
    const asked = String(body.site || "");
    if (!asked.trim()) return NextResponse.json({ error: "No site given." }, { status: 400 });
    const userRef = getAdminDb().collection("users").doc(auth.uid);
    const snap = await userRef.get();
    const all = ((snap.data() as { pcCredentials?: Record<string, Record<string, unknown>> } | undefined)?.pcCredentials ?? {});
    // Exact site only (however it was named: "X" = "x.com"). The old substring match
    // handed a saved password to any look-alike name containing the saved name.
    const entries = Object.entries(all)
      .filter(([k]) => loginSiteMatches(k, asked))
      .sort(([a], [b]) => Number(b === asked) - Number(a === asked));
    for (const [k, v] of entries) {
      const out: Record<string, string> = {};
      for (const [field] of FIELDS) {
        const ph = v?.[field];
        if (typeof ph === "string" && ph) out[field] = await resolveValue(auth.uid, ph);
      }
      const otpPh = typeof v?.otp === "string" ? v.otp : "";
      const otpFresh = otpPh && typeof v?.otpAt === "number" && Date.now() - v.otpAt <= OTP_CARD_TTL_MS;
      if (otpFresh) out.otp = await resolveValue(auth.uid, otpPh);
      if (!Object.keys(out).length) {
        // Nothing usable here (e.g. only an expired code): clear the stale code so it
        // is not kept, and keep looking.
        if (otpPh) {
          await userRef.update(new FieldPath("pcCredentials", k, "otp"), FieldValue.delete()).catch(() => {});
          await userRef.update(new FieldPath("pcCredentials", k, "otpAt"), FieldValue.delete()).catch(() => {});
          await vaultDelete(auth.uid, `cred.${k}.otp`).catch(() => {});
        }
        continue;
      }
      await audit(auth.uid, { kind: "login_used", chatId: auth.chatId, text: k });
      // One-time fields are consumed only when THIS step reads them: reading the username
      // must not delete a password still held for the next screen (and vice versa).
      const onceFields = Array.isArray(v?.onceFields) && v.onceFields.length
        ? (v.onceFields as string[])
        : v?.once === true ? FIELDS.map(([f]) => f as string) : [];
      const usedField = typeof body.field === "string" ? body.field : "";
      const consumed = onceFields.filter((f) => out[f as keyof typeof out] && (!usedField || f === usedField));
      if (consumed.length) {
        for (const f of consumed) {
          await userRef.update(new FieldPath("pcCredentials", k, f), FieldValue.delete()).catch(() => {});
          const suffix = FIELDS.find(([x]) => x === f)?.[1];
          if (suffix) await vaultDelete(auth.uid, `cred.${k}.${suffix}`).catch(() => {});
        }
        const left = onceFields.filter((f) => !consumed.includes(f));
        await userRef.update(new FieldPath("pcCredentials", k, "onceFields"), left).catch(() => {});
        await userRef.update(new FieldPath("pcCredentials", k, "once"), left.length > 0 && FIELDS.every(([f]) => !out[f] || left.includes(f))).catch(() => {});
      }
      if (otpPh) {
        // Only the code is consumed; a permanent saved login stays saved.
        await userRef.update(new FieldPath("pcCredentials", k, "otp"), FieldValue.delete()).catch(() => {});
        await userRef.update(new FieldPath("pcCredentials", k, "otpAt"), FieldValue.delete()).catch(() => {});
        await vaultDelete(auth.uid, `cred.${k}.otp`).catch(() => {});
      }
      return NextResponse.json(out);
    }
    return NextResponse.json({ error: "No saved login for that site." }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed." }, { status: requestStatus(err) });
  }
}
