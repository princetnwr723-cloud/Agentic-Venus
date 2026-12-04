import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCommand, looksLikeFollowUp } from '../../lib/strategy/brief.ts';
import { strategize, preferLighter, strategyPrompt, planLadders, kindsOf, analyze, lighterThanPc, rungOfTool, bump } from '../../lib/strategy/index.ts';

const T = (name, description = '', source = 'free') => ({ name, description, source });
const base = [T('math.calc'), T('web.search'), T('web.read'), T('verify.leads'), T('verify.facts'), T('scout.read'), T('scout.browse'), T('vmaps.find'), T('vmaps.leads'),
  T('gmail.send'), T('gmail.search'), T('mail.send'), T('whatsapp.send'), T('routine.create'), T('routine.list'), T('calendar.create'), T('calendar.free'),
  T('deck.create'), T('file.pdf'), T('file.xlsx'), T('files.read'), T('weather.now'), T('currency.convert'), T('meeting.notes'), T('voice.call'), T('social.post')];
const withApify = [...base, T('mcp_apify.search-actors', 'find actors', 'mcp:apify'), T('mcp_apify.call-actor', 'run actor', 'mcp:apify')];
const ids = (pl, i = 0) => pl.ladders[i].rungs.map((r) => r.id);

// ---------- step 1: the command is read together with the chat ----------
test('a short follow-up is merged with the request it continues', () => {
  const recent = [{ role: 'user', content: 'Hisar me 20 dentist leads nikalo with phone and email' }, { role: 'assistant', content: 'Here are 18 leads…' }];
  const b = readCommand('50 aur chahiye', recent);
  assert.equal(b.followUp, true);
  assert.match(b.resolved, /Hisar/);
  assert.match(b.resolved, /50 more leads/);
  const c = readCommand('haan kar do', [{ role: 'user', content: 'competitors ka research karo for my SaaS' }, { role: 'assistant', content: 'Should I start?' }]);
  assert.match(c.resolved, /competitors/);
});
test('a fresh complete order is never glued to an old one', () => {
  const recent = [{ role: 'user', content: 'Hisar me dentist leads nikalo' }, { role: 'assistant', content: 'done' }];
  const b = readCommand('make a pitch deck for my startup about AI', recent);
  assert.equal(b.followUp, false);
  assert.equal(b.resolved, 'make a pitch deck for my startup about AI');
  assert.equal(looksLikeFollowUp('/code build a todo app'), false);
});
test('the answer to the agent\'s own question continues the earlier job', () => {
  const recent = [{ role: 'user', content: 'send the invoice reminder email to my clients' }, { role: 'assistant', content: 'Which month should the reminder mention?' }];
  const b = readCommand('November', recent);
  assert.equal(b.answer, true);
  assert.match(b.resolved, /invoice reminder/);
});
test('no earlier request: the short message stays as it is', () => {
  assert.equal(readCommand('haan kar do', []).resolved, 'haan kar do');
});

// ---------- step 2+3: every kind of task gets its own ordered routes ----------
test('leads with Apify connected: Apify first, the computer last', () => {
  const pl = strategize('find 100 SaaS founders on linkedin with email', withApify, { hasComputer: true });
  assert.equal(pl.ladders[0].kind, 'collect');
  assert.equal(ids(pl)[0], 'apify');
  assert.equal(ids(pl).at(-1), 'pc');
  assert.ok(preferLighter(pl, 'pc'));
});
test('local leads without Apify: vmaps / scout before the computer', () => {
  const pl = strategize('dentists in Hisar ke 30 leads nikalo', base, { hasComputer: true });
  const order = ids(pl);
  assert.ok(order.indexOf('vmaps') < order.indexOf('pc') && order.indexOf('scout') < order.indexOf('pc'));
  assert.equal(lighterThanPc(pl.ladders), true);
});
test('a job that needs a sign-in keeps the computer first', () => {
  const pl = strategize('login to my account and download the invoice pdf', withApify, { hasComputer: true });
  assert.ok(pl.ladders.every((l) => l.loginJob));
  assert.equal(pl.ladders[0].primary.id, 'pc');
  assert.equal(preferLighter(pl, 'pc'), false);
});
test('research uses fast page reading before the computer', () => {
  const pl = strategize('research my top competitors and compare their pricing today', base, { hasComputer: true });
  assert.equal(pl.ladders[0].kind, 'research');
  assert.notEqual(pl.ladders[0].primary.id, 'pc');
  assert.match(strategyPrompt(pl), /START HERE/);
});
test('mail / WhatsApp / reminders / documents / quick facts each use their own tool', () => {
  assert.equal(strategize('send an email to ravi about the invoice', base, { hasComputer: true }).ladders.find((l) => l.kind === 'message').primary.id, 'gmail');
  assert.equal(strategize('whatsapp pe rahul ko message bhej do ki kal milte hain', base, { hasComputer: true }).ladders.find((l) => l.kind === 'message').primary.id, 'whatsapp');
  assert.equal(strategize('remind me every monday to pay rent', base, { hasComputer: true }).ladders.find((l) => l.kind === 'schedule').primary.id, 'routine');
  assert.equal(strategize('schedule a meeting with Anil tomorrow, find a free slot', base, { hasComputer: true }).ladders.find((l) => l.kind === 'schedule').primary.id, 'calendar');
  assert.equal(strategize('make me a pitch deck presentation', base, { hasComputer: true }).ladders.find((l) => l.kind === 'document').primary.id, 'deck');
  assert.equal(strategize('create an excel sheet of my expenses', base, { hasComputer: true }).ladders.find((l) => l.kind === 'document').primary.id, 'file');
  assert.equal(strategize('weather in Pune today', base, { hasComputer: true }).ladders.find((l) => l.kind === 'lookup').primary.id, 'weather');
});
test('a connected service named in the command goes first', () => {
  const tools = [...base, T('mcp_notion.search', 'search notion', 'mcp:notion'), T('mcp_stripe.list_invoices', 'invoices', 'mcp:stripe')];
  const pl = strategize('list my stripe invoices for november', tools, { hasComputer: true });
  assert.ok(pl.ladders.some((l) => l.primary.id === 'connected'));
});
test('no computer: it is never in a ladder', () => {
  const pl = strategize('find 50 leads of restaurants in Delhi', base, { hasComputer: false });
  assert.ok(!ids(pl).includes('pc'));
});
test('chat, questions and plain code are not forced into tool ladders', () => {
  assert.equal(kindsOf(analyze('what is the difference between let and const')).length, 0);
  assert.equal(strategize('build a landing page website', base, { hasComputer: true }).ladders.length, 0);
});
test('a follow-up gets the same ladder as the request it continues', () => {
  const recent = [{ role: 'user', content: 'Hisar me dentist leads nikalo' }, { role: 'assistant', content: 'Here are 20 leads.' }];
  const pl = strategize('50 aur chahiye', withApify, { hasComputer: true, recent });
  assert.equal(pl.brief.followUp, true);
  assert.equal(pl.ladders[0].kind, 'collect');
  assert.equal(pl.profile.quota >= 3, true);
});

// ---------- learning: fast and accurate wins over what only sounds good ----------
test('a route that is slow and keeps failing moves down', () => {
  const p = analyze('find 40 SaaS founder leads on linkedin');
  const a = { tools: withApify.map((t) => t.name), hasComputer: true };
  const before = planLadders(p, a)[0].rungs.findIndex((r) => r.id === 'apify');
  let st = {};
  for (let i = 0; i < 12; i++) st = bump(st, 'apify', false, 0);
  const after = planLadders(p, a, st)[0].rungs.findIndex((r) => r.id === 'apify');
  assert.ok(after > before);
});
test('tool names map to routes for learning', () => {
  assert.equal(rungOfTool('mcp_apify.call-actor'), 'apify');
  assert.equal(rungOfTool('scout.read'), 'scout');
  assert.equal(rungOfTool('vmaps.leads'), 'vmaps');
  assert.equal(rungOfTool('plan.done'), null);
});

// ---------- intent.ts judges a short follow-up with the full request ----------
const src = fs.readFileSync(new URL('../../lib/intent.ts', import.meta.url), 'utf8')
  .replace(/^import \{ repoFileIntent \}.*$/m, 'const repoFileIntent = () => false;')
  .replace(/^import \{ socialToolIntent \}.*$/m, 'const socialToolIntent = () => false;')
  .replace(/^import \{ REA_REFUSAL, reaBlocked \}.*$/m, 'const REA_REFUSAL = "no"; const reaBlocked = () => false;')
  .replace(/^import \{ localSearchIntent \}.*$/m, `import { localSearchIntent } from "${new URL('../../lib/vmaps/leads.ts', import.meta.url).href}";`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-intent-'));
fs.writeFileSync(path.join(dir, 'intent.ts'), src);
const I = await import(path.join(dir, 'intent.ts'));
test('"50 aur chahiye" is understood as a work order because of the request it continues', async () => {
  const u = await I.understand(async () => '', { text: '50 aur chahiye', resolved: 'Hisar me 20 dentist leads nikalo with phone\n— the owner now says: 50 more leads (same job as before)', recent: [], role: '', tools: [], hasComputer: true });
  assert.notEqual(u.intent, 'clarify');
  assert.ok(['pc', 'chat'].includes(u.intent));
});
