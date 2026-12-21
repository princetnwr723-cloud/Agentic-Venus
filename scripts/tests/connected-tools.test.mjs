import test from "node:test";
import assert from "node:assert/strict";
import { formatConnectedTools } from "../../lib/agent/connected-core.ts";
import { selectTools, FAST_BUDGET } from "../../lib/agent/fast-core.ts";

test("connected list: ready apps with what they can do, missing named, connected-first rule", () => {
  const out = formatConnectedTools({
    apps: [
      { slug: "gmail", status: "ready", tools: 42 },
      { slug: "googlecalendar", status: "ready", tools: 18 },
      { slug: "slack", status: "waiting" },
    ],
    builtin: ["web search + page reading", "cloud browser/computer"],
    role: "Inbox Manager",
    task: "inbox check karo",
  });
  assert.match(out, /YOUR CONNECTED TOOLS/);
  assert.match(out, /- Gmail: read\/search inbox, send, reply, drafts \(42 tools/);
  assert.match(out, /- Google Calendar:/);
  assert.match(out, /Switched on but NOT signed in yet: Slack/);
  assert.match(out, /Not connected:.*GitHub/);
  assert.doesNotMatch(out, /Not connected:.*Gmail/);
  assert.match(out, /CONNECTED FIRST/);
  assert.match(out, /Never open that app's website in the browser/);
  assert.match(out, /answer from THIS list exactly/);
});

test("role ordering: Inbox Manager sees Gmail before GitHub, accountant sees Sheets/Stripe first", () => {
  const apps = [
    { slug: "github", status: "ready" },
    { slug: "gmail", status: "ready" },
    { slug: "stripe", status: "ready" },
    { slug: "googlesheets", status: "ready" },
  ];
  const inbox = formatConnectedTools({ apps, role: "Inbox Manager email" });
  assert.ok(inbox.indexOf("- Gmail") < inbox.indexOf("- GitHub"), inbox);
  const acct = formatConnectedTools({ apps, role: "Accounting invoice sheet" });
  assert.ok(acct.indexOf("- Google Sheets") < acct.indexOf("- Gmail"), acct);
});

test("never fake: nothing connected says so, signed-in-not-enabled is not called ready", () => {
  const none = formatConnectedTools({ apps: [] });
  assert.match(none, /no app yet/);
  assert.match(none, /Not connected: Gmail/);
  const signed = formatConnectedTools({ apps: [{ slug: "notion", status: "signed-in" }] });
  assert.match(signed, /Signed in by the owner but not switched on/);
  assert.doesNotMatch(signed, /- Notion:/);
  const broken = formatConnectedTools({ apps: [{ slug: "gmail", status: "broken" }] });
  assert.match(broken, /Reconnect in Connectors.*Gmail/);
  assert.doesNotMatch(broken, /- Gmail:/);
});

test("disconnect reflects: same app ready then absent moves to Not connected", () => {
  const before = formatConnectedTools({ apps: [{ slug: "gmail", status: "ready" }] });
  assert.match(before, /- Gmail:/);
  const after = formatConnectedTools({ apps: [] });
  assert.doesNotMatch(after, /- Gmail:/);
  assert.match(after, /Not connected: Gmail/);
});

test("compact: typical list stays small next to the old prompt sections", () => {
  const out = formatConnectedTools({
    apps: ["gmail", "googlecalendar", "googlesheets", "googledrive", "github", "slack", "notion"].map((slug) => ({ slug, status: "ready", tools: 30 })),
    builtin: ["web search + page reading", "cloud browser/computer", "files"],
    role: "Main",
  });
  assert.ok(out.length < 1800, `connected block ${out.length} chars`);
});

test("fast payload: connected app tools offered first, cap unchanged", () => {
  const tools = [
    { name: "web.search", description: "search web" },
    { name: "composio.search", description: "find tool" },
    { name: "composio.run", description: "run tool" },
    ...Array.from({ length: 60 }, (_, i) => ({ name: `composio_other${i}.TOOL_${i}`, description: `other app ${i} action` })),
    { name: "composio_gmail.GMAIL_FETCH_EMAILS", description: "fetch emails" },
    { name: "composio_gmail.GMAIL_SEND_EMAIL", description: "send email" },
  ];
  const picked = selectTools(tools, "kuch check karo", "lookup", ["gmail"]);
  assert.ok(picked.length <= FAST_BUDGET.lookup.maxTools);
  assert.ok(picked.some((t) => t.name === "composio_gmail.GMAIL_FETCH_EMAILS"), picked.map((t) => t.name).join(","));
  const unconnected = selectTools(tools, "kuch check karo", "lookup", []);
  assert.ok(!unconnected.some((t) => t.name.startsWith("composio_gmail")), "not-connected app tools stay out of the light payload");
});
