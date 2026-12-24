// Trial-only access (Prince, 23 Dec 2026): no free agent usage.
// Free/no-plan accounts cannot run the agent anywhere (server-side), trial,
// paid and owner accounts are untouched, and history/files/settings/export
// stay readable. Marketing shows demo videos + trial plans, never free claims.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  TRIAL_ONLY_MESSAGE, canRunAgent, hasPaidAccess, runDecision,
  isReadSurface, isRunSurface, isTrialOnlyMessage, READ_SURFACES, RUN_SURFACES,
} from "../../lib/trial-only-core.ts";
import { trialOfferCopy } from "../../lib/trial-core.ts";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const paid = (plan, extra = {}) => ({ plan, status: "active", accessUntil: NOW + 10 * 86_400_000, ...extra });

test("free / no-plan accounts cannot run the agent", () => {
  for (const doc of [null, undefined, {}, { plan: "free", status: "active", accessUntil: NOW + 99999 },
    { plan: "pro", status: "ended", accessUntil: NOW + 99999 },
    { plan: "pro", status: "active", accessUntil: NOW - 1 },
    { plan: "pro", status: "active", accessUntil: NOW + 99999, trial: true }]) {
    assert.equal(canRunAgent({ doc, now: NOW }), false, JSON.stringify(doc));
    assert.equal(runDecision({ doc, now: NOW }).reason, "no-plan");
  }
});

test("trial, paid and owner accounts run unchanged", () => {
  assert.equal(runDecision({ doc: paid("pro", { trialing: true }), now: NOW }).reason, "trial");
  assert.equal(runDecision({ doc: paid("plus", { trialing: true }), now: NOW }).allowed, true);
  assert.equal(runDecision({ doc: paid("max", { trialing: true }), now: NOW }).allowed, true);
  for (const plan of ["pro", "plus", "max"]) assert.equal(canRunAgent({ doc: paid(plan), now: NOW }), true, plan);
  // owner is never blocked, even with no billing document at all
  assert.equal(runDecision({ owner: true, doc: null, now: NOW }).reason, "owner");
  assert.equal(hasPaidAccess(paid("ultra"), NOW), true, "legacy plan ids still count as paid");
});

test("the refusal is one calm English trial line, never a red error", () => {
  assert.match(TRIAL_ONLY_MESSAGE, /\$1 for 3 days, then \$29\/mo/);
  assert.match(TRIAL_ONLY_MESSAGE, /view and export/);
  assert.equal(isTrialOnlyMessage(TRIAL_ONLY_MESSAGE), true);
  const gate = read("lib/paid-access-server.ts");
  assert.match(gate, /isOwner\(uid\)/, "owner bypass is server-side");
  assert.match(gate, /new RequestError\(TRIAL_ONLY_MESSAGE, 402\)/);
  assert.match(gate, /503/, "billing read failure fails closed calmly");
});

test("trial copy stays exactly simple", () => {
  assert.equal(trialOfferCopy("pro", NOW).headline, "$1 for 3 days, then $29/mo");
  assert.equal(trialOfferCopy("plus", NOW).headline, "$1 for 3 days, then $59/mo");
  assert.equal(trialOfferCopy("max", NOW).headline, "$5 for 3 days, then $100/mo");
  const cards = read("components/plans/PlanCards.tsx");
  assert.match(cards, /Billed monthly/);
  assert.match(cards, /Start for \$\{trial\.headline\.split\(" for "\)\[0\]\}/, "Start for $1 / Start for $5 button");
  assert.match(cards, /PLANS\.filter\(\(p\) => p\.price > 0\)/, "no free card");
  assert.equal(existsSync(new URL("../../components/landing2/Lower.tsx", import.meta.url)), false, "no landing pricing in app repo");
});

test("every run surface is gated server-side", () => {
  const billing = read("lib/billing-server.ts");
  // central gates: chat/dive tokens, any agent run, cloud, cloud browser, own-PC, video/site generation
  for (const fn of ["assertTokens", "assertCanRun", "assertPcAllowed", "assertCloudBrowserSlot", "consumeFeature"]) {
    const i = billing.indexOf(fn);
    assert.ok(i >= 0 && billing.slice(i, i + 900).includes("assertPaidAccess"), `${fn} must call assertPaidAccess`);
  }
  assert.match(billing, /meterDiveStep[\s\S]{0,1400}assertPaidAccess/, "new dive session gated");
  assert.match(billing, /meterPcAgent[\s\S]{0,1400}assertPaidAccess/, "new own-PC job gated");
  assert.match(billing, /canRun:/, "summary tells the UI who may run");
  assert.match(billing, /clearPaidAccessCache\(uid\)/, "activation clears the gate cache at once");

  const gated = {
    "lib/agent/worker.ts": /hasRunAccess/,            // queued never-started runs do not start
    "lib/mission.ts": /assertPaidAccess/,              // missions
    "lib/routines-server.ts": /hasRunAccess/,          // routine execution, lite + agent
    "lib/group-server.ts": /assertPaidAccess/,         // group runs
    "lib/team-server.ts": /assertPaidAccess/,          // team runs
    "lib/channel-agent.ts": /hasRunAccess/,            // WhatsApp/Telegram/Slack agent replies
    "lib/brief-server.ts": /hasRunAccess/,             // morning brief generation
    "lib/watchers-server.ts": /hasRunAccess/,          // proactive scanning
    "lib/proactive.ts": /hasRunAccess/,                // proactive messages
    "lib/proactive-start-server.ts": /hasRunAccess/,   // tool-connected auto start
    "lib/meetings-server.ts": /assertPaidAccess/,      // meeting bot join + auto-join
    "lib/voice-calls.ts": /assertPaidAccess/,          // outbound agent calls
    "lib/resend-server.ts": /hasRunAccess/,            // coworker email send + queue flush
    "lib/mcp/tools.ts": /hasRunAccess/,                // MCP tool execution
    "app/api/browser/route.ts": /assertPaidAccess/,
    "app/api/terminal/route.ts": /assertPaidAccess/,
    "app/api/tools/route.ts": /assertPaidAccess/,
    "app/api/plan-engine/route.ts": /assertPaidAccess/,
    "app/api/artifacts-run/route.ts": /assertPaidAccess/,
    "app/api/sites/route.ts": /assertPaidAccess/,
    "app/api/research/route.ts": /assertPaidAccess/,
    "app/api/voice/realtime/route.ts": /assertPaidAccess/,
    "app/api/voice/twiml/route.ts": /hasRunAccess/,    // inbound agent calls
    "app/api/e2b/shell/route.ts": /assertPaidAccess/,
    "app/api/e2b/warm/route.ts": /hasRunAccess/,       // no waking/billing a cloud browser
    "app/api/chat/route.ts": /assertCanRun/,
    "app/api/chat/stream/route.ts": /assertCanRun/,
    "app/api/vmaps/route.ts": /assertPaidAccess/,
    "app/api/e2b/plan/route.ts": /assertPaidAccess/,
    "app/api/learn/route.ts": /hasRunAccess/,
    "app/api/voice/web/route.ts": /assertPaidAccess/,
    "app/api/fix/route.ts": /assertPaidAccess/,
  };
  for (const [file, re] of Object.entries(gated)) assert.match(read(file), re, `${file} must enforce trial-only`);
});

test("history, files, settings and export stay readable without a plan", () => {
  for (const s of ["history", "files-view", "files-download", "export", "settings", "billing-state", "checkout", "stop-work"]) {
    assert.equal(isReadSurface(s), true, s);
    assert.equal(isRunSurface(s), false, s);
  }
  for (const s of RUN_SURFACES) assert.equal(isReadSurface(s), false, `${s} is a run surface`);
  assert.ok(READ_SURFACES.length >= 10);
  // read/manage routes never call the run gate
  for (const file of ["app/api/account/route.ts", "app/api/billing/state/route.ts", "app/api/billing/checkout/route.ts",
    "app/api/profile/route.ts", "app/api/attachments/route.ts", "app/api/media/route.ts"]) {
    assert.doesNotMatch(read(file), /assertPaidAccess|hasRunAccess/, `${file} must stay open`);
  }
  // stop/check/status actions stay open on gated routes
  assert.match(read("app/api/terminal/route.ts"), /action === "check" \|\| action === "stop"/);
  assert.match(read("app/api/artifacts-run/route.ts"), /case "status"/);
  assert.match(read("lib/mcp/tools.ts"), /venus\.chats/, "MCP chat listing stays readable");
});

test("signup/login lands on a clear trial screen; onboarding waits for the trial", () => {
  const gate = read("components/dashboard/TrialGate.tsx");
  assert.match(gate, /Start your trial to run your agent/);
  assert.match(gate, /\$1 for 3 days, then \$29\/mo/);
  assert.match(gate, /\$5 for 3 days, then \$100\/mo/);
  assert.match(gate, /Start for \$1/);
  assert.match(gate, /View my chats/, "never a trap: history one tap away");
  assert.match(gate, /buddy stands alone/);
  assert.match(read("app/dashboard/layout.tsx"), /<TrialGate \/>/);
  assert.match(read("app/m/layout.tsx"), /<TrialGate \/>/);
  assert.match(read("components/onboarding/Onboarding.tsx"), /access\.access !== "paid"\) return/, "onboarding after trial starts");
  assert.match(read("app/choose-plan/page.tsx"), /Start your trial/);
  assert.match(read("components/LimitModal.tsx"), /trialOnly/, "402 trial refusal becomes the calm sheet");
  assert.match(read("lib/secure-fetch.ts"), /start your trial to run your agent/);
});

test("no free claims in marketing, pricing, FAQ, onboarding or metadata", () => {
  const claim = /free plan|start free|start for free|start now for free|free forever|free to start|continue with free|use free|is it free|forever, on your own|free with your/i;
  const files = [
    "components/plans/PlanCards.tsx", "components/plans/PricingSection.tsx",
    "app/page.tsx", "app/choose-plan/page.tsx",
    "components/auth/AuthShell.tsx", "components/onboarding/Onboarding.tsx", "lib/seo.ts",
    "components/dashboard/TrialGate.tsx", "components/dashboard/PlansPanel.tsx",
    "components/dashboard/SettingsModal.tsx", "components/settings/sections.tsx",
    "components/settings/KeysSection.tsx", "components/dashboard/TrialBanner.tsx",
  ];
  for (const f of files) assert.doesNotMatch(read(f), claim, `${f} still claims free`);
  assert.doesNotMatch(read("lib/seo.ts"), /free/i, "app metadata carries no free/trial marketing copy");
});

test("no landing video proofs in the app repo (landing site keeps its own)", () => {
  assert.equal(existsSync(new URL("../../components/landing2/VideoProofs.tsx", import.meta.url)), false);
  assert.equal(existsSync(new URL("../../public/demo", import.meta.url)), false);
  assert.doesNotMatch(read("app/page.tsx"), /VideoProofs|\/demo\//);
});
