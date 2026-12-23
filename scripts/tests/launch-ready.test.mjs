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

test('working indicator is only the dots pill in the chat (not under the buddy name)', () => {
  // Prince's reference video, 23 Dec 2026: after a command, a small dark rounded pill
  // bottom-left in the chat with three grey dots pulsing in sequence. Nothing else:
  // no words, no clock, nothing to expand. The blue square in the message box stops it.
  const runBar = read('components/dashboard/RunBar.tsx');
  assert.match(runBar, /rb-pill/);
  assert.match(runBar, /width: 64px; height: 36px/);
  assert.match(runBar, /aria-label="Working"/);
  assert.doesNotMatch(runBar, /fmtDur|ChevronDown|aria-expanded/);
  // ...and it hides while the background agent shows the same pill, so it is never shown twice.
  assert.match(runBar, /if \(agentShown\) return null/);
  const dock = read('components/agent/AgentDock.tsx');
  assert.match(dock, /<DotsPill \/>/);
  assert.doesNotMatch(dock, />Stop<|Thinking|fmtDur/);
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /<RunBar /);
  const header = read('components/dashboard/ChatHeader.tsx');
  assert.doesNotMatch(header, /vw-status/); // no status line under the buddy name pill
  const keeper = read('components/agent/RunKeeper.tsx');
  assert.doesNotMatch(keeper, /bottom-4/);
  assert.match(keeper, /top-3/);
});
