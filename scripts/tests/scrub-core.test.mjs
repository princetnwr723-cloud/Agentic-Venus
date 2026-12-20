import test from "node:test";
import assert from "node:assert/strict";
import { collectSecrets, scrubText } from "../../lib/agent/scrub-core.ts";

test("collects exactly the values that were swapped in, with the vault name", () => {
  const before = { url: "https://x.test/login", password: "vault:site.pw", email: "vault:site.mail", nested: { token: "vault:api_tok", note: "vault:not-a-secret-key" }, list: [{ value: "vault:otp" }] };
  const after = { url: "https://x.test/login", password: "Hunter2!pass", email: "me@x.test", nested: { token: "tok_abcdef123456", note: "vault:not-a-secret-key" }, list: [{ value: "123456" }] };
  const got = collectSecrets(before, after);
  assert.deepEqual(got.map((s) => s.name).sort(), ["api_tok", "otp", "site.pw"]); // e-mail is open, an unresolved placeholder is not a secret
});

test("a value that did not change, or is too short, is never treated as a secret", () => {
  assert.deepEqual(collectSecrets({ password: "plain" }, { password: "plain" }), []);
  assert.deepEqual(collectSecrets({ password: "vault:p" }, { password: "abc" }), []);
});

test("scrubText hides plain, URL-encoded, JSON-escaped and base64 forms", () => {
  const secret = { name: "site.pw", value: 'p@ss"w0rd/1' };
  const forms = [secret.value, encodeURIComponent(secret.value), JSON.stringify(secret.value).slice(1, -1), Buffer.from(secret.value).toString("base64")];
  for (const f of forms) {
    const out = scrubText(`echo: ${f} end`, [secret]);
    assert.ok(!out.includes(f), "still visible: " + f);
    assert.match(out, /\[hidden: site\.pw\]/);
  }
});

test("longest secret first, ordinary text untouched, nothing to do is a no-op", () => {
  const out = scrubText("a=abcdef123456 b=abcdef", [{ name: "short", value: "abcdef" }, { name: "long", value: "abcdef123456" }]);
  assert.equal(out, "a=[hidden: long] b=[hidden: short]");
  assert.equal(scrubText("nothing here", [{ name: "x", value: "zzzzzzzz" }]), "nothing here");
  assert.equal(scrubText("text", []), "text");
});

test("short codes and passwords are collected and scrubbed in encoded forms", () => {
  assert.deepEqual(collectSecrets({ value: "vault:otp" }, { value: "1234" }).map((x) => x.name), ["otp"]);
  assert.equal(collectSecrets({ password: "vault:p" }, { password: "Ab1!x" }).length, 1);
  assert.match(scrubText("code 1234 ok", [{ name: "otp", value: "1234" }]), /\[hidden: otp\]/);
  const v = "p@ss/w0rd";
  const echoed = "a " + encodeURIComponent(v).toLowerCase() + " b " + Buffer.from(v).toString("base64url") + " c " + Buffer.from(v).toString("hex");
  const out = scrubText(echoed, [{ name: "p", value: v }]);
  assert.ok(!out.includes("p%40ss"), out);
  assert.ok(!out.includes(Buffer.from(v).toString("hex")), out);
});
