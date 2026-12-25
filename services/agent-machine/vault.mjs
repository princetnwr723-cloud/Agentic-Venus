// Venus Vault — Prince's own key store. No bridge, no Cloudflare secrets.
//
// Design (docs/NO_BRIDGE_VENUS_VAULT.md):
//  - A random 256-bit Data Key (DEK) encrypts every secret with AES-256-GCM.
//    Ciphertext is bound to the secret name via AAD: a blob cannot be moved
//    to another slot.
//  - The DEK itself is never stored plain. It is WRAPPED three ways:
//      1. Prince's passphrase (PBKDF2-HMAC-SHA256, 600k rounds, random salt)
//      2. A printed recovery code (shown once at init, Prince keeps offline)
//      3. Optionally a machine key file on the agent machine (0600), so the
//         machine can reboot unattended. This is the ONLY bootstrap secret,
//         and it lives on Prince's own machine — not Cloudflare, not Firebase.
//  - The vault file (vault.json) contains ONLY ciphertext + metadata. It is
//    safe to back up to Firebase/GitHub: without passphrase/recovery/machine
//    key it is noise.
//  - Every set/get/rotate appends a hash-chained audit entry (names and
//    times only, never values). Tampering with history breaks the chain.
//  - Rotation: rewrap = new passphrase/recovery/machine key, secrets untouched.
//    Secret rotation = set() again, version bumps, old version kept sealed
//    until purge() so a bad rotation can roll back.
//  - User API keys are NOT in this vault. They stay on the user's device /
//    in the user's own encrypted slot, decrypted only inside their job.

import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

export const PBKDF2_ROUNDS = 600_000;
const b64 = (buf) => Buffer.from(buf).toString("base64");
const unb64 = (s) => Buffer.from(String(s), "base64");

function sealWith(key, plain, aad) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv: b64(iv), ct: b64(ct), tag: b64(c.getAuthTag()) };
}
function openWith(key, sealed, aad) {
  const d = createDecipheriv("aes-256-gcm", key, unb64(sealed.iv));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(unb64(sealed.tag));
  return Buffer.concat([d.update(unb64(sealed.ct)), d.final()]);
}
const kekFromPassphrase = (passphrase, salt) =>
  pbkdf2Sync(String(passphrase), salt, PBKDF2_ROUNDS, 32, "sha256");
const kekFromRecovery = (code, salt) =>
  pbkdf2Sync(String(code).replace(/[^A-Za-z0-9]/g, "").toUpperCase(), salt, PBKDF2_ROUNDS, 32, "sha256");

export function newRecoveryCode() {
  const raw = randomBytes(20).toString("hex").toUpperCase();
  return raw.match(/.{4}/g).join("-"); // XXXX-XXXX-... printed once, kept offline
}
export function newMachineKey() { return b64(randomBytes(32)); }

/** Create an empty vault. Returns { vault, recoveryCode } — show the code ONCE. */
export function initVault(passphrase, { machineKey } = {}) {
  if (!passphrase || String(passphrase).length < 12) {
    throw new Error("Vault passphrase must be at least 12 characters. Use a sentence only Prince knows.");
  }
  const dek = randomBytes(32);
  const salt = randomBytes(16);
  const recoveryCode = newRecoveryCode();
  const vault = {
    format: "venus-vault-v1",
    createdAt: new Date().toISOString(),
    salt: b64(salt),
    wraps: {
      passphrase: sealWith(kekFromPassphrase(passphrase, salt), dek, "venus-vault:dek:passphrase"),
      recovery: sealWith(kekFromRecovery(recoveryCode, salt), dek, "venus-vault:dek:recovery"),
      ...(machineKey ? { machine: sealWith(unb64(machineKey), dek, "venus-vault:dek:machine") } : {}),
    },
    secrets: {},   // name -> { version, updatedAt, sealed, previous? }
    audit: [],     // hash-chained, names/times only
  };
  appendAudit(vault, "init", "-");
  return { vault, recoveryCode };
}

function unwrapDek(vault, kind, credential) {
  const salt = unb64(vault.salt);
  const wrap = vault.wraps?.[kind];
  if (!wrap) throw new Error(`Vault has no ${kind} wrap.`);
  const kek = kind === "passphrase" ? kekFromPassphrase(credential, salt)
    : kind === "recovery" ? kekFromRecovery(credential, salt)
    : unb64(credential);
  try { return openWith(kek, wrap, `venus-vault:dek:${kind}`); }
  catch { throw new Error(`Vault unlock failed (${kind}). Wrong credential — nothing was decrypted.`); }
}

/** Unlock with passphrase OR recovery code OR machine key. DEK stays in memory only. */
export function unlockVault(vault, { passphrase, recoveryCode, machineKey } = {}) {
  const dek = passphrase ? unwrapDek(vault, "passphrase", passphrase)
    : recoveryCode ? unwrapDek(vault, "recovery", recoveryCode)
    : machineKey ? unwrapDek(vault, "machine", machineKey)
    : (() => { throw new Error("Vault is locked: passphrase, recovery code, or machine key required."); })();
  return new VaultSession(vault, dek);
}

export class VaultSession {
  #dek;
  constructor(vault, dek) { this.vault = vault; this.#dek = dek; this.unlockedAt = Date.now(); }
  lock() { this.#dek?.fill(0); this.#dek = null; }
  #require() { if (!this.#dek) throw new Error("Vault session is locked."); return this.#dek; }

  set(name, value) {
    const dek = this.#require();
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) throw new Error(`Bad secret name: ${name}`);
    if (!value) throw new Error("Refusing to store an empty secret.");
    const prev = this.vault.secrets[name];
    this.vault.secrets[name] = {
      version: (prev?.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      sealed: sealWith(dek, Buffer.from(String(value), "utf8"), `venus-vault:secret:${name}`),
      ...(prev ? { previous: { version: prev.version, sealed: prev.sealed } } : {}),
    };
    appendAudit(this.vault, "set", name);
    return this.vault.secrets[name].version;
  }
  get(name) {
    const dek = this.#require();
    const entry = this.vault.secrets[name];
    if (!entry) return null;
    const plain = openWith(dek, entry.sealed, `venus-vault:secret:${name}`).toString("utf8");
    appendAudit(this.vault, "get", name);
    return plain;
  }
  /** All secrets as an env object, memory only — for the agent machine process. */
  env() {
    const out = {};
    for (const name of Object.keys(this.vault.secrets)) out[name] = this.get(name);
    return out;
  }
  names() {
    return Object.entries(this.vault.secrets).map(([name, e]) =>
      ({ name, version: e.version, updatedAt: e.updatedAt }));
  }
  rollback(name) {
    const dek = this.#require();
    const entry = this.vault.secrets[name];
    if (!entry?.previous) throw new Error(`No previous version for ${name}.`);
    this.vault.secrets[name] = {
      version: entry.version + 1, updatedAt: new Date().toISOString(),
      sealed: entry.previous.sealed,
    };
    appendAudit(this.vault, "rollback", name);
  }
  purgePrevious(name) {
    this.#require();
    if (this.vault.secrets[name]) delete this.vault.secrets[name].previous;
    appendAudit(this.vault, "purge-previous", name);
  }
  /** Rewrap the DEK: new passphrase and/or recovery code and/or machine key. Secrets untouched. */
  rewrap({ passphrase, recoveryCode, machineKey } = {}) {
    const dek = this.#require();
    const salt = unb64(this.vault.salt);
    if (passphrase) {
      if (String(passphrase).length < 12) throw new Error("Vault passphrase must be at least 12 characters.");
      this.vault.wraps.passphrase = sealWith(kekFromPassphrase(passphrase, salt), dek, "venus-vault:dek:passphrase");
    }
    if (recoveryCode) this.vault.wraps.recovery = sealWith(kekFromRecovery(recoveryCode, salt), dek, "venus-vault:dek:recovery");
    if (machineKey) this.vault.wraps.machine = sealWith(unb64(machineKey), dek, "venus-vault:dek:machine");
    appendAudit(this.vault, "rewrap", "-");
  }
}

export function appendAudit(vault, action, name) {
  const prev = vault.audit[vault.audit.length - 1]?.hash ?? "genesis";
  const entry = { at: new Date().toISOString(), action, name, prev };
  entry.hash = createHash("sha256").update(JSON.stringify(entry)).digest("hex");
  vault.audit.push(entry);
  return entry;
}
export function verifyAudit(vault) {
  let prev = "genesis";
  for (const e of vault.audit) {
    if (e.prev !== prev) return false;
    const { hash, ...rest } = e;
    const want = createHash("sha256").update(JSON.stringify(rest)).digest("hex");
    if (!timingSafeEqual(Buffer.from(hash), Buffer.from(want))) return false;
    prev = hash;
  }
  return true;
}
/** Ciphertext-only check: a vault file must never contain a known plaintext. */
export function vaultContainsPlaintext(vault, needle) {
  return JSON.stringify(vault).includes(needle);
}
