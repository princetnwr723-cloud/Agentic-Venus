import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const exists = (p) => fs.existsSync(new URL('../../' + p, import.meta.url));

test('Venus Dive is fully removed (Play-safe: no accessibility service)', () => {
  for (const p of ['app/m/dive/page.tsx','app/api/dive/step/route.ts','lib/dive-core.ts','lib/native-dive.ts',
                   'mobile/native/android/VenusDiveService.java','mobile/assets/android/xml/venus_dive_accessibility.xml'])
    assert.equal(exists(p), false, p + ' must not exist');
  assert.doesNotMatch(read('mobile/scripts/prepare-android.mjs'), /VenusDive|BIND_ACCESSIBILITY/);
  assert.doesNotMatch(read('app/m/page.tsx'), /\/m\/dive/);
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
