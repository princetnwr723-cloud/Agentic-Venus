import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const exists = (p) => fs.existsSync(new URL('../../' + p, import.meta.url));

test('Venus Dive is PC-only: no mobile dive, no accessibility control (Play-safe)', () => {
  // Prince removed mobile Venus Dive on 20 Dec 2026 — PC (Windows/Mac) only.
  for (const p of ['mobile/native/android/VenusDiveService.java',
                   'mobile/native/android/VenusDiveAccessibilityService.java',
                   'mobile/native/android/VenusDiveOverlay.java',
                   'mobile/native/android/VenusDiveController.java',
                   'mobile/native/android/VenusDivePlugin.java',
                   'lib/native-venus-dive.ts'])
    assert.equal(exists(p), false, p + ' must not exist');
  const prep = read('mobile/scripts/prepare-android.mjs');
  assert.doesNotMatch(prep, /VenusDive|BIND_ACCESSIBILITY_SERVICE|SYSTEM_ALERT_WINDOW|MEDIA_PROJECTION/);
  assert.doesNotMatch(read('components/dashboard/Sidebar.tsx'), /PC\/Android|native-venus-dive/);
  assert.match(read('components/dashboard/Sidebar.tsx'), />PC</);
});

test('Gumroad payments: checkout, ping webhook, license activation, plans open', () => {
  assert.match(read('app/api/billing/checkout/route.ts'), /gumroadCheckoutUrl/);
  assert.match(read('lib/gumroad-server.ts'), /handleGumroadPing/);
  assert.match(read('lib/gumroad-server.ts'), /licenses\/verify/);
  assert.match(read('lib/plans.ts'), /paidPlansOpen[\s\S]*?!== "false"/);
  assert.doesNotMatch(read('components/plans/PricingSection.tsx'), /Paddle|coming soon/i);
});

test('work survives switching pages: server-first + resume + floating run bar', () => {
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /SERVER FIRST/);
  assert.match(page, /venus\.pendingTurn/);
  assert.match(page, /Resumed your last task/);
  const keeper = read('components/agent/RunKeeper.tsx');
  assert.match(keeper, /Working/);
  assert.match(keeper, /\/dashboard\?chat=/);
});

test('run bar is the original in-chat bar: status line, timer and steps (not under the buddy name)', () => {
  // Prince directed the run bar back to the original design on 20 Dec 2026 ("runbar ka
  // system pahale jaisa kr do"): status below the buddy name was reverted. The bar lives
  // in the chat with its status line, live timer and expandable steps list.
  const runBar = read('components/dashboard/RunBar.tsx');
  assert.match(runBar, /rb-dot/);
  assert.match(runBar, /fmtDur/);
  assert.match(runBar, /role="status"/);
  assert.match(runBar, /steps/);
  // ...and it hides while the background agent's own bar (AgentDock) is on screen, so the
  // same run is never shown twice.
  assert.match(runBar, /if \(agentShown\) return null/); // team system removed 21 Dec: no teamRun
  const dock = read('components/agent/AgentDock.tsx');
  assert.match(dock, /rb-dot|rb-text/);
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /<RunBar /);
  const header = read('components/dashboard/ChatHeader.tsx');
  assert.doesNotMatch(header, /vw-status/); // no status line under the buddy name pill
  const keeper = read('components/agent/RunKeeper.tsx');
  assert.doesNotMatch(keeper, /bottom-4/);
  assert.match(keeper, /top-3/);
});
