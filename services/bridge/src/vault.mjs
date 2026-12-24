// User model-key resolution for the bridge (Kadam 2).
//
// How user keys are stored today (lib/vault.ts + lib/vault-crypto.ts):
//   users/{uid}                 apiKeys: { openai: "vault:provider.openai#ab12", … }
//                               (placeholders only — the browser never holds a key)
//   users/{uid}/vault/{docId}   { name, v, iv, ct, tag }  AES-256-GCM,
//                               AAD = "{uid}:{name}", docId = sha256("{uid}:{name}")[0:40]
//   chats/{chatId}              provider + model the user chose for that coworker
//
// The bridge can open the SAME ciphertext with WebCrypto when Prince sets the
// same VAULT_KEY (and VAULT_KEY_OLD, if any) as a Worker secret. The plain key
// exists only in Worker memory for the length of one request and then in the
// sandbox env (memory of that user's own computer) — never in Firestore,
// never in a job document, never logged.
//
// Backup model: a second saved provider key, Prince's platform backup
// (MODEL_BACKUP_PROVIDER / MODEL_BACKUP_API_KEY / MODEL_BACKUP /
// MODEL_BACKUP_BASE_URL secrets), or the platform key when the primary is
// the user's own (and vice versa). Injected as VENUS_BACKUP_MODEL_*; the
// brain falls over to it on primary failure/limit/timeout.
//
// Resolution order for a job (first hit wins):
//   1. the chat's provider key from the user's vault (their own key, their
//      chosen model) — needs VAULT_KEY on the bridge;
//   2. Prince's platform key: MODEL_PROVIDER / MODEL_API_KEY / MODEL /
//      MODEL_BASE_URL Worker secrets (only if he chooses to set them);
//   3. nothing — the sandbox brain then fails calmly with "no key connected".
// Plan-engine providers (claudeplan / chatgptplan / chatgpt) have no API key
// by design; they fall through to the platform key or the calm failure, and
// keep working through the existing app path. That gate is documented in
// docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md — it is not faked here.

import { fsGet } from "./firestore.mjs";

const enc = new TextEncoder();

const b64ToBytes = (s) => {
  const bin = atob(String(s).replace(/\s/g, ""));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export async function vaultDocId(uid, name) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${uid}:${name}`)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).slice(0, 20).join("");
}

/** Key ring mirroring lib/vault-crypto.ts loadKeys: VAULT_KEY, VAULT_KEY_OLD, HKDF(ROUTINE_RUNNER_SECRET). */
export async function vaultKeyRing(env) {
  const keys = [];
  const add = async (raw) => {
    const bytes = b64ToBytes(raw.trim());
    if (bytes.length !== 32) return;
    keys.push(await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["decrypt"]));
  };
  if (env.VAULT_KEY?.trim()) await add(env.VAULT_KEY).catch(() => {});
  for (const part of String(env.VAULT_KEY_OLD ?? "").split(",")) {
    if (part.trim()) await add(part).catch(() => {});
  }
  if (env.ROUTINE_RUNNER_SECRET) {
    // Same derivation as the server: HKDF-SHA256(secret, salt, info, 32).
    const base = await crypto.subtle.importKey("raw", enc.encode(env.ROUTINE_RUNNER_SECRET), "HKDF", false, ["deriveKey"]);
    keys.push(await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode("agenticvenus-vault-salt"), info: enc.encode("agenticvenus-vault-v1") },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"],
    ));
  }
  return keys;
}

/** Open one vault secret. Returns the plain text or null (missing/unreadable). Never throws, never logs. */
export async function vaultGet(env, uid, name, fetchFn = fetch) {
  const doc = await fsGet(env, `users/${uid}/vault/${await vaultDocId(uid, name)}`, fetchFn).catch(() => null);
  if (!doc?.iv || !doc?.ct || !doc?.tag) return null;
  const iv = b64ToBytes(doc.iv);
  const sealed = new Uint8Array([...b64ToBytes(doc.ct), ...b64ToBytes(doc.tag)]); // WebCrypto wants ct||tag
  for (const key of await vaultKeyRing(env)) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(`${uid}:${name}`) }, key, sealed,
      );
      return new TextDecoder().decode(plain);
    } catch { /* try the next key in the ring */ }
  }
  return null;
}

const KEY_PROVIDERS = new Set([
  "openai", "openrouter", "anthropic", "gemini", "grok", "mistral",
  "groq", "deepseek", "perplexity", "apinex", "opencode",
]);

const platformModel = (env) => (env.MODEL_API_KEY?.trim() && env.MODEL_PROVIDER?.trim() ? {
  provider: String(env.MODEL_PROVIDER).trim().toLowerCase(),
  apiKey: env.MODEL_API_KEY.trim(),
  model: String(env.MODEL ?? "").trim(),
  baseUrl: String(env.MODEL_BASE_URL ?? "").trim(),
  source: "platform",
} : null);

const platformBackupModel = (env) => (env.MODEL_BACKUP_API_KEY?.trim() && env.MODEL_BACKUP_PROVIDER?.trim() ? {
  provider: String(env.MODEL_BACKUP_PROVIDER).trim().toLowerCase(),
  apiKey: env.MODEL_BACKUP_API_KEY.trim(),
  model: String(env.MODEL_BACKUP ?? "").trim(),
  baseUrl: String(env.MODEL_BACKUP_BASE_URL ?? "").trim(),
  source: "platform-backup",
} : null);

/** Every usable model for this user, best first: chat's provider, other saved
 *  providers, platform key, platform backup. Deduped by provider+key. */
async function modelCandidates(env, uid, chatId, fetchFn) {
  const [chat, user] = await Promise.all([
    chatId ? fsGet(env, `users/${uid}/chats/${chatId}`, fetchFn).catch(() => null) : null,
    fsGet(env, `users/${uid}`, fetchFn).catch(() => null),
  ]);
  const saved = user?.apiKeys ?? {};
  const wanted = [chat?.provider, ...Object.keys(saved)]
    .filter((p, i, a) => p && KEY_PROVIDERS.has(p) && a.indexOf(p) === i);
  const out = [];
  for (const provider of wanted) {
    if (!saved[provider]) continue;
    const apiKey = await vaultGet(env, uid, `provider.${provider}`, fetchFn);
    if (apiKey) {
      out.push({
        provider, apiKey, source: "user-vault",
        model: provider === chat?.provider ? String(chat?.model ?? "") : "",
        baseUrl: "",
      });
    }
  }
  for (const m of [platformModel(env), platformBackupModel(env)]) if (m) out.push(m);
  return out.filter((m, i, a) => a.findIndex((x) => x.provider === m.provider && x.apiKey === m.apiKey) === i);
}

/**
 * Resolve { provider, apiKey, model, baseUrl, source } for one user's job.
 * `chatId` picks the coworker's chosen provider/model; without a chat (or a
 * key for it) any saved provider key is used, then the platform key.
 */
export async function resolveModelForJob(env, uid, chatId, fetchFn = fetch) {
  const candidates = await modelCandidates(env, uid, chatId, fetchFn);
  // Platform backup is a backup, never the primary while anything else exists.
  return candidates.find((m) => m.source !== "platform-backup") ?? candidates[0] ?? null;
}

/** Primary + backup in one resolution (sandbox create). */
export async function resolveModelsForJob(env, uid, chatId, fetchFn = fetch) {
  const candidates = await modelCandidates(env, uid, chatId, fetchFn);
  const primary = candidates.find((m) => m.source !== "platform-backup") ?? candidates[0] ?? null;
  const backup = primary
    ? candidates.find((m) => !(m.provider === primary.provider && m.apiKey === primary.apiKey)) ?? null
    : null;
  return { primary, backup };
}

/** The backup model for the same job: the next candidate that is not the primary. */
export async function resolveBackupModelForJob(env, uid, chatId, primary, fetchFn = fetch) {
  if (!primary) return null;
  const candidates = await modelCandidates(env, uid, chatId, fetchFn);
  return candidates.find((m) => !(m.provider === primary.provider && m.apiKey === primary.apiKey)) ?? null;
}

/** Sandbox env for the brain. Empty object when no key resolves (calm failure inside). */
export function modelEnvs(resolved, env, backup = null) {
  if (!resolved) return {};
  return {
    VENUS_MODEL_PROVIDER: resolved.provider,
    VENUS_MODEL_API_KEY: resolved.apiKey,
    ...(resolved.model ? { VENUS_MODEL: resolved.model } : {}),
    ...(resolved.baseUrl ? { VENUS_MODEL_BASE_URL: resolved.baseUrl } : {}),
    ...(backup ? {
      VENUS_BACKUP_MODEL_PROVIDER: backup.provider,
      VENUS_BACKUP_MODEL_API_KEY: backup.apiKey,
      ...(backup.model ? { VENUS_BACKUP_MODEL: backup.model } : {}),
      ...(backup.baseUrl ? { VENUS_BACKUP_MODEL_BASE_URL: backup.baseUrl } : {}),
    } : {}),
    ...(env.SEARCH_API_KEY?.trim()
      ? { VENUS_SEARCH_API_KEY: String(env.SEARCH_API_KEY).trim(),
          VENUS_SEARCH_PROVIDER: String(env.SEARCH_PROVIDER ?? "tavily").trim() }
      : {}),
  };
}
