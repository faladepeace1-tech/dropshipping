import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DM_GOOGLE_SCOPES,
  dmGoogleConfig,
  buildGoogleAuthUrl,
  safeAvatarUrl,
  validateGoogleProfile,
  exchangeGoogleCode
} from '../dm-auth.js';

test('dmGoogleConfig trims env values and falls back to redirect URI', () => {
  const cfg = dmGoogleConfig({
    GOOGLE_CLIENT_ID: '  client-id  ',
    GOOGLE_CLIENT_SECRET: '  client-secret  '
  }, ' https://nexatechds.com/auth/google/callback ');
  assert.deepEqual(cfg, {
    clientId: 'client-id',
    clientSecret: 'client-secret',
    redirectUri: 'https://nexatechds.com/auth/google/callback',
    configured: true
  });
});

test('dmGoogleConfig marks missing values as not configured', () => {
  assert.deepEqual(dmGoogleConfig({ GOOGLE_CLIENT_ID: 'id' }), {
    clientId: 'id',
    clientSecret: '',
    redirectUri: '',
    configured: false
  });
});

test('buildGoogleAuthUrl creates the authorization-code request', () => {
  const url = new URL(buildGoogleAuthUrl({
    clientId: 'client-id',
    redirectUri: 'https://nexatechds.com/auth/google/callback',
    state: 'signed-state'
  }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('client_id'), 'client-id');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://nexatechds.com/auth/google/callback');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), DM_GOOGLE_SCOPES.join(' '));
  assert.equal(url.searchParams.get('state'), 'signed-state');
  assert.equal(url.searchParams.get('access_type'), 'online');
  assert.equal(url.searchParams.get('prompt'), 'select_account');
});

test('safeAvatarUrl accepts only https URLs within length limits', () => {
  assert.equal(safeAvatarUrl('https://lh3.googleusercontent.com/a/avatar'), 'https://lh3.googleusercontent.com/a/avatar');
  assert.equal(safeAvatarUrl('http://example.com/a.png'), '');
  assert.equal(safeAvatarUrl('javascript:alert(1)'), '');
  assert.equal(safeAvatarUrl('not a url'), '');
  assert.equal(safeAvatarUrl(''), '');
  assert.equal(safeAvatarUrl('https://example.com/' + 'a'.repeat(1000)), '');
});

test('validateGoogleProfile normalizes a verified Google profile', () => {
  const profile = validateGoogleProfile({
    sub: ' 1234567890 ',
    email: '  Client@Example.COM ',
    email_verified: 'true',
    name: '  Ada Lovelace  ',
    picture: 'https://lh3.googleusercontent.com/a/avatar'
  });
  assert.deepEqual(profile, {
    googleId: '1234567890',
    email: 'client@example.com',
    name: 'Ada Lovelace',
    avatarUrl: 'https://lh3.googleusercontent.com/a/avatar'
  });
});

test('validateGoogleProfile creates a fallback name and drops unsafe avatars', () => {
  const profile = validateGoogleProfile({
    sub: '123',
    email: 'ada.lovelace@example.com',
    email_verified: true,
    picture: 'http://example.com/avatar.png'
  });
  assert.equal(profile.name, 'Ada Lovelace');
  assert.equal(profile.avatarUrl, '');
});

test('validateGoogleProfile rejects missing identity and unverified email', () => {
  assert.throws(
    () => validateGoogleProfile({ email: 'a@example.com', email_verified: true }),
    (err) => err.code === 'google_profile_invalid'
  );
  assert.throws(
    () => validateGoogleProfile({ sub: '123', email: 'not-an-email', email_verified: true }),
    (err) => err.code === 'google_profile_invalid'
  );
  assert.throws(
    () => validateGoogleProfile({ sub: '123', email: 'a@example.com', email_verified: false }),
    (err) => err.code === 'google_email_unverified'
  );
});

test('exchangeGoogleCode exchanges the code and fetches the profile', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/token')) {
      return { ok: true, json: async () => ({ access_token: 'access-123', token_type: 'Bearer' }) };
    }
    return {
      ok: true,
      json: async () => ({
        sub: '123',
        email: 'client@example.com',
        email_verified: true,
        name: 'Client',
        picture: 'https://lh3.googleusercontent.com/a/avatar'
      })
    };
  };
  const profile = await exchangeGoogleCode({
    code: 'auth-code',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    redirectUri: 'https://nexatechds.com/auth/google/callback',
    fetchImpl
  });
  assert.equal(profile.email, 'client@example.com');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.body.get('code'), 'auth-code');
  assert.equal(calls[0].options.body.get('client_id'), 'client-id');
  assert.equal(calls[0].options.body.get('client_secret'), 'client-secret');
  assert.equal(calls[0].options.body.get('redirect_uri'), 'https://nexatechds.com/auth/google/callback');
  assert.equal(calls[0].options.body.get('grant_type'), 'authorization_code');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer access-123');
});

test('exchangeGoogleCode surfaces token and profile failures', async () => {
  await assert.rejects(
    () => exchangeGoogleCode({
      code: 'bad-code',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'https://nexatechds.com/auth/google/callback',
      fetchImpl: async () => ({ ok: false, json: async () => ({ error: 'invalid_grant', error_description: 'Bad code' }) })
    }),
    (err) => err.code === 'google_token_failed' && err.message === 'Bad code'
  );
  await assert.rejects(
    () => exchangeGoogleCode({
      code: 'auth-code',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'https://nexatechds.com/auth/google/callback',
      fetchImpl: async (url) => url.includes('/token')
        ? { ok: true, json: async () => ({ access_token: 'access-123' }) }
        : { ok: false, json: async () => ({}) }
    }),
    (err) => err.code === 'google_profile_failed'
  );
});

test('exchangeGoogleCode aborts slow requests', async () => {
  await assert.rejects(
    () => exchangeGoogleCode({
      code: 'auth-code',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'https://nexatechds.com/auth/google/callback',
      timeoutMs: 5,
      fetchImpl: (url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')));
      })
    }),
    /aborted/
  );
});
