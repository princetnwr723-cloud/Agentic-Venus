// Tijori crypto — browser side, format-compatible with services/agent-machine/vault.mjs
// AES-256-GCM, PBKDF2-HMAC-SHA256 600k, AAD-bound names. Plaintext never leaves memory.
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
export const PBKDF2_ROUNDS = 600_000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));

async function kek(passphrase, salt, recovery = false) {
  const material = recovery
    ? String(passphrase).replace(/[^A-Za-z0-9]/g, "").toUpperCase()
    : String(passphrase);
  const base = await subtle.importKey("raw", enc.encode(material), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ROUNDS, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const rawKey = (bytes) => subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);

async function seal(key, plainBytes, aad) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const out = new Uint8Array(await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, plainBytes));
  // WebCrypto appends the 16-byte tag; node vault stores ct/tag separately.
  return { iv: b64(iv), ct: b64(out.slice(0, -16)), tag: b64(out.slice(-16)) };
}
async function open(key, sealed, aad) {
  const ct = unb64(sealed.ct), tag = unb64(sealed.tag);
  const joined = new Uint8Array(ct.length + tag.length);
  joined.set(ct); joined.set(tag, ct.length);
  return new Uint8Array(await subtle.decrypt(
    { name: "AES-GCM", iv: unb64(sealed.iv), additionalData: enc.encode(aad) }, key, joined));
}

export function newRecoveryCode() {
  const raw = [...globalThis.crypto.getRandomValues(new Uint8Array(20))]
    .map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return raw.match(/.{4}/g).join("-");
}

export async function initTijori(passphrase, kind = "owner") {
  if (!passphrase || String(passphrase).length < 12)
    throw new Error("Passphrase must be at least 12 characters. Use a sentence only you know.");
  const dek = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const recoveryCode = newRecoveryCode();
  const vault = {
    format: "venus-vault-v1", kind, createdAt: new Date().toISOString(),
    salt: b64(salt),
    wraps: {
      passphrase: await seal(await kek(passphrase, salt), dek, "venus-vault:dek:passphrase"),
      recovery: await seal(await kek(recoveryCode, salt, true), dek, "venus-vault:dek:recovery"),
    },
    secrets: {}, audit: [],
  };
  await appendAudit(vault, "init", "-");
  return { vault, recoveryCode, session: new TijoriSession(vault, dek) };
}

export async function unlockTijori(vault, { passphrase, recoveryCode } = {}) {
  const salt = unb64(vault.salt);
  const kind = passphrase ? "passphrase" : "recovery";
  const cred = passphrase || recoveryCode;
  if (!cred) throw new Error("Passphrase or recovery code required.");
  try {
    const dek = await open(await kek(cred, salt, kind === "recovery"),
      vault.wraps[kind], `venus-vault:dek:${kind}`);
    return new TijoriSession(vault, dek);
  } catch { throw new Error("Unlock failed. Wrong passphrase or recovery code — nothing was decrypted."); }
}

export async function appendAudit(vault, action, name) {
  const prev = vault.audit?.at(-1)?.hash ?? "genesis";
  const entry = { at: new Date().toISOString(), action, name, prev };
  const hash = await subtle.digest("SHA-256", enc.encode(JSON.stringify(entry)));
  entry.hash = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  vault.audit = [...(vault.audit ?? []), entry].slice(-500);
  return entry;
}

export class TijoriSession {
  #dek;
  constructor(vault, dek) { this.vault = vault; this.#dek = dek; }
  lock() { this.#dek?.fill(0); this.#dek = null; }
  get locked() { return !this.#dek; }
  #key() {
    if (!this.#dek) throw new Error("Tijori is locked.");
    return rawKey(this.#dek);
  }
  async set(name, value) {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) throw new Error(`Bad key name: ${name}`);
    if (!String(value ?? "").trim()) throw new Error("Refusing to store an empty key.");
    const prev = this.vault.secrets[name];
    this.vault.secrets[name] = {
      version: (prev?.version ?? 0) + 1, updatedAt: new Date().toISOString(),
      sealed: await seal(await this.#key(), enc.encode(String(value).trim()), `venus-vault:secret:${name}`),
      ...(prev ? { previous: { version: prev.version, sealed: prev.sealed } } : {}),
    };
    await appendAudit(this.vault, prev ? "rotate" : "set", name);
    return this.vault.secrets[name].version;
  }
  async test(name) {
    const entry = this.vault.secrets[name];
    if (!entry) return { ok: false, reason: "Not saved yet." };
    const plain = dec.decode(await open(await this.#key(), entry.sealed, `venus-vault:secret:${name}`));
    await appendAudit(this.vault, "test", name);
    return { ok: plain.length >= 4, length: plain.length, version: entry.version };
  }
  async rollback(name) {
    const entry = this.vault.secrets[name];
    if (!entry?.previous) throw new Error(`No previous version for ${name}.`);
    this.vault.secrets[name] = {
      version: entry.version + 1, updatedAt: new Date().toISOString(), sealed: entry.previous.sealed,
    };
    await appendAudit(this.vault, "rollback", name);
  }
  async rewrap({ passphrase, recoveryCode } = {}) {
    if (!this.#dek) throw new Error("Tijori is locked.");
    const salt = unb64(this.vault.salt);
    if (passphrase) {
      if (String(passphrase).length < 12) throw new Error("Passphrase must be at least 12 characters.");
      this.vault.wraps.passphrase = await seal(await kek(passphrase, salt), this.#dek, "venus-vault:dek:passphrase");
    }
    if (recoveryCode)
      this.vault.wraps.recovery = await seal(await kek(recoveryCode, salt, true), this.#dek, "venus-vault:dek:recovery");
    await appendAudit(this.vault, "rewrap", "-");
  }
  names() {
    return Object.entries(this.vault.secrets).map(([name, e]) =>
      ({ name, version: e.version, updatedAt: e.updatedAt, hasPrevious: Boolean(e.previous) }));
  }
}
