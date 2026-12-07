import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COUNTRY_CODES, normCountry, linkCountries, providersFor, linkAvailableIn, currencyCode, currencyDigits, minorUnits,
  buildLinkContext, linkCreateArgs, mapLinkStatus, isLinkUrl, cleanMerchantUrl,
} from '../../lib/pay-providers.ts';

const ids = (c, env = {}) => providersFor(c, env).map((p) => p.id);

test('the country list is complete and clean', () => {
  assert.equal(COUNTRY_CODES.length, 249);
  assert.equal(new Set(COUNTRY_CODES).size, COUNTRY_CODES.length, 'no duplicates');
  for (const c of ['IN', 'US', 'CA', 'AE', 'GB', 'DE', 'JP', 'BR', 'NG', 'ZA', 'AU']) assert.ok(COUNTRY_CODES.includes(c), c);
});

test('country codes are normalised, nonsense is refused', () => {
  assert.equal(normCountry(' in '), 'IN');
  assert.equal(normCountry('India'), '');
  assert.equal(normCountry('ZZ'), '');
  assert.equal(normCountry(undefined), '');
});

test('Link is offered in the US and Canada, every other country gets saved cards', () => {
  assert.deepEqual(ids('US'), ['link', 'saved']);
  assert.deepEqual(ids('ca'), ['link', 'saved']);
  assert.deepEqual(ids('IN'), ['saved']);
  assert.deepEqual(ids('AE'), ['saved']);
  assert.deepEqual(ids(''), ['saved'], 'unknown country still has a way to pay');
  assert.equal(linkAvailableIn('IN'), false);
});

test('a new country is a setting, not a code change', () => {
  assert.deepEqual(ids('IN', { LINK_COUNTRIES: 'US, ca, in' }), ['link', 'saved']);
  assert.deepEqual(ids('FR', { LINK_COUNTRIES: '*' }), ['link', 'saved']);
  assert.deepEqual(ids('', { LINK_COUNTRIES: '*' }), ['saved'], 'still needs a country');
  assert.deepEqual(linkCountries({ LINK_COUNTRIES: 'nonsense' }), ['US', 'CA'], 'bad setting falls back to the default');
});

test('currency codes and minor units for every kind of currency', () => {
  assert.equal(currencyCode('USD'), 'usd');
  assert.equal(currencyCode('€'), 'eur');
  assert.equal(currencyCode('$', 'cad'), 'cad');
  assert.equal(currencyCode('', 'usd'), 'usd');
  assert.equal(currencyDigits('usd'), 2);
  assert.equal(currencyDigits('jpy'), 0);
  assert.equal(currencyDigits('kwd'), 3);
  assert.equal(currencyDigits('???'), 2);
  assert.equal(minorUnits(35, 'usd'), 3500);
  assert.equal(minorUnits(35.1, 'usd'), 3510);
  assert.equal(minorUnits(1299.5, 'inr'), 129950);
  assert.equal(minorUnits(500, 'jpy'), 500);
  assert.equal(minorUnits(1.5, 'kwd'), 1500);
  assert.equal(minorUnits(0, 'usd'), 0);
  assert.equal(minorUnits(NaN, 'usd'), 0);
});

test('the context Link shows is always long enough and says what and where', () => {
  const c = buildLinkContext({ item: 'Trail shoes', host: 'example.com', amountText: '131 USD' });
  assert.ok(c.length >= 100);
  assert.match(c, /Trail shoes/);
  assert.match(c, /example\.com/);
  assert.ok(buildLinkContext({ host: 'a.io', amountText: '1' }).length >= 100);
});

test('the Link CLI arguments are an array and follow the documented flags', () => {
  const a = linkCreateArgs({
    amountMinor: 13100, currency: 'usd', context: buildLinkContext({ item: 'Shoes', host: 'example.com', amountText: '131 USD' }),
    merchantName: 'example.com', merchantUrl: 'https://example.com/shoes', itemName: 'Running Shoes, size: 42', qty: 2, idempotencyKey: 'pay1abc', test: true,
  });
  assert.equal(a[0], 'spend-request'); assert.equal(a[1], 'create');
  const get = (f) => a[a.indexOf(f) + 1];
  assert.equal(get('--amount'), '13100');
  assert.equal(get('--currency'), 'usd');
  assert.equal(get('--merchant-url'), 'https://example.com/shoes');
  assert.equal(get('--total'), 'type:total,display_text:Total,amount:13100');
  assert.equal(get('--idempotency-key'), 'pay1abc');
  assert.equal(get('--format'), 'json');
  assert.equal(get('--line-item'), 'name:Running Shoes size 42,quantity:2', 'commas and colons cannot break the pairs');
  assert.ok(a.includes('--test'));
  assert.ok(!linkCreateArgs({ amountMinor: 100, currency: 'usd', context: 'x'.repeat(100), merchantName: 'm', merchantUrl: 'https://m.io', idempotencyKey: 'k' }).includes('--test'));
});

test('Link statuses map to what the chat shows', () => {
  assert.equal(mapLinkStatus('pending_approval'), 'pending');
  assert.equal(mapLinkStatus('created'), 'pending');
  for (const s of ['approved', 'submitted', 'succeeded']) assert.equal(mapLinkStatus(s), 'approved');
  assert.equal(mapLinkStatus('denied'), 'denied');
  for (const s of ['expired', 'canceled', 'failed']) assert.equal(mapLinkStatus(s), 'expired');
  assert.equal(mapLinkStatus('requires_action'), 'action');
  assert.equal(mapLinkStatus('something_new'), 'pending');
});

test('only Link own https pages can be offered as the approval button', () => {
  assert.equal(isLinkUrl('https://app.link.com/activity/approve/lsrq_abc123'), true);
  assert.equal(isLinkUrl('https://link.com/x'), true);
  assert.equal(isLinkUrl('http://app.link.com/x'), false);
  assert.equal(isLinkUrl('https://link.com.evil.io/x'), false);
  assert.equal(isLinkUrl('https://evil-link.com/x'), false);
  assert.equal(isLinkUrl('javascript:alert(1)'), false);
});

test('the merchant address loses its query string and must be the page host', () => {
  assert.equal(cleanMerchantUrl('https://www.shop.com/p/1?token=SECRET#x', 'shop.com'), 'https://www.shop.com/p/1');
  assert.equal(cleanMerchantUrl('https://other.com/p', 'shop.com'), 'https://shop.com');
  assert.equal(cleanMerchantUrl('http://shop.com/p', 'shop.com'), 'https://shop.com');
  assert.equal(cleanMerchantUrl('not a url', 'shop.com'), 'https://shop.com');
});
