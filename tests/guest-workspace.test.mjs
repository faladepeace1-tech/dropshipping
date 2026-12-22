import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUEST_BODY_MAX, GUEST_NAME_MAX, normalizeGuestPhone, validateGuestInquiry } from '../guest-messages.js';
import {
  WS_CSRF_COOKIE,
  WS_OAUTH_COOKIE,
  WS_SESSION_COOKIE,
  WS_SESSION_TTL_MS,
  WS_VERIFY_TTL_MS,
  WS_RESET_TTL_MS,
  buildResetEmail,
  buildVerificationEmail,
  hashWorkspacePassword,
  isDevTokenExposure,
  normalizeWorkspaceEmail,
  normalizeWorkspaceName,
  parseAdminEmails,
  publicWorkspaceUser,
  resolveWorkspaceRole,
  sqlTimestamp,
  timingSafeEqualString,
  validateWorkspacePassword,
  validateWorkspaceSignup,
  verifyWorkspacePassword,
  workspaceSessionSecret,
  workspaceTokenHash
} from '../workspace.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readProjectFile(file) {
  return readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
}

test('guest phone normalization accepts international formats and rejects garbage', () => {
  assert.equal(normalizeGuestPhone(''), '');
  assert.equal(normalizeGuestPhone('  +44 7411 200927  '), '+44 7411 200927');
  assert.equal(normalizeGuestPhone('0044 7411 200927'), '0044 7411 200927');
  assert.equal(normalizeGuestPhone('123'), null);
  assert.equal(normalizeGuestPhone('call me maybe'), null);
  assert.equal(normalizeGuestPhone('+12345678901234567890'), null);
});

test('guest inquiry validation normalizes valid input and blocks spam', () => {
  assert.deepEqual(validateGuestInquiry({ website: 'https://spam.example' }), { ok: true, spam: true });
  assert.deepEqual(validateGuestInquiry({
    name: '  Ada   Lovelace ',
    body: '  Can you build a store for me?  ',
    whatsapp: '+44 7411 200927',
    email: ' ADA@Example.com '
  }), {
    ok: true,
    spam: false,
    value: {
      name: 'Ada Lovelace',
      body: 'Can you build a store for me?',
      whatsapp: '+44 7411 200927',
      email: 'ada@example.com'
    }
  });
  assert.equal(validateGuestInquiry({ name: 'A', body: 'Hello' }).ok, false);
  assert.equal(validateGuestInquiry({ name: 'Ada', body: ' ' }).ok, false);
  assert.equal(validateGuestInquiry({ name: 'Ada', body: 'x'.repeat(GUEST_BODY_MAX + 1) }).ok, false);
  assert.equal(validateGuestInquiry({ name: 'x'.repeat(GUEST_NAME_MAX + 1), body: 'Hello' }).ok, false);
  assert.equal(validateGuestInquiry({ name: 'Ada', body: 'Hello', whatsapp: 'bad' }).ok, false);
  assert.equal(validateGuestInquiry({ name: 'Ada', body: 'Hello', email: 'not-an-email' }).ok, false);
});

test('Workspace identity, role, and secret helpers are stable and safe', () => {
  assert.equal(normalizeWorkspaceEmail('  Client@Example.COM '), 'client@example.com');
  assert.equal(normalizeWorkspaceEmail('not-an-email'), '');
  assert.equal(normalizeWorkspaceName('  Ada   Lovelace  '), 'Ada Lovelace');
  assert.equal(normalizeWorkspaceName('x'.repeat(200)).length, 120);
  assert.deepEqual([...parseAdminEmails('Owner@Example.com, second@example.com; bad')], ['owner@example.com', 'second@example.com']);
  assert.equal(resolveWorkspaceRole('OWNER@example.com', { ADMIN_EMAILS: 'owner@example.com' }), 'admin');
  assert.equal(resolveWorkspaceRole('client@example.com', { ADMIN_EMAILS: 'owner@example.com' }), 'client');
  assert.equal(resolveWorkspaceRole('owner@example.com', { ADMIN_EMAILS: '' }), 'client');

  const fromExplicit = workspaceSessionSecret({ WORKSPACE_SESSION_SECRET: 'explicit-secret', JWT_SECRET: 'jwt' });
  const fromJwt = workspaceSessionSecret({ JWT_SECRET: 'jwt' });
  assert.match(fromExplicit, /^[a-f0-9]{64}$/);
  assert.equal(fromExplicit, workspaceSessionSecret({ WORKSPACE_SESSION_SECRET: 'explicit-secret' }));
  assert.notEqual(fromExplicit, fromJwt);
  assert.equal(fromJwt, workspaceSessionSecret({ JWT_SECRET: 'jwt' }));

  assert.match(workspaceTokenHash('token', fromExplicit), /^[a-f0-9]{64}$/);
  assert.notEqual(workspaceTokenHash('token-a', fromExplicit), workspaceTokenHash('token-b', fromExplicit));
  assert.equal(timingSafeEqualString('same', 'same'), true);
  assert.equal(timingSafeEqualString('same', 'diff'), false);
  assert.equal(timingSafeEqualString('short', 'longer'), false);
  assert.equal(sqlTimestamp(new Date('2026-01-02T03:04:05.000Z')), '2026-01-02 03:04:05');
});

test('Workspace constants and cookie names match the phase 1 contract', () => {
  assert.equal(WS_SESSION_COOKIE, 'nx_ws_session');
  assert.equal(WS_CSRF_COOKIE, 'nx_ws_csrf');
  assert.equal(WS_OAUTH_COOKIE, 'nx_ws_oauth_state');
  assert.equal(WS_SESSION_TTL_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(WS_VERIFY_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(WS_RESET_TTL_MS, 60 * 60 * 1000);
});

test('Workspace signup and password validation enforce required fields', () => {
  assert.equal(validateWorkspacePassword('short'), 'Password must be at least 8 characters.');
  assert.equal(validateWorkspacePassword('a'.repeat(201)), 'Password is too long.');
  assert.equal(validateWorkspacePassword('correct horse battery staple'), '');

  const missingTerms = validateWorkspaceSignup({ name: 'Ada Lovelace', email: 'ada@example.com', password: 'password123' });
  assert.equal(missingTerms.ok, false);
  assert.equal(missingTerms.field, 'accept_terms');

  assert.deepEqual(validateWorkspaceSignup({
    name: '  Ada   Lovelace ',
    email: ' ADA@Example.com ',
    password: 'password123',
    accept_terms: 'true'
  }), {
    ok: true,
    value: { name: 'Ada Lovelace', email: 'ada@example.com', password: 'password123' }
  });
  assert.equal(validateWorkspaceSignup({ name: 'A', email: 'a@example.com', password: 'password123', accept_terms: true }).field, 'name');
  assert.equal(validateWorkspaceSignup({ name: 'Ada', email: 'bad', password: 'password123', accept_terms: true }).field, 'email');
  assert.equal(validateWorkspaceSignup({ name: 'Ada', email: 'a@example.com', password: 'short', accept_terms: true }).field, 'password');
});

test('Workspace password hashes verify the right password and reject others', async () => {
  const hash = await hashWorkspacePassword('correct horse battery staple');
  assert.match(hash, /^\$2[aby]\$/);
  assert.equal(await verifyWorkspacePassword('correct horse battery staple', hash), true);
  assert.equal(await verifyWorkspacePassword('wrong password', hash), false);
  assert.equal(await verifyWorkspacePassword('anything', ''), false);
});

test('dev token exposure is disabled in production and localhost-only otherwise', () => {
  assert.equal(isDevTokenExposure({ NODE_ENV: 'production', WORKSPACE_DEV_TOKENS: 'true' }, 'http://localhost:3000'), false);
  assert.equal(isDevTokenExposure({ NODE_ENV: 'development', WORKSPACE_DEV_TOKENS: 'true' }, 'https://nexatechds.com'), true);
  assert.equal(isDevTokenExposure({ NODE_ENV: 'development' }, 'http://localhost:3000'), true);
  assert.equal(isDevTokenExposure({ NODE_ENV: 'development' }, 'http://127.0.0.1:3000'), true);
  assert.equal(isDevTokenExposure({ NODE_ENV: 'development' }, 'https://nexatechds.com'), false);
  assert.equal(isDevTokenExposure({}, 'not a url'), false);
});

test('Workspace public user shape never leaks password or token fields', () => {
  const user = publicWorkspaceUser({
    id: 7,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'admin',
    email_verified_at: '2026-01-02T03:04:05.000Z',
    avatar_url: 'https://example.com/avatar.png',
    google_id: 'google-123',
    password_hash: 'secret-hash',
    created_at: '2026-01-01T00:00:00.000Z',
    last_login: 'not-a-date'
  });
  assert.deepEqual(user, {
    id: 7,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'admin',
    email_verified: true,
    email_verified_at: '2026-01-02T03:04:05.000Z',
    avatar_url: 'https://example.com/avatar.png',
    google_linked: true,
    created_at: '2026-01-01T00:00:00.000Z',
    last_login: null
  });
  assert.equal('password_hash' in user, false);
});

test('Workspace email builders include safe links and expiry copy', () => {
  const verify = buildVerificationEmail({ name: 'Ada Lovelace', url: 'https://nexatechds.com/workspace/verify?token=abc' });
  assert.equal(verify.subject, 'Verify your email - Nexatech Dropshipping Workspace');
  assert.match(verify.text, /Hi Ada/);
  assert.match(verify.text, /expires in 24 hours/);
  assert.match(verify.text, /https:\/\/nexatechds\.com\/workspace\/verify\?token=abc/);
  assert.match(verify.html, /Verify email/);

  const reset = buildResetEmail({ name: 'Ada Lovelace', url: 'https://nexatechds.com/workspace/reset?token=xyz' });
  assert.equal(reset.subject, 'Reset your password - Nexatech Dropshipping Workspace');
  assert.match(reset.text, /expires in 1 hour/);
  assert.match(reset.text, /https:\/\/nexatechds\.com\/workspace\/reset\?token=xyz/);

  const escaped = buildVerificationEmail({ name: '<script>alert(1)</script>', url: 'https://nexatechds.com/workspace/verify?token=a&b="c"' });
  assert.equal(escaped.html.includes('<script>'), false);
  assert.match(escaped.html, /&lt;script&gt;/);
  assert.match(escaped.html, /token=a&amp;b=&quot;c&quot;/);
});

test('Workspace and guest-message assets and route wiring are present', () => {
  for (const file of [
    'public/workspace.html',
    'public/workspace-auth.html',
    'public/workspace-admin.html',
    'public/js/workspace-common.js',
    'public/js/workspace-auth.js',
    'public/js/workspace-app.js',
    'public/js/workspace-admin.js',
    'public/css/workspace.css',
    'guest-messages.js',
    'workspace.js'
  ]) {
    assert.equal(existsSync(path.join(PROJECT_ROOT, file)), true, `missing ${file}`);
  }

  const workspace = readProjectFile('workspace.js');
  for (const route of [
    "'/workspace'",
    "'/workspace/login'",
    "'/workspace/signup'",
    "'/workspace/forgot'",
    "'/workspace/reset'",
    "'/workspace/verify'",
    "'/workspace/admin'",
    "'/api/workspace/signup'",
    "'/api/workspace/login'",
    "'/api/workspace/me'",
    "'/api/workspace/admin/overview'",
    "'/workspace/auth/google'",
    "'/auth/google/callback'"
  ]) {
    assert.ok(workspace.includes(route), `missing Workspace route ${route}`);
  }
  assert.ok(workspace.includes("'/js/workspace-common.js'"));
  assert.ok(workspace.includes('ADMIN_EMAILS'));
  assert.ok(workspace.includes('workspaceSessionSecret'));

  const server = readProjectFile('server.js');
  assert.ok(server.includes("app.all('/api/dm/guest'"));
  assert.ok(server.includes("status(410).json({"));
  assert.ok(server.includes("code: 'workspace_auth'"));
  assert.ok(server.includes("app.get('/api/dm/owner/inquiries'"));
  assert.ok(server.includes("app.patch('/api/dm/owner/inquiries/:id'"));
  assert.ok(server.includes("app.delete('/api/dm/owner/inquiries/:id'"));
  assert.ok(server.includes('registerWorkspaceRoutes({'));
  assert.ok(server.includes('dm_guest_inquiries'));

  const env = readProjectFile('.env.example');
  for (const key of ['ADMIN_EMAILS=', 'WORKSPACE_SESSION_SECRET=', 'WORKSPACE_DEV_TOKENS=', 'RESEND_API_KEY=', 'RESEND_FROM=']) {
    assert.ok(env.includes(key), `missing ${key} in .env.example`);
  }
});

test('Guest messaging and owner Questions UI are wired', () => {
  const messagesHtml = readProjectFile('public/messages.html');
  assert.ok(messagesHtml.includes('id="dm-guest-form"'));
  assert.ok(messagesHtml.includes('id="dm-guest"'));
  const messagesJs = readProjectFile('public/js/messages.js');
  assert.ok(messagesJs.includes("'/api/dm/guest'"));
  assert.ok(messagesJs.includes('submitGuest'));

  const inboxHtml = readProjectFile('public/inbox.html');
  assert.ok(inboxHtml.includes('data-inbox-tab="questions"'));
  assert.ok(inboxHtml.includes('id="inbox-questions"'));
  assert.ok(inboxHtml.includes('id="inbox-questions-badge"'));
  const inboxJs = readProjectFile('public/js/inbox.js');
  assert.ok(inboxJs.includes("'/api/dm/owner/inquiries?'"));
  assert.ok(inboxJs.includes("state.tab === 'questions'"));
  assert.ok(inboxJs.includes('function renderQuestions'));
  assert.ok(inboxJs.includes('function patchQuestion'));
  assert.ok(inboxJs.includes('function deleteQuestion'));
});
