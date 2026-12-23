import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { authFromRequest } from "@/lib/job-token";
import { getAdminDb } from "@/lib/firebase-admin";
import { audit } from "@/lib/audit";
import { isPlaceholder, vaultDelete, vaultPut } from "@/lib/vault";
import { cleanLoginValue, loginSiteKey, loginValueError, mergeSavedLogin, VAULT_SUFFIX, type LoginFieldKind } from "@/lib/login-card-core";
import { looksLikeE2bKey, providerKeyError } from "@/lib/onboarding-core";
import { publicError } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (m: string, s = 500) => NextResponse.json({ error: m }, { status: s });
const PROVIDER = /^[a-z0-9]{2,20}$/;
const CONN = /^conn\.[a-z0-9]{6,40}\.[a-z0-9_:]{1,40}$/;
const CRED = /^cred\.([a-z0-9]{1,60})\.(e|u|ph|p|otp)$/;
const safeKind = (k: string) => k.toLowerCase().replace(/[^a-z0-9:]+/g, "_").slice(0, 40);
const LOGIN_FIELDS = ["email", "username", "phone", "password"] as const;

export async function POST(req: Request) {
  try {
    if (Number(req.headers.get("content-length") || 0) > 64 * 1024) return fail("Request body is too large.", 413);
    const body = await req.json();
    const auth = await authFromRequest(req, body.uid);
    if (auth.job) return fail("Background jobs cannot touch the vault.", 403);
    const uid = auth.uid;
    const userRef = getAdminDb().collection("users").doc(uid);
    const name = String(body.name || "");

    switch (String(body.action || "")) {
      case "set": {
        const value = typeof body.value === "string" ? body.value.trim() : "";
        if (!value || isPlaceholder(value)) return fail("Nothing to save.", 400);
        let ph: string;
        const prov = /^provider\.([a-z0-9]+)$/.exec(name);
        if (prov && prov[1] === "chatgpt") return fail("Use “Sign in with ChatGPT” in Settings.", 400);
        if (prov && PROVIDER.test(prov[1])) {
          // A wrong-provider / placeholder paste must fail here, not look "connected"
          // and break every chat later (onboarding and Settings share this route).
          const err = providerKeyError(prov[1], value);
          if (err) return fail(err, 400);
          ph = await vaultPut(uid, name, value, true);
          await userRef.set({ apiKeys: { [prov[1]]: ph } }, { merge: true });
        } else if (name === "e2b") {
          if (!looksLikeE2bKey(value)) return fail("That does not look like an E2B key. It starts with e2b_ — copy it from your E2B dashboard.", 400);
          ph = await vaultPut(uid, name, value, true);
          await userRef.set({ e2bKey: ph }, { merge: true });
        } else if (CONN.test(name)) {
          if (value.length > 8192) return fail("That value is too long to save.", 400);
          ph = await vaultPut(uid, name, value, false); // the client stores this placeholder in the chat's connectors
        } else return fail("That secret name is not allowed.", 400);
        await audit(uid, { kind: "vault_set", text: name });
        return NextResponse.json({ placeholder: ph });
      }

      case "saveCredential": {
        // Secure login card: exactly the fields the site asked for (email / username / phone /
        // password), each encrypted in its own vault slot. A one-time code is never accepted here.
        // once=true ("Save for next time" unticked): the creds route deletes it after first use.
        // The server checks each value against its own box too: the card is not the only caller,
        // and an email saved into the username slot is the X login loop all over again.
        const site = loginSiteKey(String(body.site || ""));
        const vals = (body.values && typeof body.values === "object" ? body.values : body) as Record<string, unknown>;
        if (vals.otp) return fail("A one-time code is never saved. Enter it on the login card when the site asks.", 400);
        const given: Array<[LoginFieldKind, string]> = [];
        for (const field of LOGIN_FIELDS) {
          const raw = vals[field];
          if (raw === undefined || raw === null || raw === "") continue;
          if (typeof raw !== "string" || isPlaceholder(raw)) return fail("Bad login details.", 400);
          const err = loginValueError(field, raw);
          if (err) return fail(err, 400);
          given.push([field, cleanLoginValue(field, raw)]);
        }
        if (!site || site.length > 40 || !given.length) return fail("Bad login details.", 400);
        // Step saves merge, complete saves replace (mergeSavedLogin): a username card then a
        // password card must keep both, and a password taken early survives the username card.
        const existing = ((await userRef.get()).data() as { pcCredentials?: Record<string, Record<string, unknown>> } | undefined)?.pcCredentials?.[site];
        const merge = mergeSavedLogin(
          existing ? { fields: LOGIN_FIELDS.filter((f) => typeof existing[f] === "string" && existing[f]), once: existing.once === true, onceFields: (Array.isArray(existing.onceFields) ? existing.onceFields : []) as LoginFieldKind[] } : null,
          given.map(([f]) => f), body.once === true);
        const saved: Record<string, string | boolean | string[]> = {};
        for (const f of merge.keep) saved[f] = existing![f] as string;
        for (const [field, v] of given) saved[field] = await vaultPut(uid, `cred.${site}.${VAULT_SUFFIX[field]}`, v);
        saved.once = merge.once;
        saved.onceFields = merge.onceFields;
        await userRef.set({ pcCredentials: { [site]: saved } }, { mergeFields: [`pcCredentials.${site}`] });
        for (const field of LOGIN_FIELDS) {
          if (!merge.keep.includes(field) && !given.some(([f]) => f === field)) await vaultDelete(uid, `cred.${site}.${VAULT_SUFFIX[field]}`).catch(() => {});
        }
        await audit(uid, { kind: "vault_login_saved", text: site });
        return NextResponse.json(saved);
      }

      case "delete": {
        const prov = /^provider\.([a-z0-9]+)$/.exec(name);
        const cred = CRED.exec(name);
        if (prov && prov[1] === "chatgpt") return fail("Use “Disconnect” in the ChatGPT card.", 400);
        if (prov && PROVIDER.test(prov[1])) await userRef.update({ [`apiKeys.${prov[1]}`]: FieldValue.delete() }).catch(() => {});
        else if (name === "e2b") await userRef.update({ e2bKey: FieldValue.delete() }).catch(() => {});
        else if (cred) {
          // Deleting a saved-login slot also drops its reference, or the creds route would
          // keep finding a placeholder that no longer opens and loop on it.
          const field = LOGIN_FIELDS.find((f) => VAULT_SUFFIX[f] === cred[2]) ?? "otp";
          await userRef.update(new FieldPath("pcCredentials", cred[1], field), FieldValue.delete()).catch(() => {});
        }
        else if (!CONN.test(name)) return fail("That secret name is not allowed.", 400);
        await vaultDelete(uid, name);
        await audit(uid, { kind: "vault_delete", text: name });
        return NextResponse.json({ ok: true });
      }

      // Idempotent: encrypts every plaintext secret that still sits in your documents.
      case "migrate": {
        let n = 0;
        const data = ((await userRef.get()).data() ?? {}) as {
          apiKeys?: Record<string, string>; e2bKey?: string;
          pcCredentials?: Record<string, Record<string, unknown>>;
        };
        const set: Record<string, unknown> = {};

        // provider API keys
        let keys: Record<string, string> | null = null;
        for (const [p, v] of Object.entries(data.apiKeys ?? {})) {
          const val = typeof v === "string" ? v.trim() : "";
          if (!val || isPlaceholder(val) || !PROVIDER.test(p)) continue;
          keys = { ...(keys ?? {}), [p]: await vaultPut(uid, `provider.${p}`, val, true) };
          n++;
        }
        if (keys) set.apiKeys = keys;

        // E2B key
        const e2b = typeof data.e2bKey === "string" ? data.e2bKey.trim() : "";
        if (e2b && !isPlaceholder(e2b)) { set.e2bKey = await vaultPut(uid, "e2b", e2b, true); n++; }

        // Saved site logins: ALL fields (username/phone plaintext used to be skipped, so
        // it stayed in the document and migration re-ran on every load). A stored
        // one-time code is dropped, never migrated: it is expired and must not be kept.
        for (const [rawSite, c] of Object.entries(data.pcCredentials ?? {})) {
          const site = loginSiteKey(rawSite);
          if (!site || !c || typeof c !== "object") continue;
          const next: Record<string, unknown> = {};
          let changed = site !== rawSite;
          for (const field of LOGIN_FIELDS) {
            const v = typeof c[field] === "string" ? (c[field] as string) : "";
            if (!v) continue;
            if (isPlaceholder(v)) { next[field] = v; continue; }
            next[field] = await vaultPut(uid, `cred.${site}.${VAULT_SUFFIX[field]}`, v);
            changed = true; n++;
          }
          if (typeof c.once === "boolean") next.once = c.once;
          if (c.otp) { changed = true; await vaultDelete(uid, `cred.${site}.otp`).catch(() => {}); }
          if (!changed) continue;
          if (!Object.keys(next).length) {
            await userRef.update(new FieldPath("pcCredentials", rawSite), FieldValue.delete()).catch(() => {});
            continue;
          }
          await userRef.set({ pcCredentials: { [site]: next } }, { mergeFields: [`pcCredentials.${site}`] });
          if (site !== rawSite) {
            await userRef.update(new FieldPath("pcCredentials", rawSite), FieldValue.delete()).catch(() => {});
          }
        }
        if (Object.keys(set).length) await userRef.set(set, { merge: true });

        // connector tokens inside each chat
        const chats = await userRef.collection("chats").get();
        for (const ch of chats.docs) {
          const conn = ((ch.data() as { connectors?: Record<string, string> }).connectors ?? {});
          const next: Record<string, string> = { ...conn };
          let changed = false;
          for (const [k, v] of Object.entries(conn)) {
            if (k.startsWith("auto:") || typeof v !== "string" || !v || isPlaceholder(v)) continue;
            next[k] = await vaultPut(uid, `conn.${ch.id.toLowerCase()}.${safeKind(k)}`, v, false);
            changed = true;
            n++;
          }
          if (changed) await ch.ref.update({ connectors: next });
        }
        await audit(uid, { kind: "vault_migrate", text: `${n} secrets encrypted` });
        return NextResponse.json({ migrated: n });
      }
      default:
        return fail("Unknown action.", 400);
    }
  } catch (err) {
    return fail(publicError(err, "Vault request failed."));
  }
}
