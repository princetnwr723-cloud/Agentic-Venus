// Venus Vault + no-bridge agent machine core.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  initVault, unlockVault, newMachineKey, verifyAudit, vaultContainsPlaintext,
} from "../../services/agent-machine/vault.mjs";
import {
  pickNextJob, reclaimable, dueRoutines, verifyWhop, verifyResend,
  planFromWhopEvent, machineHealth,
} from "../../services/agent-machine/machine-core.mjs";

const PASS = "prince ki lambi passphrase sentence";

test("vault: seal/open, ciphertext only, wrong passphrase fails", () => {
  const { vault, recoveryCode } = initVault(PASS);
  const s = unlockVault(vault, { passphrase: PASS });
  s.set("E2B_API_KEY", "e2b_secret_value_123");
  s.set("WHOP_WEBHOOK_SECRET", "ws_secret_456");
  assert.equal(s.get("E2B_API_KEY"), "e2b_secret_value_123");
  assert.equal(vaultContainsPlaintext(vault, "e2b_secret_value_123"), false);
  assert.equal(vaultContainsPlaintext(vault, PASS), false);
  assert.throws(() => unlockVault(vault, { passphrase: "galat passphrase lambi" }), /unlock failed/);
  const byRecovery = unlockVault(vault, { recoveryCode });
  assert.equal(byRecovery.get("WHOP_WEBHOOK_SECRET"), "ws_secret_456");
  assert.equal(verifyAudit(vault), true);
});

test("vault: machine key wrap, rotation, rollback, rewrap", () => {
  const machineKey = newMachineKey();
  const { vault } = initVault(PASS, { machineKey });
  const s = unlockVault(vault, { machineKey });
  s.set("RESEND_API_KEY", "re_old");
  s.set("RESEND_API_KEY", "re_new");
  assert.equal(s.names()[0].version, 2);
  s.rollback("RESEND_API_KEY");
  assert.equal(s.get("RESEND_API_KEY"), "re_old");
  const newMachine = newMachineKey();
  s.rewrap({ machineKey: newMachine, passphrase: "nayi lambi passphrase sentence" });
  assert.throws(() => unlockVault(vault, { machineKey }), /unlock failed/);
  assert.equal(unlockVault(vault, { machineKey: newMachine }).get("RESEND_API_KEY"), "re_old");
  assert.equal(unlockVault(vault, { passphrase: "nayi lambi passphrase sentence" }).get("RESEND_API_KEY"), "re_old");
  s.lock();
  assert.throws(() => s.get("RESEND_API_KEY"), /locked/);
});

test("vault: audit tamper breaks chain, short passphrase refused", () => {
  assert.throws(() => initVault("chhota"), /at least 12/);
  const { vault } = initVault(PASS);
  unlockVault(vault, { passphrase: PASS }).set("CRON_SECRET", "x-secret");
  vault.audit[1].name = "SOMETHING_ELSE";
  assert.equal(verifyAudit(vault), false);
});

test("machine: job pick, lease reclaim, routines due", () => {
  const now = 1_000_000;
  const jobs = [
    { id: "b", state: "queued", createdAt: 200 },
    { id: "a", state: "queued", createdAt: 100 },
    { id: "c", state: "queued", createdAt: 50, notBefore: now + 9999 },
    { id: "d", state: "running", heartbeatAt: now - 10 * 60_000 },
    { id: "e", state: "running", heartbeatAt: now - 1000 },
  ];
  assert.equal(pickNextJob(jobs, now).id, "a");
  assert.deepEqual(reclaimable(jobs, now).map((j) => j.id), ["d"]);
  const routines = [
    { id: "r1", enabled: true, nextRunAt: new Date(now - 1000).toISOString() },
    { id: "r2", enabled: false, nextRunAt: new Date(now - 1000).toISOString() },
    { id: "r3", enabled: true, nextRunAt: new Date(now + 60_000).toISOString() },
  ];
  assert.deepEqual(dueRoutines(routines, new Date(now)).map((r) => r.id), ["r1"]);
});

test("machine: whop/resend webhook verify on-machine, plan decision", () => {
  const raw = JSON.stringify({ type: "payment.succeeded", data: { plan_id: "plan_pro" } });
  const id = "msg_1", ts = String(Math.floor(Date.now() / 1000));
  const sig = "v1," + createHmac("sha256", "ws_x").update(`${id}.${ts}.${raw}`).digest("base64");
  assert.equal(verifyWhop(raw, { id, timestamp: ts, signature: sig }, "ws_x"), true);
  assert.equal(verifyWhop(raw + " ", { id, timestamp: ts, signature: sig }, "ws_x"), false);
  const key = Buffer.from("0123456789abcdef0123456789abcdef");
  const rsig = "v1," + createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  assert.equal(verifyResend(raw, { id, timestamp: ts, signature: rsig }, "whsec_" + key.toString("base64")), true);
  assert.deepEqual(
    planFromWhopEvent(JSON.parse(raw), { pro: "plan_pro", plus: "plan_plus" }),
    { plan: "pro", state: "active" });
  assert.equal(planFromWhopEvent({ type: "payment.succeeded", data: { plan_id: "unknown" } }, { pro: "plan_pro" }), null);
  assert.equal(machineHealth({ vaultUnlocked: true, firestoreOk: true }).ok, true);
});

import { initUserVault, unlockUserVault, serverCopy } from "../../services/agent-machine/user-vault.mjs";

test("user vault: Prince cannot open, user can, server copy ciphertext only", () => {
  const { vault, recoveryCode } = initUserVault("uid_user1", "user ki apni lambi passphrase");
  const s = unlockUserVault(vault, "uid_user1", { passphrase: "user ki apni lambi passphrase" });
  s.set("OPENAI_API_KEY", "sk-user-secret-999");
  assert.equal(s.get("OPENAI_API_KEY"), "sk-user-secret-999");
  // Prince ki passphrase se nahi khulega — owner wrap hai hi nahi
  assert.throws(() => unlockUserVault(vault, "uid_user1", { passphrase: PASS }), /unlock failed/);
  // Dusra user bhi nahi
  assert.throws(() => unlockUserVault(vault, "uid_user2", { passphrase: "user ki apni lambi passphrase" }), /is user ki nahi/);
  const copy = serverCopy(vault);
  assert.equal(JSON.stringify(copy).includes("sk-user-secret-999"), false);
  assert.equal(unlockUserVault(copy, "uid_user1", { recoveryCode }).get("OPENAI_API_KEY"), "sk-user-secret-999");
});
