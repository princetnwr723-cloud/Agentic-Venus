import test from "node:test";
import assert from "node:assert/strict";
import { scanFiles, scanArtifact } from "../../lib/site-security.ts";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (role) => `eyJ${b64({ alg: "HS256" }).slice(3)}.${b64({ role })}.abcdefghijklmnop`;

test("a clean page has no findings", () => {
  assert.deepEqual(scanArtifact({ kind: "html", content: "<h1>Hodal coffee</h1><script>const x = 1</script>" }), []);
});
test("a Supabase service_role JWT is high", () => {
  const f = scanFiles([{ path: "index.html", content: `const KEY = "${jwt("service_role")}";` }]);
  assert.equal(f.length, 1);
  assert.equal(f[0].level, "high");
  assert.equal(f[0].line, 1);
});
test("the public anon JWT is fine", () => {
  assert.deepEqual(scanFiles([{ path: "a.js", content: `const KEY = "${jwt("anon")}";` }]), []);
});
test("secret keys are found with their file and line", () => {
  const f = scanFiles([{ path: "src/pay.js", content: "ok\nconst s = 'sk_live_" + "a".repeat(24) + "'" }, { path: "x.js", content: "ghp_" + "b".repeat(40) }]);
  assert.equal(f.length, 2);
  assert.ok(f.every((x) => x.level === "high"));
  assert.equal(f.find((x) => x.file === "src/pay.js").line, 2);
});
test("one kind of finding per file is reported once", () => {
  const line = "sk_live_" + "c".repeat(24);
  assert.equal(scanFiles([{ path: "a.js", content: `${line}\n${line}\n${line}` }]).length, 1);
});

import { dnsRecordFor } from "../../lib/site-domain.ts";
test("custom domain DNS: root domain gets an A record, subdomains a CNAME, co.uk style names are understood", () => {
  assert.equal(dnsRecordFor("mybrand.com").type, "A");
  assert.deepEqual([dnsRecordFor("www.mybrand.com").type, dnsRecordFor("www.mybrand.com").name], ["CNAME", "www"]);
  assert.equal(dnsRecordFor("hodalcoffee.co.in").type, "A");
  assert.deepEqual([dnsRecordFor("shop.hodalcoffee.co.in").type, dnsRecordFor("shop.hodalcoffee.co.in").name], ["CNAME", "shop"]);
  assert.equal(dnsRecordFor("a.b.mybrand.com").name, "a.b");
});
