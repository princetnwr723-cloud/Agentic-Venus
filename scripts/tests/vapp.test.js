import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOps, audit, buildOrderLines, cleanRecord, cleanSpec, compute, csvToInputs, dayKey, fence, money, nextStatus,
  parseCsv, parseDate, parseFence, parseNumber, pick, safeAppId, safeKey, upiLink, validUpi, cleanLines, aggregate, summarizeSpec,
} from '../../lib/vapp-core.ts';
import { TEMPLATE_KINDS, templateSpec } from '../../lib/vapp-templates.ts';

const NOW = Date.parse('2026-12-01T09:00:00Z'); // 14:30 in India
const rec = (c, d, status = '', ts = NOW, extra = {}) => ({ id: Math.random().toString(36).slice(2, 12), c, d, status, ts, ut: ts, ...extra });

test('every template survives cleaning with all its blocks and no loose ends', () => {
  for (const k of [...TEMPLATE_KINDS, 'custom']) {
    const s = templateSpec(k);
    assert.ok(s.title && s.pages.length >= 1, k);
    for (const p of s.pages) for (const b of p.blocks) {
      if (b.collection) assert.ok(s.collections[b.collection], `${k}: ${b.type} points at a real collection`);
      if (b.type === 'stats') assert.ok(b.items.length > 0);
    }
  }
  const r = templateSpec('restaurant', 'Sharma Dhaba');
  assert.equal(r.title, 'Sharma Dhaba');
  assert.deepEqual(Object.keys(r.collections).slice(0, 2), ['menu', 'orders']);
});

test('cleanSpec drops what cannot work and keeps the rest', () => {
  const notes = [];
  const s = cleanSpec({
    title: '  Chai  Point ', accent: 'red', tz: 99999,
    collections: { Sales: { fields: [{ label: 'Amount', type: 'money' }, { key: 'status' }, { label: 'Bad', type: 'weird' }] }, Empty: { fields: [] }, '': { fields: [{ key: 'a' }] } },
    pages: [{ title: 'Home', blocks: [{ type: 'table', collection: 'nope' }, { type: 'hack' }, { type: 'stats', items: [{ label: 'Total', collection: 'sales', agg: 'sum', field: 'amount' }, { label: 'x', collection: 'sales', agg: 'sum', field: 'ghost' }] }, 'junk'] }],
  }, notes);
  assert.equal(s.title, 'Chai Point');
  assert.equal(s.accent, '#3FC9AE');
  assert.equal(s.tz, 330);
  assert.deepEqual(Object.keys(s.collections), ['sales']);
  assert.deepEqual(s.collections.sales.fields.map((f) => f.key + ':' + f.type), ['amount:money', 'bad:text']);
  assert.equal(s.pages[0].blocks.length, 1);
  assert.equal(s.pages[0].blocks[0].items.length, 1);
  assert.ok(notes.length >= 3);
  assert.equal(cleanSpec(null).pages.length, 1);
  assert.equal(cleanSpec('x').kind, 'custom');
});

test('applyOps edits a copy, reports what failed, and never breaks the spec', () => {
  const base = templateSpec('shop');
  const r = applyOps(base, [
    { op: 'set_meta', title: 'Ravi Kirana', accent: '#112233' },
    { op: 'set_collection', name: 'suppliers', label: 'Suppliers', fields: [{ key: 'name', label: 'Name', required: true }, { key: 'phone', type: 'phone' }] },
    { op: 'add_page', title: 'Suppliers', icon: '🚚', blocks: [{ type: 'table', collection: 'suppliers' }, { type: 'table', collection: 'ghost' }] },
    { op: 'add_block', page: 'today', block: { type: 'chart', title: 'By payment', collection: 'sales', groupBy: 'payment', agg: 'sum', field: 'amount' } },
    { op: 'remove_block', page: 'today', index: 99 },
    { op: 'remove_page', page: 'nothing' },
    { op: 'explode' },
  ]);
  assert.equal(base.title, 'My Shop', 'original is untouched');
  assert.equal(r.spec.title, 'Ravi Kirana');
  assert.equal(r.spec.accent, '#112233');
  assert.ok(r.spec.collections.suppliers);
  const sup = r.spec.pages.find((p) => p.title === 'Suppliers');
  assert.equal(sup.blocks.length, 1);
  assert.equal(r.spec.pages.find((p) => p.id === 'today').blocks.at(-1).type, 'chart');
  assert.ok(r.notes.some((n) => /out of range/.test(n)) && r.notes.some((n) => /no page/.test(n)) && r.notes.some((n) => /Unknown op/.test(n)));
  assert.equal(r.changed, 4);
});

test('removing a collection also removes the blocks that used it, and a public page that wrote into it', () => {
  const s = templateSpec('restaurant');
  const withPub = applyOps(s, [{ op: 'set_public', public: { kind: 'order', collection: 'orders', upi: 'shop@okhdfc', tables: 12 } }]).spec;
  assert.equal(withPub.public.tables, 12);
  const r = applyOps(withPub, [{ op: 'remove_collection', name: 'orders' }]);
  assert.equal(r.spec.public, undefined);
  for (const p of r.spec.pages) for (const b of p.blocks) assert.notEqual(b.collection, 'orders');
  assert.equal(applyOps(withPub, [{ op: 'set_public', public: { kind: 'order', collection: 'ghost' } }]).changed, 0);
  assert.equal(applyOps(withPub, [{ op: 'set_public', public: null }]).spec.public, undefined);
});

test('numbers, dates and phones are understood the way people write them', () => {
  assert.equal(parseNumber('₹1,200.50'), 1200.5);
  assert.equal(parseNumber('Rs. 90'), 90);
  assert.equal(parseNumber('abc'), null);
  assert.equal(parseNumber(''), null);
  assert.equal(parseDate('25/12/2026', NOW, 330), '2026-12-25');
  assert.equal(parseDate('2026-02-30', NOW, 330), '');
  assert.equal(parseDate('today', NOW, 330), '2026-12-01');
  assert.equal(parseDate('kal', NOW, 330), '2026-12-02');
  assert.equal(dayKey(Date.parse('2026-12-01T20:00:00Z'), 330), '2026-12-02', 'late evening UTC is already tomorrow in India');
  assert.equal(money(1234567.5), '₹12,34,567.5');
  assert.equal(safeKey('Order Total ₹'), 'order_total');
});

test('cleanRecord coerces by field type, checks required fields, and works out an order total', () => {
  const s = templateSpec('restaurant');
  const m = cleanRecord(s, 'menu', { name: ' Paneer  Tikka ', price: '₹ 240', available: 'yes', category: 'Starters', junk: 'x' }, { now: NOW });
  assert.deepEqual(m.d, { name: 'Paneer Tikka', category: 'Starters', price: 240, available: true });
  assert.throws(() => cleanRecord(s, 'menu', { category: 'x' }), /Missing: Item, Price/);
  const o = cleanRecord(s, 'orders', { table: '5', lines: [{ name: 'Naan', qty: 2, price: 40 }, { name: 'Dal', qty: 1, price: 180.5 }, { name: 'bad', qty: 0, price: 5 }], status: 'preparing' });
  assert.equal(o.d.total, 260.5);
  assert.equal(o.d.lines.length, 2);
  assert.equal(o.status, 'Preparing');
  assert.equal(cleanRecord(s, 'orders', { table: '1' }).status, 'New', 'default status is the first one');
  assert.equal(cleanRecord(s, 'orders', { table: '1', pay: 'weird' }).d.pay, undefined, 'a select only takes its own options');
  assert.deepEqual(cleanLines('[{"name":"A","qty":"2","price":"5"}]'), [{ name: 'A', qty: 2, price: 5 }]);
  assert.throws(() => cleanRecord(s, 'ghost', {}), /Unknown collection/);
});

test('an order is priced from the stored menu: the customer cannot change a price or order what is off the menu', () => {
  const menu = [rec('menu', { name: 'Dosa', price: 90 }), rec('menu', { name: 'Tea', price: 20 }), rec('menu', { name: 'Thali', price: 200, available: false })];
  const ok = buildOrderLines(menu, [{ id: menu[0].id, qty: 2, price: 1 }, { id: menu[1].id, qty: 3 }, { id: menu[0].id, qty: 1 }]);
  assert.equal(ok.total, 330);
  assert.deepEqual(ok.lines.map((l) => [l.name, l.qty, l.price]), [['Dosa', 3, 90], ['Tea', 3, 20]]);
  assert.match(buildOrderLines(menu, [{ id: menu[2].id, qty: 1 }]).error, /not available/);
  assert.match(buildOrderLines(menu, [{ id: 'ghost', qty: 1 }]).error, /no longer/);
  assert.match(buildOrderLines(menu, []).error, /empty/);
  assert.match(buildOrderLines(menu, 'x').error, /empty/);
  assert.equal(buildOrderLines(menu, [{ id: menu[1].id, qty: 5000 }]).lines[0].qty, 99);
});

test('UPI links are only built for a valid UPI id and are fully encoded', () => {
  assert.ok(validUpi('shop.name@okhdfcbank'));
  assert.ok(!validUpi('not an id'));
  assert.ok(!validUpi('a@b'));
  const l = upiLink('shop@upi', 'Sharma & Sons', 260.5, 'Order AB12');
  assert.equal(l, 'upi://pay?pa=shop%40upi&pn=Sharma%20%26%20Sons&am=260.50&cu=INR&tn=Order%20AB12');
});

test('stats, charts, boards and tables are computed from the records', () => {
  const s = templateSpec('restaurant');
  const day = 86400000;
  const recs = [
    rec('orders', { table: '1', total: 500 }, 'Paid', NOW),
    rec('orders', { table: '2', total: 300 }, 'New', NOW - 1000),
    rec('orders', { table: '2', total: 999 }, 'Cancelled', NOW),
    rec('orders', { table: '3', total: 200 }, 'Paid', NOW - 2 * day),
    rec('orders', { table: '3', total: 700 }, 'Paid', NOW - 40 * day),
  ];
  const stats = compute(s.pages[0].blocks[0], s, recs, NOW);
  assert.equal(stats.type, 'stats');
  const by = Object.fromEntries(stats.items.map((i) => [i.label, i.value]));
  assert.equal(by['Orders today'], 3);
  assert.equal(by['Sales today'], 800, 'cancelled orders are not sales');
  assert.equal(by['Waiting'], 1);
  const chart = compute(s.pages[0].blocks[1], s, recs, NOW);
  assert.equal(chart.labels.length, 7);
  assert.equal(chart.values.at(-1), 800);
  assert.equal(chart.values.at(-3), 200);
  assert.equal(chart.values.reduce((a, b) => a + b, 0), 1000, 'the 40-day-old order is outside the 7 day window');
  const board = compute(s.pages[1].blocks[0], s, recs, NOW);
  assert.deepEqual(board.columns.map((c) => c.count), [1, 0, 0, 0, 0, 3, 1]);
  assert.equal(board.columns[0].items[0].next, 'Accepted');
  assert.equal(nextStatus(s, 'orders', 'Served'), 'Paid');
  assert.equal(nextStatus(s, 'orders', 'Paid'), null, 'cancelled is never the "next" step');
  const table = compute(s.pages[1].blocks[1], s, recs, NOW);
  assert.equal(table.count, 5);
  assert.equal(table.rows[0].cells[0].length > 0, true);
  assert.equal(aggregate(recs, 'avg', 'total'), 539.8);
  assert.equal(pick(recs, 'orders', { where: [{ field: 'total', op: 'gte', value: 500 }] }, NOW, 330).length, 3);
  assert.equal(pick(recs, 'orders', { where: [{ field: 'status', op: 'in', value: ['paid', 'new'] }] }, NOW, 330).length, 4);
});

test('a date field decides which day a record belongs to', () => {
  const s = templateSpec('restaurant');
  const recs = [rec('expenses', { item: 'Gas', amount: 1000, date: '2026-12-01' }, '', NOW - 30 * 86400000), rec('expenses', { item: 'Veg', amount: 500, date: '2026-11-10' }, '', NOW)];
  const stat = compute({ type: 'stats', items: [{ label: 'Today', collection: 'expenses', agg: 'sum', field: 'amount', period: 'today', dateField: 'date', format: 'money' }] }, s, recs, NOW);
  assert.equal(stat.items[0].value, 1000);
  assert.equal(stat.items[0].text, '₹1,000');
});

test('CSV: quotes, commas inside quotes, tabs, and header matching by label', () => {
  assert.deepEqual(parseCsv('a,b\n"x, y",2\r\n"he said ""hi""",3\n'), [['a', 'b'], ['x, y', '2'], ['he said "hi"', '3']]);
  const s = templateSpec('restaurant');
  const r = csvToInputs(s, 'menu', 'Item,Category,Price,Calories\nDosa,Breakfast,₹90,300\nTea,Drinks,20,5\n,,,');
  assert.equal(r.inputs.length, 2);
  assert.deepEqual(r.unmatched, ['Calories']);
  assert.equal(r.inputs[0].name, 'Dosa');
  assert.equal(r.inputs[0].price, '₹90');
  assert.equal(csvToInputs(s, 'menu', 'only a header').inputs.length, 0);
});

test('the chat block carries only a safe app id and page', () => {
  assert.equal(fence('c_abc'), '```vapp\n{"app":"c_abc"}\n```');
  assert.deepEqual(parseFence('{"app":"c_abc","page":"Money Page"}'), { app: 'c_abc', page: 'money_page' });
  assert.equal(parseFence('{"app":"../etc"}'), null);
  assert.equal(parseFence('not json'), null);
  assert.equal(safeAppId('Chat 1/../x'), 'c_Chat1x');
});

test('the audit tells a restaurant what it is missing and ticks things off as they get done', () => {
  const s = templateSpec('restaurant');
  const empty = audit(s, []);
  assert.ok(empty.find((g) => g.id === 'qr_order' && !g.done));
  assert.ok(empty.find((g) => g.id === 'data' && !g.done));
  const pub = applyOps(s, [{ op: 'set_public', public: { kind: 'order', collection: 'orders', upi: 'shop@upi' } }]).spec;
  const menu = Array.from({ length: 8 }, (_, i) => rec('menu', { name: 'I' + i, price: 10 }));
  const after = audit(pub, [...menu, rec('expenses', { item: 'x', amount: 1 })]);
  for (const id of ['qr_order', 'menu_ready', 'upi', 'expenses', 'data']) assert.ok(after.find((g) => g.id === id).done, id);
  assert.ok(!after.find((g) => g.id === 'customers').done);
});

test('the Apps list gets a compact summary of each app: collections, pages and the public page', () => {
  const plain = summarizeSpec(templateSpec('restaurant', 'Dhaba'));
  assert.deepEqual(plain.collections.map((c) => c.label), ['Menu', 'Orders', 'Customers', 'Expenses']);
  assert.equal(plain.pages[0], 'Today');
  assert.equal(plain.publicKind, null);
  const live = applyOps(templateSpec('restaurant'), [{ op: 'set_public', public: { kind: 'order', collection: 'orders', upi: 'shop@upi', tables: 12 } }]).spec;
  const s = summarizeSpec(live);
  assert.equal(s.publicKind, 'order'); assert.equal(s.upi, true); assert.equal(s.tables, 12);
  assert.ok(s.collections.every((c) => c.fields > 0));
});
