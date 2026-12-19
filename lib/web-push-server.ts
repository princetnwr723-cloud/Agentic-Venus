// Server-only Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID), no extra package.
// Inert until VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set (generate once with
// `npx web-push generate-vapid-keys`); NEXT_PUBLIC_VAPID_PUBLIC_KEY mirrors the public key.
import { createECDH, createPrivateKey, createSign, hkdfSync, randomBytes, createCipheriv } from "crypto";
import { getAdminDb } from "@/lib/firebase-admin";
import type { BuiltNotification } from "@/lib/notification-core";

const b64u = (b: Buffer) => b.toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");

export type WebSub = { endpoint: string; keys: { p256dh: string; auth: string } };

export function vapidConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

function vapidJwt(endpoint: string): string {
  const aud = new URL(endpoint).origin;
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64u(Buffer.from(JSON.stringify({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: process.env.VAPID_SUBJECT || "mailto:support@agenticvnus.xyz",
  })));
  const unsigned = `${header}.${payload}`;
  const priv = fromB64u(process.env.VAPID_PRIVATE_KEY!);
  const pub = fromB64u(process.env.VAPID_PUBLIC_KEY!);
  const key = createPrivateKey({
    key: {
      kty: "EC", crv: "P-256",
      d: b64u(priv), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)),
    },
    format: "jwk",
  });
  const sig = createSign("sha256").update(unsigned).sign({ key, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${b64u(sig)}`;
}

function encrypt(sub: WebSub, plaintext: Buffer): Buffer {
  const uaPublic = fromB64u(sub.keys.p256dh);
  const authSecret = fromB64u(sub.keys.auth);
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const record = Buffer.concat([plaintext, Buffer.from([2])]); // padding delimiter, last record
  const ciphertext = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, ciphertext]);
}

/** Sends the buddy notification to every browser subscription of the owner. */
export async function webPushToOwner(uid: string, n: BuiltNotification): Promise<number> {
  if (!vapidConfigured()) return 0;
  const snap = await getAdminDb().collection("users").doc(uid).collection("webPush").get().catch(() => null);
  if (!snap?.size) return 0;
  const payload = Buffer.from(JSON.stringify({
    title: n.title, body: n.body, avatarUrl: n.avatarUrl, badgeUrl: n.badgeUrl,
    url: n.url, chatId: n.data.chatId, buddyName: n.data.buddyName,
  }));
  let ok = 0;
  await Promise.all(snap.docs.map(async (d) => {
    const sub = d.data() as WebSub;
    try {
      const r = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
          Authorization: `vapid t=${vapidJwt(sub.endpoint)}, k=${process.env.VAPID_PUBLIC_KEY}`,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: "21600", Urgency: "high",
        },
        body: new Uint8Array(encrypt(sub, payload)),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok || r.status === 201) ok++;
      else if (r.status === 404 || r.status === 410) await d.ref.delete().catch(() => {});
    } catch { /* one dead subscription never blocks the rest */ }
  }));
  return ok;
}
