import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toolKey, starterJobs, starterProposals, pickCards, connectedMessage } from "../../lib/proactive-start-core.ts";

test("connected tool names normalise from any connect flow", () => {
  assert.equal(toolKey("gmail"), "gmail");
  assert.equal(toolKey("google-calendar"), "calendar");
  assert.equal(toolKey("composio:slack"), "slack");
  assert.equal(toolKey("Google Sheets"), "sheets");
});

test("starter jobs are English, concrete and drafts-only", () => {
  for (const tool of ["gmail", "calendar", "github", "slack", "hubspot", "stripe", "notion"]) {
    for (const j of starterJobs(tool)) {
      assert.match(j.title, /Shall I/);
      assert.match(j.goal, /do not|Do NOT/i);
      assert.ok(j.why.length > 40);
    }
  }
  assert.match(starterJobs("linear")[0].title, /connected/);
});

test("proposals have stable ids and cards cap at three, answered never return", () => {
  const a = starterProposals("gmail", 1000);
  const b = starterProposals("gmail", 2000);
  assert.deepEqual(a.map((p) => p.id), b.map((p) => p.id));
  assert.ok(a.every((p) => /^p[0-9a-z]{7}$/.test(p.id) && p.status === "pending"));
  const many = [...a, ...starterProposals("stripe", 1000), ...starterProposals("hubspot", 1000), ...starterProposals("calendar", 1000)];
  assert.equal(pickCards(many, new Set()).length, 3);
  assert.ok(!pickCards(many, new Set([many[0].id])).some((c) => c.id === many[0].id));
});

test("connecting a tool kicks the engine and cards ask yes or no", () => {
  const page = readFileSync(new URL("../../app/connectors/page.tsx", import.meta.url), "utf8");
  assert.match(page, /action: "connected"/);
  const server = readFileSync(new URL("../../lib/proactive-start-server.ts", import.meta.url), "utf8");
  assert.match(server, /enabled: true/);
  assert.match(server, /runWatchersForUser/);
  const cards = readFileSync(new URL("../../components/dashboard/ProactiveCards.tsx", import.meta.url), "utf8");
  assert.match(cards, /Yes, do it/);
  assert.match(connectedMessage("Gmail", 2), /Just say yes/);
});
