// Pure VAPID key material (RFC 8292): P-256 keypair in the base64url shapes
// Web Push expects — public key = 65-byte uncompressed point, private = 32-byte
// scalar. No Firestore, no env: lib/web-push-server.ts decides where keys live,
// this file only makes and checks them. Server-only (imports node:crypto);
// never import it from a client component.

import { createECDH } from "crypto";

export type VapidKeys = { publicKey: string; privateKey: string };

const b64u = (b: Buffer) => b.toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");

/** A fresh VAPID keypair. The private scalar is left-padded to 32 bytes:
 *  ECDH hands back a shorter buffer when the scalar starts with zero bytes,
 *  and every consumer (JWT signing, stored docs) expects the full width. */
export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys(); // 65 bytes, 0x04 || x || y
  const priv = ecdh.getPrivateKey();
  const privateKey = priv.length === 32 ? priv : Buffer.concat([Buffer.alloc(32 - priv.length), priv]);
  return { publicKey: b64u(publicKey), privateKey: b64u(privateKey) };
}

/** True only for a well-formed pair whose private scalar really derives the
 *  public point — a half-written or corrupted stored doc must not be trusted,
 *  because pushes signed with a mismatched pair are rejected by every browser. */
export function isValidVapidPair(publicKey: unknown, privateKey: unknown): boolean {
  if (typeof publicKey !== "string" || typeof privateKey !== "string") return false;
  try {
    const pub = fromB64u(publicKey);
    const priv = fromB64u(privateKey);
    if (pub.length !== 65 || pub[0] !== 0x04 || priv.length !== 32) return false;
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

/** The ONLY shape of VAPID material that may leave the server. The API route
 *  returns this; the private key never appears in a response or a log line. */
export function vapidPublicView(keys: VapidKeys): { publicKey: string } {
  return { publicKey: keys.publicKey };
}
