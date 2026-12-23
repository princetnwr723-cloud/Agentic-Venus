import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("no 30s routine wake polling; Firestore-timed wake instead", () => {
  const s = read("components/NativeBridge.tsx");
  assert.ok(!s.includes("setInterval(wake, 30_000)"));
  assert.ok(s.includes('collection(db, "users", user.uid, "routines")'));
});

test("proactive cards do not poll every minute", () => {
  const s = read("components/dashboard/ProactiveCards.tsx");
  assert.ok(!s.includes("}, 60_000)"));
  assert.ok(s.includes("10 * 60_000"));
});

test("brief sync throttled to 30 minutes", () => {
  assert.ok(read("components/BriefCenter.tsx").includes("30 * 60_000"));
});

test("middleware skips static files", () => {
  assert.ok(read("middleware.ts").includes("favicon.ico"));
});

test("status endpoint is CDN cached", () => {
  assert.ok(read("app/api/status/route.ts").includes("s-maxage=60"));
});

test("agent reply path untouched by cpu saving", () => {
  const s = read("app/dashboard/page.tsx");
  assert.ok(s.includes("/api/chat/stream"));
});
