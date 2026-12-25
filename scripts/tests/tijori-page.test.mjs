// Tijori page crypto must open on the agent machine (vault.mjs) and vice versa.
import assert from "node:assert";
import { initTijori, unlockTijori } from "../../lib/tijori-crypto.mjs";
import { unlockVault, initVault } from "../../services/agent-machine/vault.mjs";

const pass = "meri lambi tijori wali sentence 2026";
const { vault, recoveryCode, session } = await initTijori(pass, "owner");
await session.set("E2B_API_KEY", "e2b_testvalue123");
await session.set("E2B_API_KEY", "e2b_rotated456");
assert.equal((await session.test("E2B_API_KEY")).ok, true);
assert.ok(!JSON.stringify(vault).includes("e2b_rotated456"), "plaintext leaked");

// Machine opens browser-sealed vault
const machine = unlockVault(vault, { passphrase: pass });
assert.equal(machine.get("E2B_API_KEY"), "e2b_rotated456");
machine.rollback("E2B_API_KEY");
assert.equal(machine.get("E2B_API_KEY"), "e2b_testvalue123");

// Recovery unlock in browser
const rec = await unlockTijori(vault, { recoveryCode });
assert.equal((await rec.test("E2B_API_KEY")).ok, true);
// Wrong passphrase fails, nothing decrypted
await assert.rejects(() => unlockTijori(vault, { passphrase: "galat passphrase sentence" }));

// Browser opens machine-sealed vault
const m2 = initVault(pass, {});
const ms = unlockVault(m2.vault, { passphrase: pass });
ms.set("WHOP_API_KEY", "whop_test789");
const bs = await unlockTijori(m2.vault, { passphrase: pass });
assert.equal((await bs.test("WHOP_API_KEY")).ok, true);
assert.ok(!JSON.stringify(m2.vault).includes("whop_test789"));

console.log("tijori-page: all pass");
