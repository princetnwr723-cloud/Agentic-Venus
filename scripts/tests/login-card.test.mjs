import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeLoginFields, validateLoginCard, cleanedLoginValues, modelSafeLoginNote,
  retryLoginFields, isSavableField, loginCardTtl, OTP_CARD_TTL_MS, LOGIN_CARD_TTL_MS,
  loginSiteMatches, loginValueError,
} from "../../lib/login-card-core.ts";
import { pendingFromHitl, resultFromReply } from "../../lib/agent/hitl.ts";
import { replyFor } from "../../lib/agent/actions.ts";

test("card shows exactly the boxes the site asks for, in order", () => {
  assert.deepEqual(normalizeLoginFields(["password", "username"]), ["username", "password"]);
  assert.deepEqual(normalizeLoginFields(["otp"]), ["otp"]);
  assert.deepEqual(normalizeLoginFields(["email", "phone", "password"]), ["email", "phone", "password"]);
  assert.deepEqual(normalizeLoginFields(undefined), ["email", "password"]); // old callers
  assert.deepEqual(normalizeLoginFields(["bogus", "email", "email"]), ["email"]);
  assert.deepEqual(normalizeLoginFields("username password"), ["username", "password"]);
});

test("a username box never accepts an email (the X login bug), each box checks its own kind", () => {
  const fields = ["username", "password"];
  const bad = validateLoginCard(fields, { username: "someone@example.com", password: "x" });
  assert.match(bad.username, /username, not an email/);
  assert.deepEqual(validateLoginCard(fields, { username: "@AgenticVenus", password: "x" }), {});
  assert.equal(cleanedLoginValues(fields, { username: "@AgenticVenus", password: " x " }).username, "AgenticVenus");
  assert.equal(cleanedLoginValues(fields, { username: "a", password: " x " }).password, " x "); // passwords are never trimmed
  assert.ok(validateLoginCard(["email"], { email: "not-an-email" }).email);
  assert.ok(validateLoginCard(["phone"], { phone: "abc" }).phone);
  assert.deepEqual(validateLoginCard(["phone"], { phone: "+91 98765 43210" }), {});
  assert.ok(validateLoginCard(["otp"], { otp: "12" }).otp);
  assert.deepEqual(validateLoginCard(["otp"], { otp: "123 456" }), {});
  assert.equal(cleanedLoginValues(["otp"], { otp: "123-456" }).otp, "123456");
});

test("the model only ever sees field names and dots, never a typed value", () => {
  const note = modelSafeLoginNote("X", ["username", "password"]);
  assert.match(note, /••••/);
  assert.doesNotMatch(note, /AgenticVenus|hunter2/);
  const p = pendingFromHitl({ id: "c1", name: "request_login", input: { site: "X", fields: ["username", "password"], reason: "X asks for your username." } }, 1000);
  assert.equal(p.kind, "request_login");
  assert.deepEqual(p.loginFields, ["username", "password"]);
  const r = resultFromReply(p, { action: "login", site: "X", fields: ["username", "password"] });
  assert.match(r.content, /entered privately/);
  assert.doesNotMatch(r.content, /hunter2/);
});

test("a filled card goes to the vault side only; the run reply carries no values", () => {
  const p = pendingFromHitl({ id: "c1", name: "request_login", input: { site: "X", fields: ["username", "password"] } }, 1000);
  const ans = replyFor(p, { reply: "login", values: { username: "AgenticVenus", password: "hunter2secret" }, remember: true }, "chat1");
  assert.equal(ans.login.site, "x");
  assert.equal(ans.login.values.password, "hunter2secret"); // vault-bound only
  assert.doesNotMatch(JSON.stringify(ans.reply), /hunter2secret|AgenticVenus/);
  assert.throws(() => replyFor(p, { reply: "login", values: { username: "a@b.com", password: "x" } }, "chat1"), /username/);
  assert.deepEqual(replyFor(p, { reply: "deny" }, "chat1").reply, { action: "deny" });
});

test("a refused login retries with the right box and the site's reason", () => {
  assert.deepEqual(retryLoginFields(["email", "password"], "Enter your username to continue"), ["username", "password"]);
  assert.deepEqual(retryLoginFields(["username", "password"], "Incorrect password. Try again."), ["username", "password"]);
  assert.deepEqual(retryLoginFields(["email", "password"], "Enter the verification code we sent"), ["email", "password", "otp"]);
});

test("one-time codes are never saved and their card expires sooner", () => {
  assert.equal(isSavableField("otp"), false);
  assert.equal(isSavableField("password"), true);
  assert.equal(loginCardTtl(["otp"]), OTP_CARD_TTL_MS);
  assert.equal(loginCardTtl(["email", "password"]), LOGIN_CARD_TTL_MS);
});

test("any card carrying a code expires with the code, and the server pending does too", () => {
  assert.equal(loginCardTtl(["email", "password", "otp"]), OTP_CARD_TTL_MS);
  const p = pendingFromHitl({ id: "c1", name: "request_login", input: { site: "X", fields: ["otp"] } }, 1000);
  assert.equal(p.expiresAt - 1000, OTP_CARD_TTL_MS); // was 24h: a stale code stayed acceptable
  const q = pendingFromHitl({ id: "c2", name: "request_login", input: { site: "X", fields: ["username", "password"], reason: "password is HunterFake99" } }, 1000);
  assert.equal(q.expiresAt - 1000, LOGIN_CARD_TTL_MS);
  assert.ok(!q.summary.includes("HunterFake99")); // model-written card text is redacted
});

test("save only on an explicit tick; non-string values never become a password", () => {
  const p = pendingFromHitl({ id: "c1", name: "request_login", input: { site: "X", fields: ["username", "password"] } }, 1000);
  assert.equal(replyFor(p, { reply: "login", values: { username: "bob", password: "HunterFake99" } }, "chat1").login.remember, false);
  assert.equal(replyFor(p, { reply: "login", values: { username: "bob", password: "HunterFake99" }, remember: true }, "chat1").login.remember, true);
  assert.throws(() => replyFor(p, { reply: "login", values: { username: "bob", password: { x: 1 } }, remember: true }, "chat1"));
  assert.ok(loginValueError("phone", "1234567"));
  assert.equal(loginValueError("otp", "AB12CD"), "");
});

test("a saved login matches its own site however named, never a look-alike", () => {
  assert.equal(loginSiteMatches("x", "x.com"), true);
  assert.equal(loginSiteMatches("gmail", "gmail.com"), true);
  assert.equal(loginSiteMatches("github.com", "GitHub"), true);
  assert.equal(loginSiteMatches("linkedin", "linkedin.com"), true);
  assert.equal(loginSiteMatches("gmail", "gmailphish.com"), false);
  assert.equal(loginSiteMatches("gmail", "notgmail.com"), false);
  assert.equal(loginSiteMatches("google", "mail.google.com"), false);
});

test("a generic wrong-password error does not swap the identity box", () => {
  assert.deepEqual(retryLoginFields(["email", "password"], "Wrong password for username"), ["email", "password"]);
  assert.deepEqual(retryLoginFields(["email", "password"], "Enter your username to continue"), ["username", "password"]);
});

import { loginStepFields, loginScreenNote, mergeSavedLogin } from "../../lib/login-card-core.ts";

test("X two-step login: card asks what THIS screen asks, never password first", () => {
  // Screen 1: "Phone, email, or username" — model wrongly asked for the password (Prince's bug)
  assert.deepEqual(
    loginStepFields([{ kind: "identifier", label: "Phone, email, or username" }], ["password"]),
    ["username"]);
  // Confirm-your-account screen: username only, even if model asks username+password
  assert.deepEqual(loginStepFields([{ kind: "username", label: "Username" }], ["username", "password"]), ["username"]);
  // Password screen: password only
  assert.deepEqual(loginStepFields([{ kind: "password", label: "Password" }], ["username", "password"]), ["password"]);
  // Code screen: otp only
  assert.deepEqual(loginStepFields([{ kind: "otp", label: "Verification code" }], ["password"]), ["otp"]);
  // Classic one-screen login keeps both boxes
  assert.deepEqual(
    loginStepFields([{ kind: "email", label: "Email" }, { kind: "password", label: "Password" }], ["password"]),
    ["email", "password"]);
  // Google-style identifier asks email; no visible login input = identity first, never blind password
  assert.deepEqual(loginStepFields([{ kind: "identifier", label: "Email or phone" }], ["password"]), ["email"]);
  assert.deepEqual(loginStepFields([], ["password"]), ["email"]);
  assert.deepEqual(loginStepFields([{ kind: "other", label: "Search" }], ["otp"]), ["otp"]);
  assert.match(loginScreenNote([{ kind: "username", label: "Username" }]), /LOGIN SCREEN: this screen asks for username only/);
  assert.equal(loginScreenNote([{ kind: "other", label: "Search" }]), "");
});

test("request_login card is corrected to the page step in code", () => {
  const p = pendingFromHitl(
    { id: "c9", name: "request_login", input: { site: "X", fields: ["password"], pageFields: [{ kind: "identifier", label: "Phone, email, or username" }] } }, 1000);
  assert.deepEqual(p.loginFields, ["username"]); // password box must not appear on the username screen
  const q = pendingFromHitl(
    { id: "c10", name: "request_login", input: { site: "X", fields: ["username"], pageFields: ["password"] } }, 1000);
  assert.deepEqual(q.loginFields, ["password"]);
});

test("step saves merge: an early password survives the username card, and vice versa", () => {
  // password taken first (one-time), then username card: password kept, still one-time
  let m = mergeSavedLogin({ fields: ["password"], once: true, onceFields: ["password"] }, ["username"], true);
  assert.deepEqual(m.keep, ["password"]);
  assert.deepEqual([...m.onceFields].sort(), ["password", "username"]);
  assert.equal(m.once, true);
  // username saved for next time, then password one-time: username stays permanent
  m = mergeSavedLogin({ fields: ["username"], once: false, onceFields: [] }, ["password"], true);
  assert.deepEqual(m.keep, ["username"]);
  assert.deepEqual(m.onceFields, ["password"]);
  assert.equal(m.once, false);
  // complete login (identity + password) replaces a stale old login
  m = mergeSavedLogin({ fields: ["username", "password"], once: false, onceFields: [] }, ["email", "password"], false);
  assert.deepEqual(m.keep, []);
  assert.deepEqual(m.onceFields, []);
});
