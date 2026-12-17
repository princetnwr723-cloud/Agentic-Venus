import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('android: routine alarms are alarm-clock alarms (exact, exempt from Doze throttling)', () => {
  const core = read('mobile/native/android/VenusCore.java');
  assert.match(core, /setAlarmClock\(/);
  // every fire / retry / test alarm goes through armFire, never straight through the throttled path
  assert.match(core, /armFire\(ctx, pi\(ctx, ACT_FIRE, "fire\//);
  assert.match(core, /armFire\(ctx, pi\(ctx, ACT_FIRE, "retry\//);
  assert.doesNotMatch(core, /\barm\(ctx, pi\(ctx, ACT_FIRE/);
});

test('android: the alarm holds a wake lock until its network call is done', () => {
  const rx = read('mobile/native/android/VenusAlarmReceiver.java');
  assert.match(rx, /PARTIAL_WAKE_LOCK/);
  assert.match(rx, /acquire\(60_000L\)/);
  assert.match(rx, /held\.release\(\)/);
});

test('android: login token is refreshed ahead of the alarm, so firing needs no extra round trip', () => {
  const core = read('mobile/native/android/VenusCore.java');
  assert.match(core, /TOKEN_MIN_LIFE_MS = 35 \* 60_000L/);
  assert.match(core, /idToken\(ctx, false, TOKEN_MIN_LIFE_MS\)/);
});

test('android: a persisted backup job re-arms the alarms, and the build script registers it', () => {
  const core = read('mobile/native/android/VenusCore.java');
  const job = read('mobile/native/android/VenusSyncJob.java');
  const prep = read('mobile/scripts/prepare-android.mjs');
  assert.match(core, /setPersisted\(true\)/);
  assert.match(core, /cancelBackupJob\(ctx\)/);
  assert.match(job, /extends JobService/);
  assert.match(job, /VenusCore\.syncPlan/);
  assert.match(prep, /\.VenusSyncJob/);
  assert.match(prep, /BIND_JOB_SERVICE/);
  assert.doesNotMatch(prep, /"android\.permission\.USE_EXACT_ALARM"/); // Play-safe: exact alarm via user grant only
  assert.match(prep, /android\.permission\.WAKE_LOCK/);
});

test('routines: "auto" runs the full agent (all tools), only an explicit "lite" stays web-only', () => {
  const src = read('lib/routines-server.ts');
  const body = src.slice(src.indexOf('export function pickMode'), src.indexOf('export function describeRoutine'));
  const pick = new Function('r', body.replace('export function pickMode(r: Routine): "lite" | "agent"', 'function pickMode(r)').concat('; return pickMode(r);'));
  assert.equal(pick({ mode: 'auto', instructions: 'tell me the weather' }), 'agent');
  assert.equal(pick({ instructions: 'resize all photos in my Documents folder' }), 'agent');
  assert.equal(pick({ mode: 'lite', instructions: 'news' }), 'lite');
  assert.equal(pick({ mode: 'agent', instructions: 'x' }), 'agent');
});

test('routines: the unattended agent is told it has the computer, browser and every connected tool', () => {
  const src = read('lib/routines-server.ts');
  assert.match(src, /terminal\.run/);
  assert.match(src, /browser\.run/);
  assert.match(src, /browser\.status/);
  assert.match(src, /maxSteps: 40/);
});
