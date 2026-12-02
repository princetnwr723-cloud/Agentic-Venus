import test from 'node:test';
import assert from 'node:assert/strict';
import { strategize, preferLighter, strategyPrompt, gradeResult, analyze } from '../../lib/strategy/index.ts';

const T = (name, description = '', source = 'free') => ({ name, description, source });
const tools = [T('math.calc', 'calculate math expression'), T('convert.units', 'convert km to miles units'), T('validate.email', 'validate email address'),
  T('mail.send', 'send email'), T('social.post', 'post to social media'), T('vmaps.find', 'local places leads route'), T('deck.create', 'make presentation slides'),
  T('web.search', 'search the web latest news'), T('web.read', 'read a web page'), T('verify.facts', 'verify claims on source page'), T('verify.leads', 'verify leads')];

test('calculation goes to deterministic tools, never the computer', () => {
  const p = strategize('calculate GST on 12500 at 18% and convert 40 km to miles', tools, { hasComputer: true });
  assert.equal(p.primary.id, 'pack');
  assert.ok(preferLighter(p, 'pc'));
});
test('login / form / download really needs the computer', () => {
  const p = strategize('login to the portal, fill the form and download the invoice', tools, { hasComputer: true });
  assert.equal(p.primary.id, 'pc');
  assert.equal(preferLighter(p, 'pc'), false);
});
test('no computer available: pc route is never offered', () => {
  const p = strategize('scrape 50 leads from linkedin', tools, { hasComputer: false });
  assert.ok(!p.ranked.some((r) => r.id === 'pc'));
});
test('presentation, local leads, mail and social use their own tools', () => {
  assert.equal(strategize('make a pitch deck for my startup', tools, { hasComputer: true }).primary.id, 'deck');
  assert.equal(strategize('dentists in Hisar near me', tools, { hasComputer: true }).primary.id, 'vmaps');
  assert.equal(strategize('send email to ravi about the invoice', tools, { hasComputer: true }).primary.id, 'mail');
  assert.equal(strategize('post this on linkedin', tools, { hasComputer: true }).primary.id, 'social');
});
test('building software stays in Venus Code', () => {
  assert.equal(strategize('build a landing page website', tools, { hasComputer: true }).primary.id, 'code');
});
test('accuracy level rises with the stakes and adds verifiers', () => {
  const p = strategize('collect 30 verified leads of SaaS founders', tools, { hasComputer: true });
  assert.notEqual(p.profile.accuracy, 'standard');
  assert.ok(p.acceptance.verifiers.includes('verify.leads'));
  assert.match(strategyPrompt(p), /DONE means/);
  assert.equal(analyze('invoice total payment tax calculate 1200').accuracy, 'critical');
});
test('learned failures push a route down', () => {
  const base = strategize('latest iphone price today', tools, { hasComputer: true });
  const bad = strategize('latest iphone price today', tools, { hasComputer: true, stats: { web: { ok: 0, fail: 30 } } });
  const s = (pl) => pl.ranked.find((r) => r.id === 'web').score;
  assert.ok(s(bad) < s(base));
});
test('grounding: claims must be in tool evidence', () => {
  const ev = ['{"price":"₹79,900","url":"https://shop.example.com/p1"}'];
  assert.equal(gradeResult({ summary: 'Price is ₹79,900 (https://shop.example.com/p1)', evidence: ev }).verdict, 'pass');
  const bad = gradeResult({ summary: 'Price is ₹64,999 (https://other.com/x)', evidence: ev, accuracy: 'high' });
  assert.notEqual(bad.verdict, 'pass');
  assert.ok(bad.unsupported.length >= 1);
});
test('grounding: no checkable claims is neutral; claims without evidence are not a pass', () => {
  assert.equal(gradeResult({ summary: 'Here are three tips.', evidence: [] }).verdict, 'pass');
  assert.equal(gradeResult({ summary: 'Sent to a@b.com', evidence: [] }).verdict, 'partial');
});
