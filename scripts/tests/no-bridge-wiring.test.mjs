import assert from "node:assert";
import { readFileSync } from "node:fs";
import { classify, runJob, planGate } from "../../services/agent-machine/routing.mjs";
import { toFields, fromFields } from "../../services/agent-machine/firestore-rest.mjs";
import { planFromWhopEvent, verifyWhop } from "../../services/agent-machine/machine-core.mjs";
import { createHmac } from "node:crypto";

// routing: chat/tool never wake cloud PC, browser does
assert.equal(classify("hi"), "chat");
assert.equal(classify("clear my email inbox"), "tool");
assert.equal(classify("book a flight to Delhi"), "browser");
let woke = [];
const exec = {
  chat: async (j, o) => { woke.push(o.wakeCloudPc); return { result: "hello" }; },
  tool: async (j, o) => { woke.push(o.wakeCloudPc); return { result: "inbox clear" }; },
  browser: async (j, o) => { woke.push(o.wakeCloudPc); return { result: "options", cloudSecondsUsed: 42 }; },
};
assert.equal((await runJob({ prompt: "hi" }, exec, {})).state, "done");
assert.equal((await runJob({ prompt: "clear my email" }, exec, {})).cloudSecondsUsed, 0);
assert.equal((await runJob({ prompt: "book a flight" }, exec, {})).cloudSecondsUsed, 42);
assert.deepEqual(woke, [false, false, true]);
// missing executor = calm fail, never fake success
assert.equal((await runJob({ prompt: "hi" }, {}, {})).state, "failed");
// plan gate
assert.equal(planGate(null).ok, false);
assert.equal(planGate({ plan: "pro", state: "active" }).ok, true);
assert.equal(planGate({ plan: "pro", state: "inactive" }).ok, false);
// whop plan decision + signature
assert.deepEqual(planFromWhopEvent({ type: "payment.succeeded", data: { plan_id: "p1" } }, { pro: "p1" }),
  { plan: "pro", state: "active" });
const raw = "{}", ts = String(Math.floor(Date.now() / 1000));
const sig = "v1," + createHmac("sha256", "s").update(`id1.${ts}.${raw}`).digest("base64");
assert.equal(verifyWhop(raw, { id: "id1", timestamp: ts, signature: sig }, "s"), true);
assert.equal(verifyWhop(raw, { id: "id1", timestamp: ts, signature: sig }, "wrong"), false);
// firestore field codec roundtrip
assert.deepEqual(fromFields(toFields({ a: "x", n: 3, b: true, z: null })), { a: "x", n: 3, b: true, z: null });
// app client: no bridge URL anywhere, direct Firestore job write
const client = readFileSync(new URL("../../lib/cloud-agent/client.ts", import.meta.url), "utf8");
assert.ok(!client.includes("NEXT_PUBLIC_BRIDGE_URL"), "bridge URL must be gone");
assert.ok(client.includes("NEXT_PUBLIC_AGENT_MACHINE"));
assert.ok(client.includes('"jobs"'));
// rules: app creates queued only, plan machine-write only
const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
assert.ok(rules.includes("request.resource.data.state == 'queued'"));
assert.ok(rules.includes("match /users/{uid}/tijori/{document=**}"));
console.log("no-bridge-wiring: all pass");
