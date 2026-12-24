// Kadam 1 — bridge webhook verification + handlers (mocked Firestore/E2B fetch).
// Signatures are produced the way Whop/Resend/Firebase produce them, using
// node:crypto here and WebCrypto in the bridge — cross-implementation proof.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, createSign } from "node:crypto";
import {
  verifyWhopSignature, verifyResendSignature, verifyFirebaseIdToken, _resetJwksCache,
} from "../../services/bridge/src/verify.mjs";
import { handleWhop, enqueueJob } from "../../services/bridge/src/index.mjs";
import { toFsFields, fromFsFields } from "../../services/bridge/src/firestore.mjs";

const nowSec = () => Math.floor(Date.now() / 1000);

test("whop signature: valid passes, tampered/stale/wrong-secret fail", async () => {
  const secret = "ws_test_secret_123456";
  const raw = JSON.stringify({ type: "payment.succeeded", data: {} });
  const id = "msg_1", ts = String(nowSec());
  const sig = "v1," + createHmac("sha256", secret).update(`${id}.${ts}.${raw}`).digest("base64");
  assert.equal(await verifyWhopSignature(raw, { id, timestamp: ts, signature: sig }, secret), true);
  assert.equal(await verifyWhopSignature(raw + " ", { id, timestamp: ts, signature: sig }, secret), false);
  assert.equal(await verifyWhopSignature(raw, { id, timestamp: ts, signature: sig }, "ws_other_secret_999"), false);
  const staleTs = String(nowSec() - 3600);
  const staleSig = "v1," + createHmac("sha256", secret).update(`${id}.${staleTs}.${raw}`).digest("base64");
  assert.equal(await verifyWhopSignature(raw, { id, timestamp: staleTs, signature: staleSig }, secret), false);
});

test("resend signature: valid passes, tampered fails", async () => {
  const key = Buffer.from("0123456789abcdef0123456789abcdef");
  const secret = "whsec_" + key.toString("base64");
  const raw = JSON.stringify({ type: "email.received", data: { email_id: "e1" } });
  const id = "msg_2", ts = String(nowSec());
  const sig = "v1," + createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  assert.equal(await verifyResendSignature(raw, { id, timestamp: ts, signature: sig }, secret), true);
  assert.equal(await verifyResendSignature(raw.replace("e1", "e2"), { id, timestamp: ts, signature: sig }, secret), false);
});

test("firebase ID token: real RS256/JWKS verify, wrong project/expired/tampered fail", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  jwk.kid = "test-kid-1"; jwk.alg = "RS256"; jwk.use = "sig";
  _resetJwksCache();
  const fetchFn = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });
  const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const make = (payload) => {
    const h = b64url({ alg: "RS256", kid: "test-kid-1" });
    const p = b64url(payload);
    const signer = createSign("RSA-SHA256");
    signer.update(`${h}.${p}`);
    return `${h}.${p}.${signer.sign(privateKey).toString("base64url")}`;
  };
  const base = {
    iss: "https://securetoken.google.com/proj-1", aud: "proj-1", sub: "uid-9",
    iat: nowSec() - 10, exp: nowSec() + 3500, email: "a@example.com",
  };
  const good = make(base);
  assert.deepEqual(await verifyFirebaseIdToken(good, "proj-1", fetchFn), { uid: "uid-9", email: "a@example.com" });
  assert.equal(await verifyFirebaseIdToken(good, "other-proj", fetchFn), null);
  assert.equal(await verifyFirebaseIdToken(make({ ...base, exp: nowSec() - 5 }), "proj-1", fetchFn), null);
  assert.equal(await verifyFirebaseIdToken(good.slice(0, -4) + "AAAA", "proj-1", fetchFn), null);
  assert.equal(await verifyFirebaseIdToken("not-a-token", "proj-1", fetchFn), null);
  _resetJwksCache();
});

test("firestore codec round-trips the shapes jobs/plans use", () => {
  const doc = {
    state: "queued", attempts: 2, trialing: true, result: null,
    checkpoint: { step: 3, summary: "half" }, tags: ["a", "b"], ratio: 1.5,
  };
  assert.deepEqual(fromFsFields(toFsFields(doc)), doc);
});

// --- handler tests with a mocked Firestore REST + token exchange ---

function mockEnv() {
  // Throwaway RSA key so the service-account JWT signing path really runs.
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    FIREBASE_PROJECT_ID: "proj-1",
    FIREBASE_CLIENT_EMAIL: "bridge@proj-1.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
    WHOP_WEBHOOK_SECRET: "ws_test_secret_123456",
    ROUTINE_RUNNER_SECRET: "r".repeat(40),
  };
}

function mockFetch(store) {
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes("oauth2.googleapis.com/token")) {
      return { ok: true, status: 200, json: async () => ({ access_token: "tok", expires_in: 3600 }) };
    }
    const docMatch = u.match(/\/documents\/(.+?)(\?|$)/);
    const path = docMatch ? decodeURIComponent(docMatch[1]) : "";
    const method = init.method ?? "GET";
    if (u.endsWith(":runQuery")) {
      return { ok: true, status: 200, json: async () => [] };
    }
    if (method === "GET") {
      const doc = store.get(path);
      if (!doc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ fields: toFsFields(doc) }) };
    }
    if (method === "POST") { // create with documentId
      const id = new URL(u).searchParams.get("documentId");
      const full = `${path}/${id}`;
      if (store.has(full)) return { ok: false, status: 409, json: async () => ({}) };
      store.set(full, fromFsFields(JSON.parse(init.body).fields));
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (method === "PATCH") {
      const patch = fromFsFields(JSON.parse(init.body).fields);
      store.set(path, { ...(store.get(path) ?? {}), ...patch });
      return { ok: true, status: 200, json: async () => ({ fields: toFsFields(store.get(path)) }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
}

test("whop handler: signed metadata activates plan in Firestore, forged metadata ignored", async () => {
  const env = mockEnv();
  const store = new Map();
  const fetchFn = mockFetch(store);
  const sig = createHmac("sha256", env.ROUTINE_RUNNER_SECRET)
    .update("checkout:uid-9:pro:trial").digest("base64url").slice(0, 32);
  const event = {
    type: "membership.activated",
    data: {
      id: "mem_1", status: "trialing",
      metadata: { venus_uid: "uid-9", venus_plan: "pro", venus_trial: "1", venus_sig: sig },
    },
  };
  const raw = JSON.stringify(event);
  const id = "msg_3", ts = String(nowSec());
  const headers = {
    id, timestamp: ts,
    signature: "v1," + createHmac("sha256", env.WHOP_WEBHOOK_SECRET).update(`${id}.${ts}.${raw}`).digest("base64"),
  };
  const res = await handleWhop(env, raw, headers, fetchFn);
  assert.equal(res.status, 200);
  const plan = store.get("users/uid-9/billing/plan");
  assert.equal(plan.plan, "pro");
  assert.equal(plan.status, "active");
  assert.equal(plan.trialing, true);
  assert.ok(plan.trialEndsAt > Date.now());

  // Same event, forged venus_sig (but valid Whop HMAC): must not write.
  store.clear();
  const forged = JSON.stringify({
    ...event,
    data: { ...event.data, metadata: { ...event.data.metadata, venus_sig: "forged" } },
  });
  const forgedHeaders = {
    id, timestamp: ts,
    signature: "v1," + createHmac("sha256", env.WHOP_WEBHOOK_SECRET).update(`${id}.${ts}.${forged}`).digest("base64"),
  };
  const res2 = await handleWhop(env, forged, forgedHeaders, fetchFn);
  assert.equal(res2.status, 200);
  assert.equal(store.has("users/uid-9/billing/plan"), false);

  // Bad Whop signature: 401, nothing written.
  const res3 = await handleWhop(env, raw, { ...headers, signature: "v1,bad" }, fetchFn);
  assert.equal(res3.status, 401);
});

test("enqueue: gate refuses no-plan, paid plan writes queued job, retry deduplicates", async () => {
  const env = mockEnv();
  const store = new Map();
  const fetchFn = mockFetch(store);

  const refused = await enqueueJob(env,
    { uid: "u-free", chatId: "c1", prompt: "hi", idempotencyKey: "k1" }, fetchFn);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "no_plan");

  store.set("users/u-pro/billing/plan", { plan: "pro", status: "active", trialing: false, accessUntil: Date.now() + 30 * 86_400_000 });
  store.set("users/u-pro/billing/usage", { tokensWeek: 1000, pcSeconds: 60 });
  const first = await enqueueJob(env,
    { uid: "u-pro", chatId: "c1", prompt: "book a table", idempotencyKey: "k2" }, fetchFn);
  assert.equal(first.ok, true);
  assert.equal(first.deduplicated, false);
  const stored = [...store.entries()].find(([k]) => k.includes("/jobs/"));
  assert.equal(stored[1].state, "queued");
  assert.equal(stored[1].prompt, "book a table");

  const retry = await enqueueJob(env,
    { uid: "u-pro", chatId: "c1", prompt: "book a table", idempotencyKey: "k2" }, fetchFn);
  assert.equal(retry.ok, true);
  assert.equal(retry.jobId, first.jobId);
  assert.equal(retry.deduplicated, true);
});
