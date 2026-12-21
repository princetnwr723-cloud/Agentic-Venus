import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { redactArgsJson, redactSecretArgs } from '../../lib/form-field-core.ts';
import { loginSiteMatches } from '../../lib/login-card-core.ts';
import { renderScript } from '../../lib/artifact-run.ts';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('approval-card args JSON hides secret-named values and declared secrets', () => {
  const args = { to: 'a@b.c', password: 'hunter2secret', api_key: 'abc123secret', nested: { token: 'toksecret123' }, note: 'password is hunter2secret', secretName: 'stripe_key' };
  const json = redactArgsJson(args);
  assert.doesNotMatch(json, /hunter2secret|abc123secret|toksecret123/);
  assert.match(json, /stripe_key/); // a secret's name is not the secret
  assert.equal(args.password, 'hunter2secret'); // the real args are untouched (they still have to run)
  assert.deepEqual(redactSecretArgs({ command: 'curl -H "Authorization: Bearer abcdefgh123456"' }).command.includes('abcdefgh123456'), false);
  assert.match(read('components/agent/AgentDock.tsx'), /redactArgsJson\(p\.args\)/);
  assert.doesNotMatch(read('lib/tools/composio-tools.ts'), /JSON\.stringify\(args\)\.slice\(0, 500\)/);
  assert.doesNotMatch(read('lib/agent/loop.ts'), /JSON\.stringify\(args\)/);
});

test('stored run result/error and events are redacted at the store', () => {
  const store = read('lib/agent/store.ts');
  assert.match(store, /safe\.result = redactSecretsInText/);
  assert.match(store, /message: redactSecretsInText\(err\.message\)/);
  assert.match(store, /redactSecretArgs\(e\.data\)/);
  assert.match(read('lib/agent/slice.ts'), /ensureReply\(redactSecretsInText\(res\.text\)/); // redacted, and never an empty reply
});

test('browser credsFor mirrors /api/creds: exact site, one-time and OTP deletion', () => {
  const route = read('app/api/browser/route.ts');
  assert.match(route, /loginSiteMatches\(k, site\)/);
  assert.doesNotMatch(route, /includes\(k\)|k\.includes\(n\)/);
  assert.match(route, /v\?\.once === true/);
  assert.match(route, /OTP_CARD_TTL_MS/);
  assert.match(route, /vaultDelete\(uid, `cred\.\$\{k\}\.otp`\)/);
  assert.equal(loginSiteMatches('gmail', 'gmailphish.com'), false);
  assert.equal(loginSiteMatches('xcom', 'X'), true);
});

test('dashboard findCredential is exact-site and askUser times out / cancels the replaced waiter', () => {
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /if \(loginSiteMatches\(k, site\)\) return v;/);
  assert.match(page, /loginCardTtl\(normalizeLoginFields\(req\.fields\)\)/);
  assert.match(page, /clearTimeout\(previous\.timer\); previous\.resolve\(\{ type: "cancel" \}\)/);
});

test('pkill patterns cannot match their own shell', () => {
  assert.match(renderScript('pvvid', '/x'), /pkill -f "\[s\]erve\.py/);
  assert.match(read('lib/scout.ts'), /pkill -f "\[n\]ode daemon\.js"/);
  const video = read('lib/video-studio-server.ts');
  assert.match(video, /const bracketed = `\/tmp\/jobs\/\[\$\{jobId\[0\]\}\]\$\{jobId\.slice\(1\)\}`/);
  assert.doesNotMatch(video, /pkill -TERM -f '\/tmp\/jobs\/\$\{jobId\}'/);
});

test('PcPanel machine label is honest when the template is unconfigured; pause blocks during terminal/upload', () => {
  const panel = read('components/dashboard/PcPanel.tsx');
  assert.match(panel, /machineNotSetUp \? "Standard size for now"/);
  assert.match(panel, /disabled=\{pauseBlocked\}/);
  assert.match(read('lib/billing-server.ts'), /machineConfigured:/);
  assert.match(read('components/dashboard/pc/TerminalTab.tsx'), /onBusyChange\?\.\(Boolean\(job\)\)/);
  assert.match(read('components/dashboard/pc/FilesTab.tsx'), /onBusyChange\?\.\(Boolean\(transfer\)\)/);
});
