import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isWorkspaceView, WORKSPACE_VIEWS } from "../../lib/workspace-view.ts";

// Prince's black page: "Connect apps" sent the workspace to a view that did
// not exist, so the chat hid and nothing rendered. Connectors is a real
// view now, and unknown views can never blank the stage.
test("connectors is a real workspace view", () => {
  assert.ok(WORKSPACE_VIEWS.includes("connectors"));
  assert.equal(isWorkspaceView("connectors"), true);
});

test("unknown views are rejected, never rendered as a black page", () => {
  for (const v of ["choose-plan", "docs", "settings", "", "nope"]) {
    assert.equal(isWorkspaceView(v), false, v);
  }
  const src = readFileSync(new URL("../../lib/workspace-view.ts", import.meta.url), "utf8");
  assert.match(src, /if \(!isWorkspaceView\(next\)\) next = "chat"/);
});

test("sidebar only swaps known views in place, real pages navigate", () => {
  const src = readFileSync(new URL("../../components/dashboard/Sidebar.tsx", import.meta.url), "utf8");
  assert.match(src, /else if \(isWorkspaceView\(key\)\) setWorkspaceView\(key\)/);
  assert.match(src, /else router\.push\(href\)/);
  assert.doesNotMatch(src, /as WorkspaceView/);
});

test("dashboard renders connectors inside the workspace with an error boundary", () => {
  const src = readFileSync(new URL("../../app/dashboard/page.tsx", import.meta.url), "utf8");
  assert.match(src, /workspaceView === "connectors"/);
  assert.match(src, /<ComposioHub mode="page"/);
  assert.match(src, /ViewErrorBoundary/);
});

test("connectors hub error offers Try again, page shows a skeleton", () => {
  const hub = readFileSync(new URL("../../components/connectors/ComposioHub.tsx", import.meta.url), "utf8");
  assert.match(hub, /Try again/);
  const page = readFileSync(new URL("../../app/connectors/page.tsx", import.meta.url), "utf8");
  assert.match(page, /Loading connectors/);
  assert.match(page, /ViewErrorBoundary/);
});
