import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// App/agent-only repo: no landing page here. /free (and the other marketing
// paths) redirect to the landing site; the root is Get the app / Sign in.
test("marketing routes are gone and redirect to the landing site", () => {
  for (const d of ["app/free", "app/pricing", "app/docs", "app/venus-dive", "app/terms", "app/privacy", "apps/landing", "components/landing2"])
    assert.equal(existsSync(d), false, `${d} must not exist in the app repo`);
  const cfg = readFileSync("next.config.mjs", "utf8");
  assert.match(cfg, /https:\/\/www\.agenticvnus\.xyz/);
  for (const p of ["/pricing", "/docs", "/venus-dive", "/terms", "/privacy", "/free"])
    assert.ok(cfg.includes(`"${p}"`), `${p} redirects to the landing site`);
});

test("root is a Get the app / Sign in screen, no landing, no free-plan promise", () => {
  const page = readFileSync("app/page.tsx", "utf8");
  assert.match(page, /Get the app/);
  assert.match(page, /DOWNLOAD_LINKS/);
  assert.match(page, /href="\/login"/);
  assert.doesNotMatch(page, /Landing2|free plan included|start free|free forever/i);
});
