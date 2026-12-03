import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE_TIERS, tierOf, statsForTier, insightsForTier, statsViewText, insightsViewText } from '../../lib/site-plan.ts';
import { publicInsights } from '../../lib/vapp-insights.ts';
import { summarize, dayKey } from '../../lib/site-core.ts';
import { templateSpec } from '../../lib/vapp-templates.ts';

const NOW = Date.parse('2026-12-02T10:00:00Z');
const D = (n) => dayKey(NOW - n * 86_400_000);

test('tiers only ever grow with the plan, and an unknown plan gets the smallest one', () => {
  const order = ['free', 'pro', 'plus', 'max', 'max2x', 'ultra', 'owner'].map((k) => SITE_TIERS[k]);
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i].sites >= order[i - 1].sites, `sites ${order[i].id}`);
    assert.ok(order[i].historyDays >= order[i - 1].historyDays, `history ${order[i].id}`);
    for (const f of ['referrers', 'countries', 'devices', 'revenue', 'topItems', 'hours']) assert.ok(!order[i - 1][f] || order[i][f], `${f} never taken away at ${order[i].id}`);
  }
  assert.equal(tierOf('nonsense').id, 'free');
  assert.equal(tierOf(undefined).id, 'free');
  assert.equal(SITE_TIERS.free.name, 'Trial', 'there is no free plan any more');
});

const docs = [
  { day: D(0), views: 5, uniques: 4, p: { '%2f': 5 }, r: { 'google.com': 3 }, g: { IN: 5 }, d: { mobile: 4, desktop: 1 } },
  { day: D(10), views: 20, uniques: 15 },
  { day: D(40), views: 50, uniques: 40 },
];
test('visits are cut to the plan on the server side: nothing locked is in the answer', () => {
  const s = summarize(docs, NOW, 0, 90);
  const trial = statsForTier(s, SITE_TIERS.free);
  assert.equal(trial.last30, null);
  assert.equal(trial.referrers, null); assert.equal(trial.countries, null); assert.equal(trial.devices, null);
  assert.equal(trial.series.length, 7);
  assert.ok(trial.pages.length >= 1, 'top pages are for everybody');
  assert.deepEqual(trial.locked.map((l) => l.plan), ['Pro', 'Pro', 'Plus', 'Plus']);
  assert.ok(!JSON.stringify(trial).includes('google.com'), 'a locked breakdown must not leak in the payload');

  const pro = statsForTier(summarize(docs, NOW, 0, 30), SITE_TIERS.pro);
  assert.deepEqual(pro.last30, { views: 25, uniques: 19 });
  assert.equal(pro.referrers[0].name, 'google.com');
  assert.equal(pro.countries, null);
  assert.equal(pro.series.length, 30);

  const max = statsForTier(s, SITE_TIERS.max, 90);
  assert.equal(max.series.length, 90);
  assert.equal(max.locked.length, 0);
  assert.deepEqual(max.last30, { views: 25, uniques: 19 });
  assert.ok(max.devices.mobile === 4);
});

test('the agent text says what the plan leaves out', () => {
  const t = statsViewText('Shop', 'https://shop.x', statsForTier(summarize(docs, NOW, 0, 7), SITE_TIERS.free));
  assert.match(t, /Last 30 days: not in this plan/);
  assert.match(t, /Came from: not in this plan/);
  assert.match(t, /Not included in this plan: .*where visitors came from \(Pro\)/);
  const all = statsViewText('Shop', 'https://shop.x', statsForTier(summarize(docs, NOW, 0, 90), SITE_TIERS.max, 90));
  assert.ok(!/not in this plan/.test(all) && !/Not included/.test(all));
});

// ---------------- the numbers of a store / booking page ----------------
const spec = { ...templateSpec('restaurant', 'Dhaba'), public: { enabled: true, kind: 'order', collection: 'orders' } };
const T = (hoursAgo) => NOW - hoursAgo * 3_600_000;
const order = (ts, total, lines, status = 'New', src = 'public') => ({ id: Math.random().toString(36).slice(2, 12), c: 'orders', d: { total, lines }, status, ts, ut: ts, src });
const recs = [
  order(T(1), 300, [{ name: 'Paneer', qty: 2, price: 100 }, { name: 'Naan', qty: 2, price: 50 }]),
  order(T(2), 100, [{ name: 'Paneer', qty: 1, price: 100 }], 'Done'),
  order(T(3), 999, [{ name: 'Thali', qty: 1, price: 999 }], 'Cancelled'),
  order(T(30), 150, [{ name: 'Naan', qty: 3, price: 50 }]),
  order(T(24 * 40), 80, [{ name: 'Old', qty: 1, price: 80 }]),
  order(T(1), 777, [{ name: 'Owner typed', qty: 1, price: 777 }], 'New', 'owner'),
  { id: 'x', c: 'menu', d: { name: 'Paneer' }, status: '', ts: T(1), ut: T(1), src: 'public' },
];
test('public page numbers: only what customers placed, cancelled orders earn nothing', () => {
  const i = publicInsights(recs, spec, NOW, 30);
  assert.equal(i.kind, 'order'); assert.equal(i.label, 'orders');
  assert.equal(i.last30.n, 4, 'owner-typed and other collections are not counted');
  assert.equal(i.last30.revenue, 550, '300 + 100 + 150, the cancelled 999 is not money');
  assert.equal(i.series.length, 30);
  assert.deepEqual(i.topItems.slice(0, 2).map((x) => [x.name, x.qty]), [['Naan', 5], ['Paneer', 3]]);
  assert.ok(!i.topItems.some((x) => x.name === 'Thali'), 'cancelled items are not best sellers');
  assert.ok(!i.topItems.some((x) => x.name === 'Old'), 'best sellers cover the same window as the chart');
  assert.equal(i.hours.reduce((a, b) => a + b, 0), 4);
  assert.equal(i.byStatus.find((x) => x.name === 'Cancelled').n, 1);
  assert.equal(publicInsights(recs, { ...spec, public: undefined }, NOW), null);
  assert.equal(publicInsights(recs, { ...spec, public: { ...spec.public, enabled: false } }, NOW), null);
});

test('public page numbers are cut to the plan: money, best sellers and hours stay out of a small plan', () => {
  const i = publicInsights(recs, spec, NOW, 30);
  const trial = insightsForTier(i, SITE_TIERS.free);
  assert.equal(trial.last30, null);
  assert.equal(trial.topItems, null); assert.equal(trial.hours, null);
  assert.equal(trial.today.revenue + trial.last7.revenue, 0, 'no money in a plan without it');
  assert.ok(trial.series.every((x) => x.revenue === 0));
  assert.ok(trial.last7.n >= 3, 'the count of orders is for everybody');
  assert.ok(!JSON.stringify(trial).includes('Paneer'));

  const pro = insightsForTier(i, SITE_TIERS.pro);
  assert.equal(pro.last30.revenue, 550);
  assert.equal(pro.topItems, null);
  const plus = insightsForTier(i, SITE_TIERS.plus);
  assert.equal(plus.topItems[0].name, 'Naan'); assert.equal(plus.hours, null);
  const max = insightsForTier(i, SITE_TIERS.max);
  assert.equal(max.hours.length, 24); assert.equal(max.locked.length, 0);
  assert.match(insightsViewText('Dhaba', max), /550/);
  assert.match(insightsViewText('Dhaba', trial), /not in this plan/);
});

test('a booking page has no money and no best sellers to lock', () => {
  const b = { ...templateSpec('salon', 'Glow'), public: { enabled: true, kind: 'booking', collection: 'appointments' } };
  const rec = { id: 'a', c: 'appointments', d: { name: 'Riya' }, status: 'New', ts: T(2), ut: T(2), src: 'public' };
  const i = publicInsights([rec], b, NOW, 30);
  assert.equal(i.label, 'bookings'); assert.equal(i.last7.n, 1); assert.equal(i.last7.revenue, 0); assert.deepEqual(i.topItems, []);
  const v = insightsForTier(i, SITE_TIERS.free);
  assert.ok(!v.locked.some((l) => /money|best-selling/.test(l.what)));
});
