import test from 'node:test';
import assert from 'node:assert/strict';
import { boundEvidence, userNoteFor, verifyResult } from '../../lib/critic.ts';
import { gradeResult } from '../../lib/strategy/accuracy.ts';

const never = async () => { throw new Error('the model must not be called'); };
const base = { task: 'Find 10 leads', evidence: [] };

test('short verified list is partial, decided by code without calling the model', async () => {
  const v = await verifyResult(never, { ...base, summary: 'VERIFIED: 7 of 10 requested' });
  assert.equal(v.verdict, 'partial');
});

test('full verified list passes without calling the model', async () => {
  const v = await verifyResult(never, { ...base, summary: 'VERIFIED: 10 of 10 requested' });
  assert.equal(v.verdict, 'pass');
});

test('reviewer verdicts pass, partial and fail are respected', async () => {
  for (const verdict of ['pass', 'partial', 'fail']) {
    const v = await verifyResult(async () => JSON.stringify({ verdict, reason: 'r' }), { ...base, summary: 'done' });
    assert.equal(v.verdict, verdict);
  }
});

test('fail-closed: an unknown verdict value is never a pass', async () => {
  const v = await verifyResult(async () => '{"verdict":"maybe","reason":"x"}', { ...base, summary: 'done' });
  assert.equal(v.verdict, 'partial');
});

test('fail-closed: unusable, malformed or failing reviewer is partial', async () => {
  assert.equal((await verifyResult(async () => 'no json here', { ...base, summary: 'done' })).verdict, 'partial');
  assert.equal((await verifyResult(async () => '{bad json}', { ...base, summary: 'done' })).verdict, 'partial');
  assert.equal((await verifyResult(never, { ...base, summary: 'done' })).verdict, 'partial');
});

// --- Regression: correct browser work was failed because the verifier never saw the page ---

const mrBeast = {
  task: 'How many subscribers does MrBeast have on YouTube?',
  summary: 'MrBeast has 531M subscribers on YouTube (https://www.youtube.com/@MrBeast).',
  evidence: [
    '3. open https://www.youtube.com/@MrBeast',
    'Page text: MrBeast @MrBeast 531M subscribers 1.2K videos',
  ],
};

test('MrBeast: grounded figure passes even if the reviewer model says fail', async () => {
  const fail = async () => JSON.stringify({ verdict: 'fail', reason: 'no supporting evidence or tool output' });
  const v = await verifyResult(fail, mrBeast);
  assert.equal(v.verdict, 'pass');
  assert.deepEqual(v.unsupported, []);
  assert.equal(userNoteFor(v), '');
});

test('MrBeast: grounded figure passes without calling the reviewer at all', async () => {
  assert.equal((await verifyResult(never, mrBeast)).verdict, 'pass');
});

test('scaled numbers ground each other in any format', () => {
  for (const [summary, evidence] of [
    ['531M subscribers', 'page text: 531M subscribers'],
    ['531 million subscribers', 'page text: 531M subscribers'],
    ['531,000,000 subscribers', 'page text: 531M subscribers'],
    ['531M subscribers', 'page text: 531,000,000 subscribers'],
    ['531M subscribers', 'page text: 531 million subscribers'],
    ['1.2B views', 'page text: 1,200,000,000 views'],
  ]) {
    assert.equal(gradeResult({ summary, evidence: [evidence] }).verdict, 'pass', `${summary} vs ${evidence}`);
  }
  // a different figure is not grounded by a nearby one
  assert.notEqual(gradeResult({ summary: '999M subscribers', evidence: ['page text: 531M subscribers'] }).verdict, 'pass');
});

test('URL claim is grounded by the same host in evidence', () => {
  const g = gradeResult({ summary: 'See https://www.youtube.com/@MrBeast', evidence: ['opened https://youtube.com/watch?v=abc'] });
  assert.equal(g.verdict, 'pass');
  const bad = gradeResult({ summary: 'See https://example.com/@MrBeast', evidence: ['opened https://youtube.com/watch?v=abc'] });
  assert.notEqual(bad.verdict, 'pass');
});

test('claim with no evidence at all does not pass', async () => {
  const g = gradeResult({ summary: 'MrBeast has 531M subscribers', evidence: [] });
  assert.ok(g.verdict === 'partial' || g.verdict === 'fail');
  assert.ok(g.unsupported.length >= 1);
  const v = await verifyResult(async () => JSON.stringify({ verdict: 'fail', reason: 'no evidence' }),
    { task: mrBeast.task, summary: mrBeast.summary, evidence: [] });
  assert.equal(v.verdict, 'fail');
  assert.ok(v.unsupported.length >= 1);
});

test('userNoteFor: only a genuine fail warns, and calmly', () => {
  assert.equal(userNoteFor({ verdict: 'pass', reason: 'ok' }), '');
  assert.equal(userNoteFor({ verdict: 'partial', reason: 'Verifier unavailable' }), '');
  assert.equal(userNoteFor({ verdict: 'fail', reason: 'x', unsupported: [] }), '');
  const note = userNoteFor({ verdict: 'fail', reason: 'x', unsupported: ['531M'] });
  assert.match(note, /could not fully verify/);
  assert.doesNotMatch(note, /⚠️|Verifier \(fail\)/);
  assert.match(userNoteFor({ verdict: 'fail', reason: 'x' }), /could not fully verify/);
});

test('verifier unavailable is partial internally and silent for the user', async () => {
  const v = await verifyResult(never, { task: 'check a price', summary: 'The price is ₹79,900', evidence: ['opened the shop page'] });
  assert.equal(v.verdict, 'partial');
  assert.equal(userNoteFor(v), '');
});

test('boundEvidence keeps figures/URLs, drops duplicates, respects the cap', () => {
  const lines = ['clicked a button', 'Page text: MrBeast 531M subscribers', 'clicked a button',
    'open https://www.youtube.com/@MrBeast', ...Array.from({ length: 200 }, (_, i) => `filler step ${i} with no facts`)];
  const out = boundEvidence(lines, 6000);
  assert.ok(out.some((l) => l.includes('531M subscribers')));
  assert.ok(out.some((l) => l.includes('youtube.com/@MrBeast')));
  assert.equal(out.filter((l) => l === 'clicked a button').length, 1);
  assert.ok(out.join('\n').length <= 6100);
  // a figure buried in one huge page-text line survives
  const big = boundEvidence(['x'.repeat(4000) + ' 531M subscribers ' + 'y'.repeat(4000)]);
  assert.ok(big.join(' ').includes('531M subscribers'));
});
