// Verifies a Paddle webhook. No other imports on purpose, so it can be tested on its own (scripts/tests/paddle.test.mjs).
// Header: "ts=<unix seconds>;h1=<hex>". h1 = HMAC-SHA256 of `${ts}:${raw body}` with the notification secret.
import { createHmac, timingSafeEqual } from "crypto";

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function verifyPaddleSignature(raw: string, header: string, secret: string, now = Date.now()): boolean {
  if (secret.length < 16 || !header) return false;
  const parts = header.split(";").map((x) => x.trim());
  const ts = parts.find((x) => x.startsWith("ts="))?.slice(3) ?? "";
  const sigs = parts.filter((x) => x.startsWith("h1=")).map((x) => x.slice(3));
  if (!/^\d+$/.test(ts) || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(ts)) > 300) return false; // replay window: 5 minutes
  const want = createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex");
  return sigs.some((g) => same(g, want));
}
