// Resend webhook signature (Svix-style HMAC over the raw body). Pure node:crypto.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Svix-style signature check over the RAW body. Constant-time, 5-minute window. */
export function verifyResendSignature(secret: string, headers: { id: string; timestamp: string; signature: string }, rawBody: string, nowMs = Date.now()): boolean {
  try {
    const ts = Number(headers.timestamp);
    if (!headers.id || !Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 300) return false;
    const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
    const expected = createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${rawBody}`).digest();
    for (const part of String(headers.signature ?? "").split(" ")) {
      const [version, sig] = part.split(",");
      if (version !== "v1" || !sig) continue;
      const given = Buffer.from(sig, "base64");
      if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
    }
    return false;
  } catch {
    return false;
  }
}
