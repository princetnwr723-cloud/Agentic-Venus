// Pure job-token signing (no Next.js / Firebase), so it can be unit-tested.
//
// Why derivation: ordinary chat must never stop because one optional env var
// (ROUTINE_RUNNER_SECRET) is missing. The token key is HKDF-derived, domain
// separated, from whichever strong server-only secret the deployment already
// has. Verification tries every candidate, so adding/changing one secret
// later does not break tokens already in flight, and legacy tokens signed
// with the raw ROUTINE_RUNNER_SECRET still verify.
import { createHash, createHmac, hkdfSync, timingSafeEqual } from "crypto";

export type JobTokenEnv = {
  ROUTINE_RUNNER_SECRET?: string;
  VAULT_KEY?: string;
  MEETING_BOT_SECRET?: string;
  FIREBASE_PRIVATE_KEY?: string;
};

const MAX_JOB_TTL_MS = 6 * 60 * 60_000;
const validIdentity = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\r\n]/.test(value);

/** Job ids in the wild: run ids ("r" + 24 hex = 25 chars), "grp<id>", pc jobs. Allow them all. */
export const validJobId = (value: unknown): boolean =>
  typeof value === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(value);

/** Repair a malformed job id into a valid, stable one instead of refusing to start. */
export function repairJobId(value: string): string {
  const raw: string = String(value ?? "");
  if (validJobId(raw)) return raw;
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  if (cleaned.length >= 4) return cleaned;
  return "j" + createHash("sha256").update(raw || "job").digest("hex").slice(0, 23);
}

const derive = (material: string): Buffer =>
  Buffer.from(hkdfSync("sha256", material, "agenticvenus-job-token-salt", "agenticvenus-job-token-v1", 32));

/** Every key that may sign/verify, strongest first. Empty = no server secret at all. */
export function jobTokenKeys(env: JobTokenEnv = process.env as JobTokenEnv): Buffer[] {
  const keys: Buffer[] = [];
  const add = (k: Buffer) => { if (!keys.some((x) => x.equals(k))) keys.push(k); };
  for (const raw of [env.ROUTINE_RUNNER_SECRET, env.VAULT_KEY, env.MEETING_BOT_SECRET, env.FIREBASE_PRIVATE_KEY]) {
    const s = String(raw ?? "").trim();
    if (s.length >= 16) add(derive(s));
  }
  // Legacy: tokens signed before derivation used the raw routine secret as the HMAC key.
  const legacy = String(env.ROUTINE_RUNNER_SECRET ?? "");
  if (legacy.length >= 32) add(Buffer.from(legacy));
  return keys;
}

export const jobTokenReady = (env: JobTokenEnv = process.env as JobTokenEnv): boolean => jobTokenKeys(env).length > 0;

const signWith = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest("base64url");

export function signJobCore(uid: string, chatId: string, jobId: string, ttlMs = MAX_JOB_TTL_MS, env: JobTokenEnv = process.env as JobTokenEnv): string {
  const keys = jobTokenKeys(env);
  if (!keys.length) throw new Error("No server secret is available to sign a job token.");
  const u = String(uid ?? "").trim();
  const c = String(chatId ?? "").trim();
  if (!validIdentity(u) || !validIdentity(c)) throw new Error("Cannot issue a job token for an invalid identity.");
  const boundedTtl = Math.min(MAX_JOB_TTL_MS, Math.max(1_000, Number.isFinite(ttlMs) ? ttlMs : MAX_JOB_TTL_MS));
  const body = Buffer.from(JSON.stringify({ u, c, j: repairJobId(jobId), e: Date.now() + boundedTtl })).toString("base64url");
  return `job:${body}.${signWith(keys[0], body)}`;
}

export function verifyJobTokenCore(token: string, env: JobTokenEnv = process.env as JobTokenEnv): { uid: string; chatId: string; jobId: string } | null {
  if (typeof token !== "string" || token.length > 2048 || !token.startsWith("job:")) return null;
  const parts = token.slice(4).split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
  const a = Buffer.from(sig);
  const ok = jobTokenKeys(env).some((key) => {
    const b = Buffer.from(signWith(key, body));
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!ok) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!validIdentity(c.u) || !validIdentity(c.c) || !validJobId(String(c.j ?? ""))) return null;
    if (!Number.isFinite(c.e) || c.e <= Date.now() || c.e > Date.now() + MAX_JOB_TTL_MS + 5_000) return null;
    return { uid: String(c.u), chatId: String(c.c), jobId: String(c.j) };
  } catch { return null; }
}
