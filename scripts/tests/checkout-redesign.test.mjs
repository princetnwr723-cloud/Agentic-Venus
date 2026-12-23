import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../../app/checkout/page.tsx", import.meta.url), "utf8");
const embed = readFileSync(new URL("../../components/billing/WhopCheckoutEmbed.tsx", import.meta.url), "utf8");

test("checkout: Whop embed is themed to the site (readable price/promo/terms in dark and light)", () => {
  assert.match(embed, /appearance=\{\{ theme: \{ appearance: theme/, "embed receives the site theme");
  assert.match(embed, /useTheme\(\)/, "theme comes from the site theme, not a hard-coded guess");
});

test("checkout: no Gumroad-era UI (license box gone, backend stays dormant)", () => {
  assert.ok(!/License key|Paid through Gumroad|license/i.test(page), "no license-key UI on checkout");
});

test("checkout: summary first, payment second; no summary card below the form", () => {
  const summaryAt = page.indexOf("{summary}");
  const paymentAt = page.indexOf('aria-label="Payment"');
  assert.ok(summaryAt > -1 && paymentAt > summaryAt, "summary renders before payment (phone column + PC left column)");
  assert.equal(page.match(/Order summary/g)?.length, 1, "one order summary only");
  assert.match(page, /Due today/, "Prince checkout-final design: due-today summary");
  assert.match(page, /Choose plan/, "Prince checkout-final design: plan picker");
});

test("checkout: confirming state only after a payment attempt, never before paying", () => {
  assert.ok(!/I already paid/.test(page), "no 'I already paid' box before paying");
  assert.match(page, /onComplete=\{\(\) => \{ setPhase\("confirming"\)/, "confirming starts on embed completion");
  assert.match(page, /status === "succeeded"/, "off-site return confirms quietly");
  assert.match(page, /slowConfirm/, "calm slow-confirmation line exists");
});

test("checkout: plan switching, hosted fallback and success state kept", () => {
  assert.match(page, /sellablePlans\(\)/, "Pro/Plus/Max selectable");
  assert.match(page, /Continue to secure payment/, "hosted Whop fallback kept");
  assert.match(page, /cloud hours every month/, "success/summary shows hours");
  assert.match(page, /Open AgenticVenus/, "success button into the app");
});

test("checkout: trial summary never squeezes into a narrow column (tablet photo 23 Dec)", () => {
  assert.match(page, /Order summary" className=\{`\$\{card\} w-full min-w-0/, "summary is full width, min-w-0");
  assert.match(page, /flex flex-wrap items-baseline justify-between/, "timeline rows wrap instead of squeezing");
  assert.match(page, /min-w-0 break-words">\{trial\.date\}/, "charge date can wrap as a full line");
  const panel = readFileSync(new URL("../../components/dashboard/PlansPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /flex flex-wrap items-center justify-between/, "plans header wraps on tablet");
  const cards = readFileSync(new URL("../../components/plans/PlanCards.tsx", import.meta.url), "utf8");
  assert.match(cards, /flex flex-wrap items-baseline/, "trial price line wraps, never one word per line");
});
