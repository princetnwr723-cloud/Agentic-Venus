// Venus Dive (web): logo assets, sidebar button, landing entry, page copy,
// and the pure step-endpoint logic (validation, parsing, safety gate).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyDiveSafetyGate,
  buildDivePrompt,
  inferDiveProvider,
  parseDiveReply,
  validateDiveStep,
  MODEL_GUIDANCE,
} from "../../lib/venus-dive-core.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(root, p), "utf8");

const GUIDANCE =
  "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one.";

test("logo assets exist: blue glossy cloud blob, letter V point down, two ring eyes + smile", () => {
  for (const f of ["public/venus-dive-logo.svg", "public/venus-dive-mark.svg", "public/venus-dive-logo.png", "public/venus-dive-mark.png"]) {
    assert.ok(existsSync(join(root, f)), `${f} missing`);
    assert.ok(statSync(join(root, f)).size > 500, `${f} suspiciously small`);
  }
  const svg = read("public/venus-dive-logo.svg");
  assert.match(svg, /#7cc9ff/i, "icy blue blob");
  assert.match(svg, /#07224a/i, "dark navy downward arrow inside the blob");
  assert.match(svg, /M188 182 C210 182 238 214 256 232/, "letter V, point down");
  assert.doesNotMatch(svg, /#ff6fae|#6d5cff/i, "blue pattern, not violet-pink");
  assert.equal((svg.match(/<circle cx="(234|278)" cy="262" r="14" fill="none" stroke="#ffffff"/g) || []).length, 2, "two white ring eyes");
  assert.match(svg, /M244 292 Q256 301 268 292/, "small smile");
  assert.match(svg, /vd-rim/, "glossy rim highlight");
  assert.match(svg, /vd-gloss/, "gloss highlight");
  const png = readFileSync(join(root, "public/venus-dive-logo.png"));
  assert.equal(png.readUInt32BE(16), 512, "PNG width");
  assert.equal(png.readUInt32BE(20), 512, "PNG height");
  const comp = read("components/VenusDiveLogo.tsx");
  assert.match(comp, /BLOB_PATH/);
  assert.match(comp, /V_PATH/);
  assert.match(comp, /#7cc9ff/i);
  assert.match(comp, /#07224a/i);
  assert.doesNotMatch(comp, /#ff6fae|#6d5cff/i);
});

test("sidebar: Venus Dive row above Connectors, logo + PC badge, bridge then page", () => {
  const sb = read("components/dashboard/Sidebar.tsx");
  const dive = sb.indexOf("Venus Dive");
  const connectors = sb.indexOf("Connectors");
  assert.ok(dive > -1 && connectors > -1 && dive < connectors, "Venus Dive must sit above Connectors");
  assert.match(sb, /VenusDiveLogo/);
  assert.match(sb, />PC</);
  assert.doesNotMatch(sb, /PC\/Android|native-venus-dive/, "Venus Dive is PC-only");
  assert.match(sb, /venusDesktop/);
  assert.match(sb, /startDive/);
  assert.match(sb, /router\.push\("\/venus-dive"\)/);
  assert.match(sb, /vs-row press/, "matches the vs-row design");
});

test("landing: nav + hero Venus Dive entry with logo, linking to /venus-dive", () => {
  const top = read("components/landing2/Top.tsx");
  assert.ok((top.match(/\/venus-dive/g) || []).length >= 3, "nav, mobile menu and hero");
  assert.match(top, /VenusDiveLogo/);
  assert.match(top, /l2-dive-hero/);
});

test("page: hero, labelled demo, verbatim model copy, safety, FAQ, metadata, downloads", () => {
  const page = read("app/venus-dive/page.tsx");
  assert.match(page, /export const metadata/);
  assert.match(page, /VenusDiveLogo/);
  assert.ok(page.includes(GUIDANCE), "model guidance copy must be verbatim");
  assert.equal(MODEL_GUIDANCE, GUIDANCE);
  assert.match(page, /GPT-6\.3 Astra/);
  assert.match(page, /Fable 5\.2/);
  assert.match(page, /Recommended/);
  assert.match(page, /DOWNLOAD_LINKS/);
  assert.ok(!page.includes("Coming soon"), "real GitHub download links are wired, no Coming soon");
  assert.match(page, /macIntel/, "Intel Mac build linked beside Apple silicon");
  assert.match(page, /Download for Windows/);
  assert.match(page, /Download for Mac/);
  assert.match(page, /Approval before it matters/);
  assert.match(page, /STOP, any time/);
  assert.match(page, /Live stream, nothing stored/);
  assert.match(page, /live mic/i);
  assert.match(page, /How live is it/);
  assert.match(page, /Screen Recording/);
  assert.match(page, /How it works/);
  // no verified-availability claim for the recommended models
  assert.doesNotMatch(page, /now available|live now|guaranteed/i);

  const demo = read("components/venus-dive/VenusDiveDemo.tsx");
  assert.match(demo, />Demo</, "demo is clearly labelled");
  assert.match(demo, /vd-pill/, "centre-top overlay pill");
  assert.match(demo, /STOP/);
  assert.match(demo, /Approve &amp; send|Approve/);
  assert.match(demo, /GPT-6\.3 Astra/);
  assert.match(demo, /Fable 5\.2/);
});

test("page: PC-only demo, streaming prep, old-build warning, no mobile dive claims", () => {
  const page = read("app/venus-dive/page.tsx");
  const demo = read("components/venus-dive/VenusDiveDemo.tsx");
  const css = read("app/venus-dive/venus-dive.css");
  assert.doesNotMatch(demo, /vd-device-toggle|vd-phone/, "no device toggle / phone mockup");
  assert.match(demo, /vd-window/, "PC window mockup");
  assert.match(demo, /vd-transcript/, "interim transcript bar");
  assert.match(demo, /interim transcript/i);
  assert.match(demo, /safe preparation starts while you are still speaking/i, "streaming prep copy");
  assert.match(page, /Safe preparation starts while you are still speaking/, "hero streaming copy");
  assert.match(css, /\.vd-transcript \{/, "transcript bar styles");
  for (const src of [page, demo]) {
    assert.doesNotMatch(src, /Android|iPhone|APK/, "Venus Dive is PC-only");
  }
  assert.match(page, /title: "Venus Dive — give a command, watch it work on your PC"/);
  assert.match(page, /Which devices does Venus Dive work on\?/);
  assert.match(page, /Venus Dive is a PC feature/);
  assert.match(page, /10 frames a second in Fast mode/, "new-style PC speed copy");
  assert.match(page, /desktop v0\.1\.0 — the current\s+desktop app, without the new Venus Dive overlay yet/);
  assert.match(page, /Current desktop build: v0\.1\.0 \(8 Nov\)/);
});

test("api route: existing auth pattern, vision call, frame never stored", () => {
  const route = read("app/api/venus-dive/step/route.ts");
  assert.match(route, /readBody\(req/, "authenticated body parser (uid + vault resolution)");
  assert.match(route, /callProvider/);
  assert.match(route, /image: \{ mediaType, data: frame \}/, "frame goes to the vision model");
  assert.match(route, /applyDiveSafetyGate\(parseDiveReply/);
  assert.match(route, /NO_PROVIDER_KEY/, "clear error when no provider is connected");
  assert.doesNotMatch(route, /writeFile|createWriteStream|firestore|collection\(/, "frame must never be stored");
});

const FRAME = Buffer.from("fake-jpeg-bytes").toString("base64");

test("validateDiveStep: accepts a good step, rejects bad input clearly", () => {
  const ok = validateDiveStep({ command: "Open mail", frame: FRAME, model: "Fable 5.2", history: [{ annotation: "Opened browser", actions: [{ type: "click" }] }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.provider, "anthropic", "provider inferred from the model name");
  assert.equal(ok.value.mediaType, "image/jpeg");
  assert.equal(ok.value.history.length, 1);

  const dataUrl = validateDiveStep({ command: "x", frame: `data:image/png;base64,${FRAME}`, model: "GPT-6.3 Astra" });
  assert.equal(dataUrl.ok, true);
  assert.equal(dataUrl.value.mediaType, "image/png");
  assert.equal(dataUrl.value.provider, "openai");

  assert.equal(validateDiveStep({ frame: FRAME }).code, "NO_COMMAND");
  assert.equal(validateDiveStep({ command: "x" }).code, "NO_FRAME");
  assert.equal(validateDiveStep({ command: "x", frame: "!!!not base64!!!" }).code, "BAD_FRAME");
  assert.equal(validateDiveStep({ command: "x", frame: "A".repeat(4_600_000) }).status, 413);
  assert.equal(validateDiveStep(null).ok, false);
  // history is capped and sanitised
  const many = validateDiveStep({ command: "x", frame: FRAME, history: Array.from({ length: 60 }, (_, i) => `step ${i}`) });
  assert.ok(many.value.history.length <= 20);
});

test("inferDiveProvider maps the recommended models, unknown stays empty", () => {
  assert.equal(inferDiveProvider("GPT-6.3 Astra"), "openai");
  assert.equal(inferDiveProvider("Fable 5.2"), "anthropic");
  assert.equal(inferDiveProvider("claude-sonnet-5"), "anthropic");
  assert.equal(inferDiveProvider("mystery-model"), "");
});

test("buildDivePrompt: strict JSON schema, coords, safety rules", () => {
  const { system, user } = buildDivePrompt({ command: "Reply to Priya", history: ["Opened mail"], screen: { width: 1920, height: 1080 }, step: 2 });
  assert.match(system, /ONLY one JSON object/);
  assert.match(system, /0\.\.1000/);
  assert.match(system, /needs_approval/);
  assert.match(system, /never type a password/i);
  assert.match(user, /Reply to Priya/);
  assert.match(user, /Opened mail/);
});

test("parseDiveReply: rejects out-of-range coords and junk actions, survives bad JSON", () => {
  const good = parseDiveReply('```json\n{"status":"working","annotation":"Clicking Inbox","actions":[{"type":"click","x":900,"y":50,"label":"Inbox"}]}\n```');
  assert.equal(good.status, "working");
  assert.equal(good.actions.length, 1);
  assert.deepEqual([good.actions[0].x, good.actions[0].y], [900, 50]);
  // (1400,-5) must not clamp to the window-close corner, and no partial batch may run.
  const badBatch = parseDiveReply('{"status":"working","annotation":"Clicking","actions":[{"type":"click","x":1400,"y":-5,"label":"Inbox"},{"type":"teleport","x":1,"y":1}]}');
  assert.equal(badBatch.status, "stuck");
  assert.deepEqual(badBatch.actions, []);

  const bad = parseDiveReply("I cannot do that, sorry!");
  assert.equal(bad.status, "stuck");
  assert.deepEqual(bad.actions, []);

  const empty = parseDiveReply('{"status":"working","annotation":"hmm","actions":[]}');
  assert.equal(empty.status, "stuck", "working with no actions is not progress");
});

test("safety gate: send/delete/pay needs approval, credentials are blocked", () => {
  const send = applyDiveSafetyGate({
    status: "working",
    annotation: "Sending the reply",
    actions: [{ type: "click", x: 800, y: 900, label: "Send button" }],
  });
  assert.equal(send.status, "needs_approval");
  assert.deepEqual(send.actions, [], "nothing executable leaves the server");
  assert.equal(send.requiresApproval, true);
  assert.equal(send.approval.proposed.length, 1);

  const pay = applyDiveSafetyGate({
    status: "working",
    annotation: "Paying",
    actions: [{ type: "click", x: 1, y: 1, label: "Pay now" }, { type: "move", x: 2, y: 2, label: "Total" }],
  });
  assert.equal(pay.status, "needs_approval");

  const cred = applyDiveSafetyGate({
    status: "working",
    annotation: "Signing in",
    actions: [{ type: "type", text: "hunter2", label: "Password field" }],
  });
  assert.equal(cred.status, "blocked");
  assert.deepEqual(cred.actions, []);

  const safe = applyDiveSafetyGate({
    status: "working",
    annotation: "Opening Inbox",
    actions: [{ type: "click", x: 100, y: 200, label: "Inbox" }],
  });
  assert.equal(safe.status, "working");
  assert.equal(safe.actions.length, 1);
  assert.equal(safe.requiresApproval, false);

  const asked = applyDiveSafetyGate({
    status: "needs_approval",
    annotation: "Delete this file?",
    actions: [{ type: "click", x: 1, y: 1, label: "Delete" }],
  });
  assert.equal(asked.status, "needs_approval");
  assert.deepEqual(asked.actions, []);
  assert.equal(asked.approval.proposed.length, 1);
});

test("mobile header: brand never covered or cut (Prince's live screenshot, 19 Dec)", () => {
  const css = read("app/venus-dive/venus-dive.css");
  // header in its own layer above the hero glow, solid background
  assert.match(css, /\.vd-head \{[^}]*position: relative; z-index: 10;/, "header layered above hero");
  assert.match(css, /\.vd-head \{[^}]*background: rgb\(var\(--c-bg\)\)/, "header solid background");
  // brand cannot shrink or wrap: full "AgenticVenus" always visible
  assert.match(css, /\.vd-brand \{[^}]*flex: 0 0 auto; white-space: nowrap;/, "brand no shrink/wrap");
  assert.match(css, /\.vd-brand img \{ width: 34px; height: 34px; flex: 0 0 auto;/, "brand logo fixed size");
  // hero glow must not overlap the header, and no blur filter (iOS black tile)
  assert.match(css, /\.vd-hero::before \{[^}]*inset: 0 0 auto;/, "glow starts below header");
  assert.doesNotMatch(css, /\.vd-hero::before \{[^}]*filter: blur/, "no blur filter on glow");
  assert.doesNotMatch(css, /inset: -60px/, "glow never reaches into header");
  // box-sizing so wrap padding cannot push content past 390px
  assert.match(css, /\.vd \*, \.vd \*::before, \.vd \*::after \{ box-sizing: border-box; \}/, "border-box everywhere");
  // translate host fully off-screen, never a black box over the header
  const globals = read("app/globals.css");
  assert.match(globals, /#av-translate-host \{ position: fixed; left: -9999px; top: -9999px;/, "translate host off-screen");
  // landing header: same fit protection at 390px
  const landing = read("components/landing2/landing2.css");
  assert.match(landing, /\.l2-brand \{ flex: 0 0 auto; white-space: nowrap; \}/, "landing brand no squeeze");
});
