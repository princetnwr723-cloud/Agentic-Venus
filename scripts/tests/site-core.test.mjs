import test from 'node:test';
import assert from 'node:assert/strict';
import {
  slugProblem, slugFromName, siteSlugFromHost, siteUrl, normalizePath, fileCandidates, contentType, publishable, findSecrets,
  injectIntoHtml, isBot, deviceOf, mapKey, unMapKey, refHost, summarize, statsText, cleanSubmission, safeCollection,
  supabaseKeyKind, supabaseOrigin, safeTable, dayKey,
} from '../../lib/site-core.ts';

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ role, iss: 'supabase' })}.${'x'.repeat(20)}`;

test('names: good ones pass, bad and reserved ones say why', () => {
  assert.equal(slugProblem('priya-cakes'), null);
  assert.equal(slugProblem('test'), null);
  assert.match(slugProblem('ab'), /3 to 40/);
  assert.match(slugProblem('Priya'), /small letters/);
  assert.match(slugProblem('-abc'), /hyphen/);
  assert.match(slugProblem('a--b'), /two hyphens/);
  assert.match(slugProblem('admin'), /reserved/);
  assert.match(slugProblem('agenticvenus'), /reserved/);
  assert.equal(slugFromName("Priya's Cake Shop!"), 'priyas-cake-shop');
  assert.equal(slugFromName('  Café  Ünïcode  '), 'cafe-unicode');
});

test('host -> site: only one label under the root, never the root, www or reserved names', () => {
  const R = 'agenticvnus.xyz';
  assert.equal(siteSlugFromHost('mystore.agenticvnus.xyz', R), 'mystore');
  assert.equal(siteSlugFromHost('MyStore.AgenticVnus.xyz:443', R), 'mystore');
  assert.equal(siteSlugFromHost('agenticvnus.xyz', R), null);
  assert.equal(siteSlugFromHost('www.agenticvnus.xyz', R), null);
  assert.equal(siteSlugFromHost('app.agenticvnus.xyz', R), null);
  assert.equal(siteSlugFromHost('a.b.agenticvnus.xyz', R), null);
  assert.equal(siteSlugFromHost('mystore.evil.com', R), null);
  assert.equal(siteSlugFromHost('mystoreagenticvnus.xyz', R), null);
  assert.equal(siteSlugFromHost('agenticvenus.vercel.app', R), null);
  assert.equal(siteSlugFromHost('mystore.agenticvnus.xyz', ''), null, 'no root configured = feature off');
  assert.equal(siteSlugFromHost('foo.localhost:3000', 'localhost'), 'foo');
  assert.equal(siteUrl('foo', 'agenticvnus.xyz'), 'https://foo.agenticvnus.xyz');
  assert.equal(siteUrl('foo', 'localhost'), 'http://foo.localhost');
});

test('paths: traversal, dotfiles and odd bytes are refused', () => {
  assert.equal(normalizePath('/'), '');
  assert.equal(normalizePath('/about'), 'about');
  assert.equal(normalizePath('/blog/'), 'blog/');
  assert.equal(normalizePath('/img/a%20b.png'), 'img/a b.png');
  assert.equal(normalizePath('/../etc/passwd'), null);
  assert.equal(normalizePath('/a/%2e%2e/b'), null);
  assert.equal(normalizePath('/.env'), null);
  assert.equal(normalizePath('/.git/config'), null);
  assert.equal(normalizePath('/a%00b'), null);
  assert.equal(normalizePath('/a\\b'), null);
  assert.equal(normalizePath('/%E0%A4%A'), null);
  assert.equal(normalizePath('/' + 'a'.repeat(400)), null);
});

test('files: which file answers a path', () => {
  assert.deepEqual(fileCandidates(''), ['index.html']);
  assert.deepEqual(fileCandidates('blog/'), ['blog/index.html']);
  assert.deepEqual(fileCandidates('style.css'), ['style.css']);
  assert.deepEqual(fileCandidates('about'), ['about', 'about.html', 'about/index.html']);
  assert.equal(contentType('a.html'), 'text/html; charset=utf-8');
  assert.equal(contentType('a.WEBP'), 'image/webp');
  assert.equal(contentType('a.unknown'), 'application/octet-stream');
});

test('what may be published', () => {
  assert.equal(publishable('index.html'), true);
  assert.equal(publishable('img/logo.png'), true);
  assert.equal(publishable('.env'), false);
  assert.equal(publishable('src/.secret/a.txt'), false);
  assert.equal(publishable('node_modules/x/index.js'), false);
  assert.equal(publishable('VENUS.md'), false);
  assert.equal(publishable('keys/server.pem'), false);
  assert.equal(publishable('../x'), false);
  assert.equal(publishable('/abs'), false);
});

test('a service key inside a page is caught; the anon key is fine', () => {
  assert.equal(findSecrets('app.js', `const k="${jwt('anon')}"`).length, 0);
  assert.equal(findSecrets('app.js', `const k="${jwt('service_role')}"`).length, 1);
  assert.equal(findSecrets('app.js', 'k="sb_secret_abcdefghijklmnop1234"').length, 1);
  assert.equal(findSecrets('app.js', 'k="sb_publishable_abcdefghijklmnop1234"').length, 0);
  assert.equal(findSecrets('a.js', 'sk_live_' + 'a'.repeat(24)).length, 1);
  assert.equal(findSecrets('a.txt', '-----BEGIN PRIVATE KEY-----\nabc').length, 1);
  assert.equal(findSecrets('a.txt', 'hello world').length, 0);
});

test('every page gets window.AV and the badge at the very end', () => {
  const page = '<!doctype html><html><head><title>Hi</title></head><body><header>x</header><p>a</p></body></html>';
  const out = injectIntoHtml(page, { badge: true, appUrl: 'https://agenticvnus.xyz/' });
  assert.ok(out.includes('window.AV={"submit":"/_av/submit/"}'));
  assert.ok(out.indexOf('window.AV') < out.indexOf('<title>'), 'script comes first in <head>');
  assert.ok(out.indexOf('<av-badge') > out.indexOf('<p>a</p>') && out.indexOf('<av-badge') < out.lastIndexOf('</body>'));
  assert.ok(out.includes('Made by <b>AgenticVenus</b>'));
  assert.ok(out.includes('href="https://agenticvnus.xyz/?ref=made-by"'));
  assert.ok(out.startsWith('<!doctype html>'), 'doctype stays first (no quirks mode)');
});

test('inject: header tags are not <head>; no head / no body still works; a doctype is never pushed down', () => {
  const a = injectIntoHtml('<html><body><header>h</header></body></html>', { badge: false, appUrl: '' });
  assert.ok(a.startsWith('<html><script>window.AV='), a);
  const b = injectIntoHtml('<p>just a fragment', { badge: true, appUrl: 'https://x.y' });
  assert.ok(b.startsWith('<script>window.AV=') && b.includes('<av-badge'));
  const c = injectIntoHtml('<!DOCTYPE html><p>hi', { badge: false, appUrl: '' });
  assert.ok(c.startsWith('<!DOCTYPE html><script>'));
  const upper = injectIntoHtml('<BODY>x</BODY>', { badge: true, appUrl: 'https://x.y' });
  assert.ok(upper.indexOf('<av-badge') < upper.indexOf('</BODY>'));
});

test('inject: the Supabase anon key goes in, and nothing can break out of the script tag', () => {
  const out = injectIntoHtml('<head></head><body></body>', { badge: false, appUrl: '', supabase: { url: 'https://p.supabase.co', anonKey: 'a</script><script>alert(1)' } });
  assert.ok(out.includes('"supabase":{"url":"https://p.supabase.co"'));
  assert.ok(!out.includes('</script><script>alert(1)'), 'closing tag escaped');
  assert.ok(out.includes('\\u003c/script\\u003e'));
});

test('the badge can not be hidden by the page CSS (inline !important + shadow DOM)', () => {
  const out = injectIntoHtml('<body></body>', { badge: true, appUrl: 'https://x.y' });
  assert.ok(out.includes('shadowrootmode="open"'));
  assert.ok(/<av-badge style="display:block!important/.test(out));
});

test('bots and devices', () => {
  assert.equal(isBot('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36'), false);
  assert.equal(isBot('Googlebot/2.1 (+http://www.google.com/bot.html)'), true);
  assert.equal(isBot('curl/8.4.0'), true);
  assert.equal(isBot('python-requests/2.31'), true);
  assert.equal(isBot(''), true);
  assert.equal(isBot(undefined), true);
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148'), 'mobile');
  assert.equal(deviceOf('Mozilla/5.0 (X11; Linux x86_64) Firefox/120'), 'desktop');
});

test('stats keys survive Firestore field rules and come back readable', () => {
  for (const p of ['/', '/about.html', '/a/b/c', '/x*y', '/[a]', '/100%']) {
    const k = mapKey(p);
    assert.ok(!/[.\/*~\[\]`]/.test(k), k);
    assert.equal(unMapKey(k), p);
  }
  assert.equal(mapKey(''), '%2f');
});

test('referrer: host only, self and empty handled', () => {
  assert.equal(refHost('https://www.google.com/search?q=x', 'shop.agenticvnus.xyz'), 'google.com');
  assert.equal(refHost('', 'shop.agenticvnus.xyz'), '(direct)');
  assert.equal(refHost('https://shop.agenticvnus.xyz/page', 'shop.agenticvnus.xyz'), '');
  assert.equal(refHost('not a url', 'x'), '(direct)');
  assert.equal(refHost('https://l.instagram.com/?u=1', 'x'), 'l.instagram.com');
});

test('stats: shards are added up, the chart is zero-filled, windows are right', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  const D = (n) => dayKey(now - n * 86_400_000);
  const docs = [
    { day: D(0), views: 3, uniques: 2, p: { '%2f': 3 }, r: { 'google.com': 2, '(direct)': 1 }, g: { IN: 3 }, d: { mobile: 2, desktop: 1 } },
    { day: D(0), views: 4, uniques: 3, p: { '%2f': 2, about: 2 }, r: { 'google.com': 4 }, g: { IN: 2, US: 2 }, d: { mobile: 1, desktop: 3 } },
    { day: D(3), views: 10, uniques: 6 },
    { day: D(20), views: 5, uniques: 5 },
    { day: D(45), views: 99, uniques: 99 },
    { views: 50 },
  ];
  const s = summarize(docs, now);
  assert.deepEqual(s.today, { views: 7, uniques: 5 });
  assert.deepEqual(s.last7, { views: 17, uniques: 11 });
  assert.deepEqual(s.last30, { views: 22, uniques: 16 });
  assert.equal(s.series.length, 30);
  assert.equal(s.series[29].day, D(0));
  assert.equal(s.series[0].day, D(29));
  assert.equal(s.pages[0].name, '/');
  assert.equal(s.pages[0].n, 5);
  assert.deepEqual(s.referrers[0], { name: 'google.com', n: 6 });
  assert.deepEqual(s.devices, { mobile: 3, desktop: 4 });
  assert.match(statsText('Shop', 'https://shop.x', s), /Today: 7 page views, 5 visitors/);
  assert.equal(summarize([], now).last30.views, 0);
});

test('stats respect the timezone of the day boundary', () => {
  const t = Date.parse('2026-12-02T20:00:00Z');
  assert.equal(dayKey(t, 0), '2026-12-02');
  assert.equal(dayKey(t, 330), '2026-12-03');
});

test('form submissions: short text only, spam trap, limits', () => {
  assert.deepEqual(cleanSubmission({ Name: ' Priya ', 'E-mail': 'p@x.com', msg: 'hi', _next: '/thanks' }), { ok: true, d: { name: 'Priya', e_mail: 'p@x.com', msg: 'hi' } });
  assert.equal(cleanSubmission({ name: 'x', _hp: 'bot' }).spam, true);
  assert.equal(cleanSubmission({}).ok, false);
  assert.equal(cleanSubmission(null).ok, false);
  assert.equal(cleanSubmission([1]).ok, false);
  assert.equal(cleanSubmission({ a: { nested: 1 }, b: '   ' }).ok, false);
  const long = cleanSubmission({ note: 'x'.repeat(5000) });
  assert.equal(long.ok && long.d.note.length, 2000);
  const many = cleanSubmission(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, 'v'])));
  assert.equal(many.ok && Object.keys(many.d).length, 20);
  assert.deepEqual(cleanSubmission({ tags: ['a', 'b', { x: 1 }], n: 5, ok: true }), { ok: true, d: { tags: 'a, b', n: '5', ok: 'true' } });
  assert.equal(safeCollection('Contact'), 'contact');
  assert.equal(safeCollection('a b'), '');
  assert.equal(safeCollection('../x'), '');
});

test('Supabase: key kinds, project address, table names', () => {
  assert.equal(supabaseKeyKind(jwt('anon')), 'anon');
  assert.equal(supabaseKeyKind(jwt('service_role')), 'service');
  assert.equal(supabaseKeyKind(jwt('authenticated')), 'unknown');
  assert.equal(supabaseKeyKind('sb_publishable_abcdefgh1234'), 'anon');
  assert.equal(supabaseKeyKind('sb_secret_abcdefgh1234'), 'service');
  assert.equal(supabaseKeyKind('hello'), 'unknown');
  assert.equal(supabaseOrigin('https://abc.supabase.co/rest/v1/'), 'https://abc.supabase.co');
  assert.equal(supabaseOrigin('http://abc.supabase.co'), null);
  assert.equal(supabaseOrigin('https://user:pw@abc.supabase.co'), null);
  assert.equal(supabaseOrigin('https://localhost'), null);
  assert.equal(supabaseOrigin('nonsense'), null);
  assert.equal(safeTable('orders'), 'orders');
  assert.equal(safeTable('orders; drop table x'), '');
  assert.equal(safeTable('1abc'), '');
  assert.equal(safeTable('a/b'), '');
});
