import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

// Prince: GitHub repo abb app/agent ki hogi — landing hissa hata do,
// Vercel wala hissa bilkul hata do. This guards both.
const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const exists = (p) => existsSync(new URL("../../" + p, import.meta.url));

test("no landing/marketing surface in the app repo", () => {
  for (const d of ["apps/landing", "app/pricing", "app/docs", "app/venus-dive", "app/terms",
    "app/privacy", "app/free", "components/landing", "components/landing2", "components/legal",
    "components/docs", "components/venus-dive", "app/sitemap.ts", "public/demo", "public/og-image.png"])
    assert.equal(exists(d), false, d);
  const root = read("app/page.tsx");
  assert.match(root, /Get the app/);
  assert.match(root, /Sign in/);
  assert.doesNotMatch(root, /Landing|PricingSection|VideoProofs/);
  // app/agent surfaces stay
  for (const d of ["app/dashboard", "app/m", "app/login", "app/checkout", "app/choose-plan",
    "app/site", "app/api/venus-dive", "mobile", "desktop", "services/bridge", "e2b-template"])
    assert.equal(exists(d), true, `${d} stays`);
});

test("no Vercel hosting dependency", () => {
  assert.equal(exists("vercel.json"), false);
  assert.equal(exists(".vercel"), false);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies["@vercel/functions"], undefined);
  assert.doesNotMatch(read("package-lock.json"), /@vercel\/functions/);
  assert.doesNotMatch(read(".env.example"), /VERCEL_/);
  for (const f of ["app/api/chat/stream/route.ts", "lib/channels.ts", "lib/mission.ts",
    "lib/pc-start-server.ts", "lib/voice-calls.ts", "lib/voice-rt.ts", "lib/whop-server.ts",
    "lib/sites-server.ts", "middleware.ts", "next.config.mjs"]) {
    const s = read(f);
    assert.doesNotMatch(s, /@vercel\/functions|VERCEL_|vercel\.app|api\.vercel\.com/, f);
  }
  // background work is fire-and-forget; the bridge/E2B owns long work
  assert.match(read("lib/channels.ts"), /void Promise\.resolve\(w\)\.catch/);
});

test("no user Vercel deploy tool; PC/mobile point at app host", () => {
  for (const f of ["lib/tools/catalog.ts", "lib/tools/api-presets.ts", "lib/tools/brand.ts",
    "lib/brand-logos.ts", "lib/fount/seed.ts", "lib/tools/pack/fields.ts", "lib/skill-library.ts"])
    assert.doesNotMatch(read(f), /vercel/i, f);
  assert.match(read("lib/fount/seed.ts"), /deploy\.site/);
  assert.equal(JSON.parse(read("desktop/config.json")).appUrl, "https://app.agenticvnus.xyz");
  assert.match(read("desktop/main.js"), /VENUS_APP_URL/);
  assert.match(read("mobile/capacitor.config.js"), /process\.env\.APP_URL \|\| "https:\/\/app\.agenticvnus\.xyz"/);
  assert.doesNotMatch(read("mobile/www/index.html"), /www\.agenticvnus/);
  assert.doesNotMatch(read("mobile/android/app/src/main/assets/capacitor.config.json"), /www\.agenticvnus/);
});

test("old marketing links redirect to the landing site", () => {
  const cfg = read("next.config.mjs");
  for (const p of ["/pricing", "/docs", "/venus-dive", "/terms", "/privacy", "/free"])
    assert.ok(cfg.includes(`"${p}"`), p);
  assert.match(cfg, /https:\/\/www\.agenticvnus\.xyz/);
  // in-app upgrade/legal links no longer point at removed routes
  assert.doesNotMatch(read("components/dashboard/TokenLimitBanner.tsx"), /href="\/pricing"/);
  assert.match(read("components/auth/LoginScreen.tsx"), /agenticvnus\.xyz\/terms/);
});
