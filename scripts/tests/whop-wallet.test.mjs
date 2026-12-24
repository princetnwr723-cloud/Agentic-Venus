import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  walletDomains, walletCreateBody, walletEnrollBody, walletDomainOf,
  walletSummary, findWalletDomain, walletFileUrl,
  walletAutoDue, walletStatusWord, WALLET_RECHECK_MS,
} from "../../lib/whop-wallet-core.ts";

test("wallet domains: www first, apex second; env override respected", () => {
  assert.deepEqual(walletDomains({}), ["www.agenticvnus.xyz", "agenticvnus.xyz"]);
  assert.deepEqual(walletDomains({ WHOP_WALLET_DOMAINS: "https://shop.example.com/, www.example.com" }),
    ["shop.example.com", "www.example.com"]);
  assert.equal(walletFileUrl("www.agenticvnus.xyz"),
    "https://www.agenticvnus.xyz/.well-known/apple-developer-merchantid-domain-association");
});

test("create body: apple_pay capability only, never registration/website/DNS", () => {
  const b = walletCreateBody("www.agenticvnus.xyz", {});
  assert.deepEqual(b, { domain: "www.agenticvnus.xyz", apple_pay: {} });
  assert.equal(walletCreateBody("www.agenticvnus.xyz", { WHOP_COMPANY_ID: "biz_1" }).account_id, "biz_1");
  assert.deepEqual(walletEnrollBody(), { apple_pay: {} });
});

test("state mapping: ready/verified, pending, action_required, missing, unknown", () => {
  assert.equal(walletDomainOf("d", { apple_pay: { state: "ready" } }).state, "ready");
  assert.equal(walletDomainOf("d", { status: "verified" }).state, "ready");
  assert.equal(walletDomainOf("d", { apple_pay: { state: "pending" } }).state, "pending");
  const ar = walletDomainOf("d", { apple_pay: { state: "action_required" }, issues: [{ message: "Serve the file." }] });
  assert.equal(ar.state, "action_required"); assert.equal(ar.message, "Serve the file.");
  assert.equal(walletDomainOf("d", null).state, "not_set_up");
  assert.equal(walletDomainOf("d", { apple_pay: null }).state, "not_set_up");
  assert.equal(walletDomainOf("d", { apple_pay: { state: "weird" } }).state, "unknown");
});

test("summary: www decides; ready means both wallets on", () => {
  assert.equal(walletSummary([walletDomainOf("www", { apple_pay: { state: "ready" } }),
    walletDomainOf("apex", null)]).state, "ready");
  assert.match(walletSummary([walletDomainOf("www", { apple_pay: { state: "ready" } })]).message, /Apple Pay & Google Pay are on/);
  assert.equal(walletSummary([]).state, "not_set_up");
});

test("find domain in list responses", () => {
  const list = { data: [{ id: "dom_1", domain: "www.agenticvnus.xyz", apple_pay: { state: "ready" } }] };
  assert.equal(findWalletDomain(list, "www.agenticvnus.xyz").id, "dom_1");
  assert.equal(findWalletDomain(list, "agenticvnus.xyz"), null);
  assert.equal(findWalletDomain(null, "x"), null);
});

test("no button, no owner account: card and owner route are gone", () => {
  assert.equal(existsSync(new URL("../../components/billing/WalletDomainsCard.tsx", import.meta.url)), false);
  assert.equal(existsSync(new URL("../../app/api/billing/wallet-domains/route.ts", import.meta.url)), false);
  const panel = readFileSync(new URL("../../components/dashboard/PlansPanel.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(panel, /WalletDomains|Turn on Apple Pay/);
  const server = readFileSync(new URL("../../lib/whop-server.ts", import.meta.url), "utf8");
  assert.doesNotMatch(server, /isOwner|OWNER_EMAILS|OWNER_UIDS/);
});

test("auto registration: first run due, ready stops forever, pending throttles hourly", () => {
  const now = 1_000_000_000_000;
  assert.equal(walletAutoDue(null, now), true);
  assert.equal(walletAutoDue(undefined, now), true);
  assert.equal(walletAutoDue({ state: "ready", lastAttemptAt: 0 }, now), false);
  assert.equal(walletAutoDue({ state: "ready" }, now + 365 * 24 * WALLET_RECHECK_MS), false);
  assert.equal(walletAutoDue({ state: "pending", lastAttemptAt: now - 1000 }, now), false);
  assert.equal(walletAutoDue({ state: "pending", lastAttemptAt: now - WALLET_RECHECK_MS }, now), true);
  assert.equal(walletAutoDue({ state: "action_required", lastAttemptAt: now - WALLET_RECHECK_MS - 1 }, now), true);
  assert.equal(walletAutoDue({ state: "not_set_up" }, now), true);
});

test("status word: ready / pending / not set up", () => {
  assert.equal(walletStatusWord("ready"), "ready");
  assert.equal(walletStatusWord("pending"), "pending");
  assert.equal(walletStatusWord("action_required"), "pending");
  assert.equal(walletStatusWord("not_set_up"), "not set up");
  assert.equal(walletStatusWord(undefined), "not set up");
});

test("triggers: checkout creation and /api/status, fire-and-forget, checkout never waits", () => {
  const server = readFileSync(new URL("../../lib/whop-server.ts", import.meta.url), "utf8");
  // checkout kicks it off synchronously without awaiting the wallet job
  assert.match(server, /export async function createWhopCheckout[\s\S]*?ensureWalletsAuto\(\); \/\/ Apple\/Google Pay/);
  assert.doesNotMatch(server, /await ensureWalletsAuto/);
  // driver: throttled, persisted, fire-and-forget, swallows failures
  assert.match(server, /walletAutoDue\(record\)/);
  assert.match(server, /collection\("ops"\)\.doc\("whopWallets"\)/);
  assert.match(server, /void Promise\.resolve\(job\)\.catch/);
  assert.doesNotMatch(server, /@vercel\/functions/);
  assert.match(server, /wallets must never break checkout or status/);
  const status = readFileSync(new URL("../../app/api/status/route.ts", import.meta.url), "utf8");
  assert.match(status, /ensureWalletsAuto\(\);/);
  assert.match(status, /walletStatusWord\(w\.state\)/);
  assert.doesNotMatch(status, /WHOP_API_KEY.*wallets|isOwner/);
});

test("verification file ships in public/.well-known", () => {
  const p = new URL("../../public/.well-known/apple-developer-merchantid-domain-association", import.meta.url);
  assert.ok(existsSync(p));
  assert.ok(readFileSync(p, "utf8").trim().length > 20);
});
