import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { jobTokenReady, repairJobId, signJobCore, validJobId, verifyJobTokenCore } from '../../lib/job-token-core.ts';

const VAULT = randomBytes(32).toString('base64');

test('the reported bug: a 25-char run id (r + 24 hex) signs and verifies', () => {
  const runId = 'r' + 'a'.repeat(24);
  assert.equal(runId.length, 25);
  const token = signJobCore('uid1', 'chat1', runId, 60_000, { VAULT_KEY: VAULT });
  assert.deepEqual(verifyJobTokenCore(token, { VAULT_KEY: VAULT }), { uid: 'uid1', chatId: 'chat1', jobId: runId });
});

test('chat works without ROUTINE_RUNNER_SECRET: key derives from VAULT_KEY / Firebase key', () => {
  for (const env of [{ VAULT_KEY: VAULT }, { FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nabc123abc123abc123\n-----END PRIVATE KEY-----' }]) {
    assert.equal(jobTokenReady(env), true);
    const token = signJobCore('u', 'c', 'run1234', 60_000, env);
    assert.equal(verifyJobTokenCore(token, env)?.jobId, 'run1234');
  }
  assert.equal(jobTokenReady({}), false);
  assert.throws(() => signJobCore('u', 'c', 'run1234', 60_000, {}), /No server secret/);
});

test('adding ROUTINE_RUNNER_SECRET later does not break tokens signed before it', () => {
  const before = { VAULT_KEY: VAULT };
  const after = { VAULT_KEY: VAULT, ROUTINE_RUNNER_SECRET: 'x'.repeat(40) };
  const old = signJobCore('u', 'c', 'run1234', 60_000, before);
  assert.equal(verifyJobTokenCore(old, after)?.uid, 'u');
  const fresh = signJobCore('u', 'c', 'run1234', 60_000, after);
  assert.equal(verifyJobTokenCore(fresh, after)?.uid, 'u');
});

test('legacy tokens signed with the raw routine secret still verify', () => {
  const secret = 'y'.repeat(40);
  const body = Buffer.from(JSON.stringify({ u: 'u', c: 'c', j: 'run1234', e: Date.now() + 60_000 })).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  assert.equal(verifyJobTokenCore(`job:${body}.${sig}`, { ROUTINE_RUNNER_SECRET: secret })?.jobId, 'run1234');
});

test('a malformed job id is repaired, not refused', () => {
  assert.equal(validJobId('grp-abc_123'), true);
  assert.equal(repairJobId('bad id with spaces!!'), 'badidwithspaces');
  assert.match(repairJobId('!!'), /^j[0-9a-f]{23}$/);
  const token = signJobCore('u', 'c', 'bad id!!', 60_000, { VAULT_KEY: VAULT });
  assert.equal(verifyJobTokenCore(token, { VAULT_KEY: VAULT })?.jobId, 'badid');
});

test('tampered or wrong-secret tokens are rejected', () => {
  const token = signJobCore('u', 'c', 'run1234', 60_000, { VAULT_KEY: VAULT });
  assert.equal(verifyJobTokenCore(token, { VAULT_KEY: randomBytes(32).toString('base64') }), null);
  assert.equal(verifyJobTokenCore(token.slice(0, -2) + 'zz', { VAULT_KEY: VAULT }), null);
});
