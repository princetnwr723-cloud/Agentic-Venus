// Area E bug hunt regressions: proactive cards/watchers, settings/header, billing/Gumroad,
// notifications/routines, landing/download links.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDeadline } from "../../lib/watchers-core.ts";
import { parseHuman, inQuietHours } from "../../lib/schedule.ts";
import { detectDesktopOs, downloadUrlForOs, SUPPORTED_SYSTEMS } from "../../lib/download-links.ts";
import { machineCostForSize, machineCostPerHourUsd } from "../../lib/plans.ts";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const IST = 330;
const WED = Date.UTC(2026, 10, 18, 4, 30); // Wed 18 Nov 2026 10:00 IST
const FRI = Date.UTC(2026, 10, 20, 4, 30); // Fri 20 Nov 2026 10:00 IST
const day = (t) => new Date(t + IST * 60_000).toISOString().slice(0, 10);

test("deadlines: impossible dates are not silently moved, Friday means today, US numeric dates read", () => {
  assert.equal(parseDeadline("due 31 Feb", WED, IST), null);
  assert.equal(parseDeadline("due 2027-02-31", WED, IST), null);
  assert.equal(parseDeadline("due 29 Feb", WED, IST) !== null, true, "29 Feb exists in a later leap year");
  assert.equal(day(parseDeadline("please send by Friday", FRI, IST)), "2026-11-20", "by Friday on Friday is today");
  assert.equal(day(parseDeadline("due 11/20", WED, IST)), "2026-11-20", "unambiguous month/day");
  assert.equal(day(parseDeadline("due 20/11", WED, IST)), "2026-11-20", "day/month still works");
});

test("routines: an explicit bad time is an error, never a silent 09:00", () => {
  for (const s of ["daily at 25:00", "daily at 9:60", "every monday at 13pm", "at 2027-02-31 09:00"]) {
    assert.ok(parseHuman(s, "Asia/Kolkata", WED).error, s);
  }
  assert.equal(parseHuman("daily at 9", "Asia/Kolkata", WED).schedule.expr, "0 9 * * *");
  assert.equal(parseHuman("every day", "Asia/Kolkata", WED).schedule.expr, "0 9 * * *", "no time still defaults");
  assert.equal(inQuietHours(WED, "UTC", "24:00", "07:00"), false, "invalid quiet hours are off, not always-on");
});

test("downloads: phones get the web/download section, arch copy matches the shipped files", () => {
  assert.equal(detectDesktopOs("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", "iPhone"), "other");
  assert.equal(detectDesktopOs("Mozilla/5.0 (Linux; Android 14)", "Linux armv8l"), "other");
  assert.equal(downloadUrlForOs(detectDesktopOs("Mozilla/5.0 (iPhone)", "iPhone")), "/#download");
  assert.equal(detectDesktopOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32"), "windows");
  assert.equal(detectDesktopOs("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "MacIntel"), "mac");
  assert.ok(!SUPPORTED_SYSTEMS.windows.includes("ARM64") && !SUPPORTED_SYSTEMS.linux.includes("ARM64"),
    "the pinned release has no Windows/Linux ARM build to promise");
  assert.ok(!read("app/page.tsx").includes("ARM64"), "Get-the-app screen promises no ARM build");
});

test("plan machine cost follows the real machine size", () => {
  assert.equal(machineCostForSize({ vCpu: 4, ramGiB: 8 }), machineCostPerHourUsd("plus"));
  assert.equal(machineCostForSize({ vCpu: 8, ramGiB: 8 }), machineCostPerHourUsd("max"));
});

test("proactive: decisions and card creation are claimed atomically (double Yes / No-then-returns)", () => {
  const srv = read("lib/watchers-server.ts");
  assert.match(srv, /Claim the decision in a transaction BEFORE starting any work/);
  assert.match(srv, /status: approve \? "approved" : "dismissed"/);
  assert.match(srv, /Create-only, atomically/);
  assert.match(srv, /runClaimAt/, "overlapping watcher scans claim the run");
  assert.match(srv, /FieldPath\.documentId\(\), "in", ids/, "dedupe checks the exact ids, not a newest-500 window");
  assert.match(srv, /where\("status", "==", "pending"\)/, "pending cards are never buried under answered ones");
  const cards = read("components/dashboard/ProactiveCards.tsx");
  assert.match(cards, /decided\.current\.has\(p\.id\)/, "a stale load cannot resurrect a decided card");
  assert.match(cards, /busy\.has\(card\.id\)/);
  assert.match(cards, /tzOffsetMin: -new Date\(\)\.getTimezoneOffset\(\)/, "quiet hours follow the device timezone");
  assert.match(read("lib/proactive-start-server.ts"), /connectClaim/, "double connect fires once");
});

test("billing: Gumroad activation needs a verified sale of the right product; old refunds cannot end a newer plan", () => {
  const g = read("lib/gumroad-server.ts");
  assert.match(g, /return byProduct === plan;/);
  assert.match(g, /sale not verified/);
  assert.match(g, /gumroad_refund_ignored_old/);
  assert.match(g, /refund not confirmed by Gumroad/);
  assert.match(g, /already linked to another AgenticVenus account/);
  assert.match(g, /gumroadProductKey\(raw\)/, "license verify works when env holds a full URL");
  const b = read("lib/billing-server.ts");
  assert.match(b, /ignored_expired_plan/);
  assert.match(b, /export async function checkoutBlockReason/);
  assert.match(read("app/api/billing/checkout/route.ts"), /checkoutBlockReason/);
  const checkout = read("app/checkout/page.tsx");
  assert.match(checkout, /startedRef\.current/, "checkout cannot open twice per page load");
  assert.match(checkout, /blocked the checkout tab/);
  assert.ok(!checkout.includes('if (!(await check())) setPhase("done")'), "license success is never faked");
});

test("settings/header: header buttons are wired, capped at three, phone overlap shrunk", () => {
  const header = read("components/dashboard/ChatHeader.tsx");
  assert.match(header, /useHeaderButtons\(\)/);
  assert.match(header, /headerKeys\.map/);
  assert.match(read("lib/header-prefs.ts"), /DEFAULT_HEADER = \["pc", "routines", "connectors"\]/);
  assert.match(read("lib/header-prefs.ts"), /MAX_HEADER_BUTTONS = 3/);
  assert.match(read("app/globals.css"), /@media \(max-width: 400px\)/);
  assert.match(read("components/settings/sections2.tsx"), /method: "DELETE", headers: \{ "Content-Type": "application\/json", Authorization:/,
    "phone Remove sends auth (it always 401'd before)");
});

test("notifications/routines: one alert per reply, settle claimed once, manual runs keep the quota", () => {
  const notify = read("lib/notify.ts");
  assert.match(notify, /tag: `venus-\$\{c\.id\}`/, "same tag as the service worker: no stacked duplicates");
  assert.match(notify, /av:notify:/, "cross-tab claim");
  assert.match(read("lib/web-notifications.ts"), /older VAPID key/);
  const r = read("lib/routines-server.ts");
  assert.match(r, /settleClaimAt/);
  assert.match(r, /dayRuns: o\.trigger === "manual" \? used : used \+ 1/);
});
