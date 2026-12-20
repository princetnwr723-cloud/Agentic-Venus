import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// intent.ts imports three "@/lib/..." helpers; they are stubbed so the real routing code can be loaded on its own.
const src = fs.readFileSync(new URL('../../lib/intent.ts', import.meta.url), 'utf8')
  .replace(/^import \{ repoFileIntent \}.*$/m, 'const repoFileIntent = () => false;')
  .replace(/^import \{ socialToolIntent \}.*$/m, 'const socialToolIntent = () => false;')
  .replace(/^import \{ REA_REFUSAL, reaBlocked \}.*$/m, 'const REA_REFUSAL = "no"; const reaBlocked = () => false;')
  .replace(/^import \{ localSearchIntent \}.*$/m, 'const localSearchIntent = () => false;');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-'));
const file = path.join(dir, 'intent.ts');
fs.writeFileSync(file, src);
const I = await import(file);

test('a business dashboard, tracker or ordering page in plain talk is a Venus App', () => {
  for (const t of [
    'mera restaurant hai, dashboard bana do',
    'salon ka booking system banao',
    'kirana ke liye stock tracker chahiye',
    'gym ke members ka attendance track karo',
    'create a menu and QR ordering for my cafe',
    'bhai mere business ke liye dashboard bana do',
    '/app',
    '/app kirana stock tracker',
    '/vapp restaurant orders',
  ]) assert.equal(I.appIntent(t), true, t);
});

test('real software, leads, videos, slides and questions keep their own route', () => {
  for (const t of [
    'restaurant ke liye website banao',
    'build a react dashboard for my SaaS',
    'make a flask app for my shop',
    'find 20 restaurant leads',
    'restaurant ka promo video banao',
    'make a presentation about my restaurant menu',
    'what is a restaurant dashboard?',
    'fix the bug in my dashboard code',
    'mera restaurant bahut accha chal raha hai',
    '/code dashboard banao',
    '',
  ]) assert.equal(I.appIntent(t), false, t);
});

test('the /app command gives back what came after it', () => {
  assert.equal(I.appCommand('/app'), '');
  assert.equal(I.appCommand('  /app  cafe menu  '), 'cafe menu');
  assert.equal(I.appCommand('/vapp x'), 'x');
  assert.equal(I.appCommand('/application'), null);
  assert.equal(I.appCommand('hello /app'), null);
});

test('understand(): "dashboard bana do" and websites are chat artifacts, whatever the model says', async () => {
  const ask = (text, answer) => I.understand(async () => { if (answer === 'throw') throw new Error('down'); return JSON.stringify({ intent: answer }); }, { text, recent: [], role: '', tools: [], hasComputer: true });
  assert.equal((await ask('mera restaurant hai, dashboard bana do', 'code')).intent, 'chat');
  assert.equal((await ask('mera restaurant hai, dashboard bana do', 'team')).intent, 'chat');
  assert.equal((await ask('mera restaurant hai, dashboard bana do', 'throw')).intent, 'chat');
  assert.equal((await ask('/app kirana stock tracker', 'code')).intent, 'chat');
  assert.equal((await ask('restaurant ke liye website banao', 'code')).intent, 'chat'); // a website is written as an artifact in the chat, never Venus Code/computer work
  assert.equal((await ask('make a website for my restaurant', 'throw')).intent, 'chat');
  const u = await ask('mera restaurant hai, dashboard bana do', 'code');
  assert.match(u.why, /artifact/);
  assert.equal(u.task, '');
});

test('a business app is one job: it never becomes a team of specialists, but leads next to it still do', () => {
  assert.equal(I.needsTeam('mera restaurant hai, dashboard bana do'), false);
  assert.equal(I.needsTeam('restaurant ka menu aur orders ka dashboard bana do, phir QR bhi laga do'), false);
  assert.equal(I.needsTeam('restaurant ka dashboard bana do aur 20 leads nikalo'), true);
});
