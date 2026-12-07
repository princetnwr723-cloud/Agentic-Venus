import test from 'node:test';
import assert from 'node:assert/strict';
import { PC_RUNNER_SOURCE, PC_RUNNER_VERSION } from '../../lib/pc-runner-script.ts';

// pull one top-level function out of the runner source and run it on its own
const fn = (name) => {
  const m = new RegExp('^function ' + name + '\\(', 'm').exec(PC_RUNNER_SOURCE);
  assert.ok(m, name + ' exists');
  const end = PC_RUNNER_SOURCE.indexOf('\n}\n', m.index);
  return new Function(PC_RUNNER_SOURCE.slice(m.index, end + 2) + '\nreturn ' + name + ';')();
};

test('the runner was bumped so computers pick up the Link flow', () => {
  assert.ok(Number(PC_RUNNER_VERSION) >= 17);
});

test('Link card file -> the same fields fill_card already uses', () => {
  const f = fn('linkCardFields');
  const card = { id: 'lsrq_1', status: 'approved', card: { brand: 'visa', number: '4242 4242 4242 4242', cvc: '100', exp_month: 6, exp_year: 2029, billing_address: { name: 'Jenny Rosen', postal_code: '94015' } } };
  assert.deepEqual(f(card), { number: '4242424242424242', exp: '06/29', cvc: '100', name: 'Jenny Rosen', zip: '94015' });
  assert.deepEqual(f(card.card), f(card), 'works with or without the wrapper');
  assert.equal(f({ card: { number: '1', cvc: '1', exp_month: 1, exp_year: 2030 } }), null);
  assert.equal(f({ card: { number: '4242424242424242', exp_month: 6, exp_year: 2029 } }), null, 'no cvc');
  assert.equal(f(null), null);
});

test('Link CLI output with notices around the JSON still parses', () => {
  const j = fn('linkJson');
  assert.deepEqual(j('npm notice x\n{"id":"lsrq_1","status":"pending_approval"}\n'), { id: 'lsrq_1', status: 'pending_approval' });
  assert.equal(j('no json here'), null);
  assert.equal(j('{broken'), null);
});

test('only fill_card with a Link entry takes the Link road, and the card never reaches the model', () => {
  assert.match(PC_RUNNER_SOURCE, /if \(e\.provider === "link"\) return await linkPay\(/);
  assert.match(PC_RUNNER_SOURCE, /--output-file/);
  assert.match(PC_RUNNER_SOURCE, /fs\.unlinkSync\(file\)/);
  assert.match(PC_RUNNER_SOURCE, /LINK_NO_REFRESH/);
  assert.match(PC_RUNNER_SOURCE, /9\. SHOPPING/);
  const pay = PC_RUNNER_SOURCE.slice(PC_RUNNER_SOURCE.indexOf('async function linkPay'), PC_RUNNER_SOURCE.indexOf('// v9 payment flow'));
  assert.ok(!/emit\([^)]*card\./.test(pay), 'no card value is ever logged');
  assert.ok(!/out: [^;]*card\.number/.test(pay), 'no card value is ever returned to the model');
});
