import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const modal = readFileSync("components/dashboard/SettingsModal.tsx", "utf8");
const sections = readFileSync("components/settings/sections.tsx", "utf8");
const billing = readFileSync("lib/billing-client.ts", "utf8");

test("settings home matches the reference sheet structure", () => {
  for (const label of ["Settings", "Connectors", "Devices", "Wallet", "Secure credentials store", "Permissions", "Messaging channels", "Notifications", "Appearance", "Venus Dive", "Meetings", "Help", "Sign out", "Delete account"])
    assert.ok(modal.includes(`label: "${label}"`) || modal.includes(`>${label}<`), `missing row ${label}`);
  assert.match(modal, /rounded-\[26px\] bg-panel2/); // grouped rounded cards
  assert.match(modal, /ChevronRight/);
  assert.match(modal, /Search settings/);
});

test("plan card uses real usage, not invented numbers", () => {
  assert.match(modal, /useAccess\(\)/);
  assert.match(modal, /pc\?\.limitSeconds/);
  assert.match(modal, /Upgrade/);
  assert.match(billing, /pc: d\.pc/);
  assert.doesNotMatch(modal, /2\.9B|Additional tokens/);
});

test("every settings row opens a real section or page", () => {
  for (const href of ["/connectors", "/control#rules", "/control#channels", "/docs", "/account"])
    assert.ok(modal.includes(`href: "${href}"`), `missing ${href}`);
  for (const section of ["general", "notifications", "account", "appearance", "usage", "plans", "wallet", "keys", "workspaces", "tools", "shortcuts", "downloads", "archived"])
    assert.ok(modal.includes(`view === "${section}"`), `section ${section} not reachable`);
  for (const page of ["app/connectors/page.tsx", "app/control/page.tsx", "app/docs/page.tsx", "app/account/page.tsx", "app/venus-dive/page.tsx"])
    assert.ok(existsSync(page), `missing page ${page}`);
});

test("appearance includes buddy size", () => {
  assert.match(sections, /Buddy size/);
  assert.match(sections, /setBuddySize/);
});
