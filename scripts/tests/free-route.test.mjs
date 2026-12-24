import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

test("/free route opens the same landing page", () => {
  const page = readFileSync("app/free/page.tsx", "utf8");
  assert.match(page, /Landing2/);
  assert.match(page, /agenticvnus\.xyz\/free/);
  // trial-only: no free-plan promise in the route itself
  assert.doesNotMatch(page, /free plan included|start free|free forever/i);
});

test("static landing /free copy exists with fixed asset paths", () => {
  assert.ok(existsSync("apps/landing/free/index.html"));
  const html = readFileSync("apps/landing/free/index.html", "utf8");
  assert.match(html, /\.\.\/styles\.css/);
  assert.match(html, /\.\.\/demo\/demo-inbox\.mp4/);
});
