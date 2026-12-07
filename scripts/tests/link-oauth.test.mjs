import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  linkClient, redirectUriFor, pkce, newState, authorizeUrl, exchangeBody, refreshBody, revokeBody, tokenHeaders,
  parseTokens, needsRefresh, LINK_SCOPE,
} from '../../lib/link-oauth.ts';

const env = { STRIPE_PUBLISHABLE_KEY: 'pk_test_123', LINK_CLIENT_ID: 'cid', LINK_CLIENT_SECRET: 'sec' };

test('the client is only there when Stripe setup is complete', () => {
  assert.equal(linkClient({}, 'https://app.example.com'), null);
  assert.equal(linkClient({ ...env, LINK_CLIENT_SECRET: '' }, 'https://app.example.com'), null);
  const c = linkClient(env, 'https://app.example.com/');
  assert.equal(c.redirectUri, 'https://app.example.com/api/link-wallet/callback');
  assert.equal(linkClient({ ...env, LINK_REDIRECT_URI: 'https://x.io/cb' }, '').redirectUri, 'https://x.io/cb');
  assert.equal(linkClient(env, '').redirectUri, '', 'a refresh does not need it');
  assert.equal(redirectUriFor({}, 'https://a.io/'), 'https://a.io/api/link-wallet/callback');
});

test('PKCE: the challenge is the S256 of the verifier and the verifier is long enough', () => {
  const { verifier, challenge } = pkce();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.match(verifier, /^[A-Za-z0-9_-]+$/);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.notEqual(pkce().verifier, verifier);
  assert.ok(newState().length >= 20);
});

test('the authorize address has every parameter Stripe requires', () => {
  const c = linkClient(env, 'https://app.example.com');
  const u = new URL(authorizeUrl(c, 'STATE1', 'CHAL1'));
  assert.equal(u.origin + u.pathname, 'https://login.link.com/auth');
  const q = Object.fromEntries(u.searchParams);
  assert.deepEqual(q, {
    key: 'pk_test_123', client_id: 'cid', redirect_uri: 'https://app.example.com/api/link-wallet/callback', response_type: 'code',
    scope: LINK_SCOPE, state: 'STATE1', code_challenge: 'CHAL1', code_challenge_method: 'S256',
  });
  assert.equal(LINK_SCOPE, 'payment_methods.agentic');
});

test('token request bodies match the documented curl calls', () => {
  const c = linkClient(env, 'https://app.example.com');
  const x = Object.fromEntries(new URLSearchParams(exchangeBody(c, 'CODE', 'VER')));
  assert.deepEqual(x, { grant_type: 'authorization_code', client_id: 'cid', client_secret: 'sec', redirect_uri: c.redirectUri, code: 'CODE', code_verifier: 'VER' });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(refreshBody(c, 'RT'))), { grant_type: 'refresh_token', client_id: 'cid', client_secret: 'sec', refresh_token: 'RT' });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(revokeBody(c, 'RT'))), { client_id: 'cid', client_secret: 'sec', token: 'RT', token_type_hint: 'refresh_token' });
  assert.equal(tokenHeaders(c).Authorization, 'Bearer pk_test_123');
  assert.equal(tokenHeaders(c)['Content-Type'], 'application/x-www-form-urlencoded');
});

test('token responses: only a real payment grant is kept', () => {
  const ok = parseTokens({ access_token: 'liwltoken_1', refresh_token: 'liwlrefresh_1', token_type: 'Bearer', expires_in: 3600, scope: 'payment_methods.agentic userinfo:read' }, 1000);
  assert.deepEqual(ok, { access: 'liwltoken_1', refresh: 'liwlrefresh_1', scope: 'payment_methods.agentic userinfo:read', expiresAt: 1000 + 3600_000 });
  assert.equal(parseTokens({ access_token: 'a', refresh_token: 'r', scope: 'userinfo:read' }), null, 'a customer may approve a subset');
  assert.equal(parseTokens({ access_token: 'a', scope: LINK_SCOPE }), null, 'no refresh token');
  assert.equal(parseTokens(null), null);
  assert.equal(parseTokens({ access_token: 'a', refresh_token: 'r', scope: LINK_SCOPE }, 0).expiresAt, 3600_000, 'default one hour');
});

test('refresh ahead of expiry', () => {
  assert.equal(needsRefresh({ expiresAt: 10 * 60_000 }, 0), false);
  assert.equal(needsRefresh({ expiresAt: 4 * 60_000 }, 0), true);
  assert.equal(needsRefresh({ expiresAt: 30 * 60_000 }, 0, 40 * 60_000), true, 'a payment wait needs a longer-lived token');
});
