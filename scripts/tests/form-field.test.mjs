import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyField, checkFill, valueKind, nextLoginGuard, loginSignature,
  validationErrorIn, redactSecretsInText, extractDeclaredSecrets,
} from "../../lib/form-field-core.ts";

test("classifies fields from label, placeholder, autocomplete, name and type", () => {
  assert.equal(classifyField({ label: "Username" }), "username"); // X "Confirm your account"
  assert.equal(classifyField({ placeholder: "Phone, email, or username" }), "identifier");
  assert.equal(classifyField({ type: "email" }), "email");
  assert.equal(classifyField({ autocomplete: "username" }), "username");
  assert.equal(classifyField({ autocomplete: "current-password" }), "password");
  assert.equal(classifyField({ type: "password" }), "password");
  assert.equal(classifyField({ name: "mobile_number" }), "phone"); // name signals are split into words
  assert.equal(classifyField({ name: "user_name" }), "username");
  assert.equal(classifyField({ id: "loginId" }), "username");
  assert.equal(classifyField({ type: "password", autocomplete: "one-time-code" }), "otp"); // masked code box
  assert.equal(classifyField({ type: "password", label: "OTP" }), "otp");
  assert.equal(classifyField({ label: "Mobile number" }), "phone");
  assert.equal(classifyField({ label: "Enter verification code" }), "otp");
  assert.equal(classifyField({ label: "Search" }), "other");
});

test("email into a username field is BLOCKED before typing (the X login bug)", () => {
  const r = checkFill({ label: "Username" }, "someone@example.com", "email");
  assert.equal(r.ok, false);
  assert.match(r.reason, /USERNAME/);
  assert.match(r.ask, /username/i);
  // even if the caller claims it is plain text, an @ value never enters a username field
  assert.equal(checkFill({ label: "Username" }, "someone@example.com").ok, false);
  // the real username passes, with or without a leading @ stripped by the caller
  assert.equal(checkFill({ label: "Username" }, "AgenticVenus", "username").ok, true);
});

test("combined identifier fields accept email, username or phone", () => {
  const f = { placeholder: "Phone, email, or username" };
  assert.equal(checkFill(f, "someone@example.com", "email").ok, true);
  assert.equal(checkFill(f, "AgenticVenus", "username").ok, true);
  assert.equal(checkFill(f, "+91 98765 43210", "phone").ok, true);
});

test("email, phone, otp and password fields reject the wrong kind of value", () => {
  assert.equal(checkFill({ type: "email" }, "not-an-email").ok, false);
  assert.equal(checkFill({ type: "email" }, "a@b.co", "email").ok, true);
  assert.equal(checkFill({ label: "Phone" }, "someone@example.com", "email").ok, false);
  assert.equal(checkFill({ label: "OTP" }, "hello world!").ok, false);
  assert.equal(checkFill({ label: "OTP" }, "123456", "otp").ok, true);
  // plain text never into a password field; a password never into a non-password field
  assert.equal(checkFill({ type: "password" }, "hunter2pass", "text").ok, false);
  assert.equal(checkFill({ type: "password" }, "hunter2pass", "password").ok, true);
  assert.equal(checkFill({ label: "Username" }, "hunter2pass", "password").ok, false);
  assert.equal(checkFill({ label: "Search" }, "best shoes").ok, true);
});

test("valueKind tells email, phone, otp and username apart", () => {
  assert.equal(valueKind("a@b.co"), "email");
  assert.equal(valueKind("+91 98765 43210"), "phone");
  assert.equal(valueKind("123456"), "otp");
  assert.equal(valueKind("AgenticVenus"), "username");
});

test("login loop guard stops after 3 fails on the same screen, resets on success", () => {
  const sig = loginSignature("https://x.com/i/flow/login", "Incorrect. Please try again.");
  let g = nextLoginGuard(null, sig, true);
  assert.equal(g.stop, false);
  g = nextLoginGuard(g.state, sig, true);
  assert.equal(g.stop, false);
  g = nextLoginGuard(g.state, sig, true);
  assert.equal(g.stop, true);
  // a different screen starts fresh; success resets
  assert.equal(nextLoginGuard(g.state, loginSignature("https://x.com/home", ""), true).stop, false);
  assert.deepEqual(nextLoginGuard(g.state, sig, false).state, { signature: "", fails: 0 });
});

test("the site's validation error is read back, not ignored", () => {
  assert.match(validationErrorIn("Confirm your account\nIncorrect. Please try again.\nNext"), /Incorrect/);
  assert.equal(validationErrorIn("Welcome back\nHome\nProfile"), "");
});

test("secrets written in plain text never show in chat, steps or summaries", () => {
  const cases = [
    "Bhai, password mil gaya hai (Hunter$723). Abhi login karta hoon.",
    "password is Hunter$723, login kar raha hoon",
    "mera password: Hunter$723 hai",
    "OTP 482913 aaya hai",
    "api key sk-abcdefghijklmnopqrstuvwx use karo",
  ];
  for (const c of cases) {
    const out = redactSecretsInText(c);
    assert.ok(!out.includes("Hunter$723"), out);
    assert.ok(!out.includes("482913"), out);
    assert.ok(!out.includes("sk-abcdefghijklmnopqrstuvwx"), out);
    assert.match(out, /••••/);
  }
  // ordinary sentences about passwords stay readable
  assert.equal(redactSecretsInText("Password field me saved login bhar diya."), "Password field me saved login bhar diya.");
  assert.equal(redactSecretsInText("Username chahie, email nahi chalega."), "Username chahie, email nahi chalega.");
});

test("a declared secret is scrubbed from later replies that repeat it", () => {
  const known = extractDeclaredSecrets("bhai mera password Hunter$723 hai, x pe login karo");
  assert.deepEqual(known, ["Hunter$723"]);
  const reply = redactSecretsInText("Batayein, kya main Hunter$723 se login karoon?", known);
  assert.ok(!reply.includes("Hunter$723"));
  assert.match(reply, /••••/);
});

test("a one-time code may only go into the code box, alphanumeric codes pass", () => {
  assert.equal(checkFill({ label: "Search" }, "123456", "otp").ok, false);
  assert.equal(checkFill({ placeholder: "Phone, email, or username" }, "123456", "otp").ok, false);
  assert.equal(checkFill({ label: "OTP" }, "AB12CD", "otp").ok, true);
  assert.equal(checkFill({ label: "Username" }, "@AgenticVenus", "username").ok, true);
  assert.equal(checkFill({ label: "Phone" }, "1234567", "phone").ok, false); // incomplete number
});

test("loop guard signature survives attempt counters and quoted names", () => {
  const a = loginSignature("https://x.com/login", 'Incorrect. 2 attempts left for "bob"');
  const b = loginSignature("https://x.com/login", 'Incorrect. 1 attempts left for "alice"');
  assert.equal(a, b);
  let g = nextLoginGuard(null, a, true);
  g = nextLoginGuard(g.state, b, true);
  g = nextLoginGuard(g.state, a, true);
  assert.equal(g.stop, true);
});

test("a refusal inside a long flattened page line is still read back", () => {
  const page = "Welcome " + "x".repeat(300) + ". Incorrect password. Try again. " + "y".repeat(300);
  assert.match(validationErrorIn(page), /Incorrect password/);
});

test("key-shaped secrets and URL credentials never show in chat or logs", () => {
  const cases = [
    "e2b key e2b_0123456789abcdef0123456789abcdef use karo",
    "key gsk_0123456789abcdefghij",
    "Authorization: Basic dXNlcjpwYXNz",
    "open https://user:HunterFake99@example.com/path",
    "postgres://user:HunterFake99@host/db",
    "aws AKIA0123456789ABCDEF",
    "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart",
  ];
  for (const c of cases) {
    const out = redactSecretsInText(c);
    assert.ok(!out.includes("HunterFake99"), out);
    assert.ok(!out.includes("e2b_0123"), out);
    assert.ok(!out.includes("gsk_0123"), out);
    assert.ok(!out.includes("dXNlcjpwYXNz"), out);
    assert.ok(!out.includes("AKIA0123"), out);
    assert.ok(!out.includes("eyJhbGci"), out);
    assert.match(out, /••••/);
  }
});

test("passphrases, quoted and short secrets are hidden whole, spaced codes too", () => {
  assert.equal(redactSecretsInText("password is correct horse battery staple"), "password is ••••");
  assert.equal(redactSecretsInText('password is "Hunter Fake99" ok'), 'password is "••••" ok');
  assert.equal(redactSecretsInText("password is abc"), "password is ••••");
  assert.equal(redactSecretsInText("otp code: 12 34 56"), "otp code: ••••");
  assert.equal(redactSecretsInText("password is wrong, try again"), "password is wrong, try again");
  // an encoded echo of a known secret hides too
  const known = ["p@ss/word99"];
  assert.ok(!redactSecretsInText("echo p%40ss%2fword99 end", known).includes("p%40ss"));
});
