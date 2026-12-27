import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUEST_BODY_MAX, GUEST_NAME_MAX, normalizeGuestPhone, validateGuestInquiry } from '../guest-messages.js';
import {
  PLAN_SCHEDULES,
  buildSchedule,
  buildScheduleSnapshot,
  formatUsd,
  normalizePlanKey,
  parseScheduleSnapshot,
  scheduleSummary,
  snapshotFromOrder
} from '../workspace-payments.js';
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

  const authJs = readProjectFile('public/js/workspace-auth.js');
  assert.ok(authJs.includes('const binders = { login: bindLogin, signup: bindSignup, forgot: bindForgot, reset: bindReset, verify: bindVerify };'));
  assert.ok(authJs.includes('binders[view]?.();'));
  const authHtml = readProjectFile('public/workspace-auth.html');
  assert.equal((authHtml.match(/class="ws-google-mark"/g) || []).length, 2);
  assert.equal(authHtml.includes('<span class="ws-google-mark"'), false);
  for (const color of ['#4285F4', '#34A853', '#FBBC05', '#EA4335']) {
    assert.equal(authHtml.split(color).length - 1, 2, `expected two Google logo paths in ${color}`);
  }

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

test('Plan payment schedules match the approved USD splits and absorb rounding', () => {
  assert.deepEqual(PLAN_SCHEDULES.starter.map((m) => m.key), ['deposit', 'launch']);
  assert.deepEqual(PLAN_SCHEDULES.pro.map((m) => m.key), ['deposit', 'products_design', 'launch']);
  assert.deepEqual(PLAN_SCHEDULES.elite.map((m) => m.key), ['deposit', 'products', 'design', 'handover']);
  assert.deepEqual(buildSchedule('starter', 10000).map((m) => m.amount_cents), [5000, 5000]);
  assert.deepEqual(buildSchedule('pro', 10000).map((m) => m.amount_cents), [4000, 3000, 3000]);
  assert.deepEqual(buildSchedule('elite', 10000).map((m) => m.amount_cents), [3000, 2500, 2500, 2000]);
  assert.deepEqual(buildSchedule('starter', 9999).map((m) => m.amount_cents), [5000, 4999]);
  assert.deepEqual(buildSchedule('pro', 9999).map((m) => m.amount_cents), [4000, 3000, 2999]);
  assert.deepEqual(buildSchedule('elite', 9999).map((m) => m.amount_cents), [3000, 2500, 2500, 1999]);
  for (const key of ['starter', 'pro', 'elite']) {
    for (const total of [100, 101, 12345, 99999]) {
      assert.equal(buildSchedule(key, total).reduce((sum, m) => sum + m.amount_cents, 0), total);
    }
  }
  assert.deepEqual(buildSchedule('elite', 0), []);
  assert.deepEqual(buildSchedule('unknown', 10000), []);
  assert.equal(normalizePlanKey('Pro Plan'), 'pro');
  assert.equal(normalizePlanKey('starter package'), 'starter');
  assert.equal(normalizePlanKey('Elite'), 'elite');
  assert.equal(normalizePlanKey('mystery'), '');
  assert.equal(formatUsd(5000), '$50.00');
  assert.equal(formatUsd(0), '$0.00');
});

test('Schedule snapshots lock plan percentages and only bridge paid deposits', () => {
  const snapshot = buildScheduleSnapshot('Pro Plan', 'Pro Plan', 9999);
  assert.equal(snapshot.plan_key, 'pro');
  assert.equal(snapshot.plan_name, 'Pro Plan');
  assert.equal(snapshot.currency, 'USD');
  assert.deepEqual(snapshot.milestones.map((m) => [m.key, m.percent, m.amount_cents]), [
    ['deposit', 40, 4000],
    ['products_design', 30, 3000],
    ['launch', 30, 2999]
  ]);

  const tampered = parseScheduleSnapshot({
    plan_key: 'elite',
    plan_name: '<b>Elite</b>',
    total_cents: 10000,
    milestones: [{ key: 'deposit', percent: 99, amount_cents: 9900 }]
  });
  assert.equal(tampered.plan_key, 'elite');
  assert.equal(tampered.plan_name, '<b>Elite</b>');
  assert.equal(tampered.milestones.length, 4);
  assert.deepEqual(tampered.milestones.map((m) => m.percent), [30, 25, 25, 20]);
  assert.deepEqual(tampered.milestones.map((m) => m.amount_cents), [3000, 2500, 2500, 2000]);

  const parsed = parseScheduleSnapshot(JSON.stringify(snapshot));
  assert.equal(parsed.plan_key, 'pro');
  assert.deepEqual(parsed.milestones.map((m) => m.amount_cents), [4000, 3000, 2999]);
  assert.equal(parseScheduleSnapshot('{bad json'), null);
  assert.equal(parseScheduleSnapshot({ plan_key: 'pro', total_cents: 0 }), null);
  assert.equal(parseScheduleSnapshot({ plan_key: 'mystery', total_cents: 100 }), null);

  const depositOrder = { kind: 'plan', milestone_key: 'deposit', plan_key: 'pro', plan_schedule_json: JSON.stringify(snapshot) };
  assert.equal(snapshotFromOrder(depositOrder).total_cents, 9999);
  assert.equal(snapshotFromOrder({ ...depositOrder, kind: 'plan_milestone' }), null);
  assert.equal(snapshotFromOrder({ ...depositOrder, milestone_key: 'launch' }), null);
  assert.equal(snapshotFromOrder({ ...depositOrder, plan_schedule_json: '' }), null);
});

test('Schedule summaries expose due balances and handover blocking', () => {
  const unpaid = scheduleSummary([], 90000, 27000);
  assert.equal(unpaid.scheduled, false);
  assert.equal(unpaid.balance_cents, 63000);
  assert.equal(unpaid.payment_due, false);
  assert.equal(unpaid.handover_blocked, false);

  const base = { id: 1, milestone_key: 'deposit', label: 'Deposit', percent: 30, amount_cents: 3000, currency: 'USD', trigger: 'checkout', blocking: 0, status: 'paid', sort_order: 0 };
  const products = { ...base, id: 2, milestone_key: 'products', label: 'Products approved', percent: 25, amount_cents: 2500, trigger: 'products_approved', status: 'due', sort_order: 1 };
  const launch = { ...base, id: 3, milestone_key: 'handover', label: 'Before handover', percent: 20, amount_cents: 2000, trigger: 'before_launch', blocking: 1, status: 'upcoming', sort_order: 2 };
  const summary = scheduleSummary([base, products, launch, { ...base, id: 4, status: 'void', amount_cents: 99999 }], 0, 0);
  assert.equal(summary.scheduled, true);
  assert.equal(summary.total_cents, 7500);
  assert.equal(summary.paid_cents, 3000);
  assert.equal(summary.balance_cents, 4500);
  assert.equal(summary.due_cents, 2500);
  assert.equal(summary.payment_due, true);
  assert.equal(summary.handover_blocked, true);
  assert.equal(summary.blocking_due.key, 'handover');
  assert.equal(summary.next_due.key, 'products');
  assert.equal(summary.next_due.payable, true);

  const allPaid = scheduleSummary([base, { ...products, status: 'paid' }, { ...launch, status: 'paid' }], 0, 0);
  assert.equal(allPaid.due_cents, 0);
  assert.equal(allPaid.payment_due, false);
  assert.equal(allPaid.handover_blocked, false);
  assert.equal(allPaid.blocking_due, null);
  assert.equal(allPaid.next_due, null);
});

test('Workspace buyer navigation, checkout and copy changes stay wired', () => {
  const html = readProjectFile('public/workspace.html');
  assert.ok(html.includes('id="ws-bottom-tabs"'));
  for (const view of ['home', 'build', 'payments', 'more']) {
    assert.ok(html.includes(`data-ws-view="${view}"`), `missing bottom tab ${view}`);
  }
  assert.ok(html.includes('href="/workspace/messages"'), 'missing full-page Messages bottom tab');
  assert.equal(html.includes('data-ws-view="messages"'), false, 'Messages must not be embedded in the Workspace shell');
  for (const id of ['ws-tab-badge-approvals', 'ws-tab-badge-payments', 'ws-tab-badge-messages']) {
    assert.ok(html.includes(`id="${id}"`), `missing tab badge ${id}`);
  }

  const app = readProjectFile('public/js/workspace-app.js');
  assert.ok(app.includes('function applyPendingFocus'));
  assert.ok(app.includes("function resolveView"));
  assert.ok(app.includes("'more-contract'"));
  assert.ok(app.includes('ws-tab-badge-payments'));
  assert.ok(app.includes("href: '/workspace/messages'"));
  assert.ok(app.includes("location.replace('/workspace/messages')"));
  for (const file of ['public/js/workspace-view-buyer.js', 'public/js/workspace-view-actions.js', 'workspace-payments.js']) {
    assert.equal(existsSync(path.join(PROJECT_ROOT, file)), true, `missing ${file}`);
  }

  const buyer = readProjectFile('public/js/workspace-view-buyer.js');
  assert.ok(buyer.includes('ws-next-card'));
  assert.ok(buyer.includes('/api/workspace/payments/milestones/'));
  assert.ok(buyer.includes('checkout_url'));

  const pricing = readProjectFile('public/pricing.html');
  assert.ok(pricing.includes('id="pricing-milestones"'));
  assert.ok(pricing.includes('How do milestone payments work?'));
  assert.ok(readProjectFile('public/js/pricing.js').includes('price-plan'));

  const index = readProjectFile('public/index.html');
  assert.equal(index.includes('Client Login'), false);
  assert.ok(index.includes('id="hero-pricing" href="/workspace/signup"'));
  assert.ok(index.includes('id="cta-book" href="/workspace/signup"'));

  const server = readProjectFile('server.js');
  const projects = readProjectFile('workspace-projects.js');
  assert.ok(projects.includes("app.post('/api/workspace/payments/milestones/:id/checkout'"));
  assert.ok(projects.includes("app.post('/api/workspace/admin/clients/:userId/payments/schedule'"));
  assert.ok(projects.includes("app.patch('/api/workspace/admin/clients/:userId/payments/:id'"));
  assert.ok(server.includes('onPlanDepositPaid(updatedOrder)'));
  assert.ok(server.includes('onPlanMilestonePaid(updatedOrder)'));
  assert.ok(server.includes("kind='plan_milestone'"));
  assert.ok(server.includes('buildScheduleSnapshot'));
});

test('Workspace Messages opens as a direct full page without an iframe shell', () => {
  const project = readProjectFile('public/js/workspace-view-project.js');
  assert.equal(project.includes('ws-messages-frame'), false);
  assert.equal(project.includes('ws-messages-shell'), false);
  assert.equal(project.includes('messages: renderMessages'), false);
  assert.ok(project.includes('href="/workspace/messages"'));

  const buyer = readProjectFile('public/js/workspace-view-buyer.js');
  assert.equal(buyer.includes('data-ws-view="messages"'), false);
  assert.ok(buyer.includes('href="/workspace/messages"'));

  const messagesHtml = readProjectFile('public/workspace-messages.html');
  assert.ok(messagesHtml.includes('id="dm-topbar"'));
  assert.equal(messagesHtml.includes('dm-embed'), false);
  assert.ok(readProjectFile('public/js/workspace-messages.js').includes('setupDmPush'));
  assert.equal(readProjectFile('public/js/workspace-messages.js').includes('dm-embed'), false);

  const workspaceCss = readProjectFile('public/css/workspace.css');
  assert.equal(workspaceCss.includes('ws-messages-shell'), false);
  assert.equal(workspaceCss.includes('ws-messages-frame'), false);
  assert.equal(readProjectFile('public/css/dm.css').includes('dm-embed'), false);
});

test('View full team CTA is removed from landing content and admin fields', () => {
  const index = readProjectFile('public/index.html');
  assert.equal(/id=["']view-full-team["']/.test(index), false);
  assert.equal(/View full team/i.test(index), false);

  const app = readProjectFile('public/js/app.js');
  assert.equal(app.includes('view-full-team'), false);
  assert.equal(app.includes('team_view_all'), false);

  assert.equal(readProjectFile('public/js/admin.js').includes('team_view_all'), false);
  assert.equal(readProjectFile('db.js').includes('team_view_all'), false);
});

test('Workspace admin shares main-admin auth and centralizes approvals, queues and payments', () => {
  const workspace = readProjectFile('workspace.js');
  for (const needle of ["auth_source: 'main_admin'", 'allowMainAdmin', "'/workspace/admin/login'", "'/api/workspace/admin/overview'"]) {
    assert.ok(workspace.includes(needle), `missing shared admin auth wiring: ${needle}`);
  }
  const server = readProjectFile('server.js');
  assert.ok(server.includes('adminJwtSecret: JWT_SECRET'));
  assert.ok(server.includes("res.cookie(WS_CSRF_COOKIE"));

  const projects = readProjectFile('workspace-projects.js');
  for (const route of [
    "'/api/workspace/admin/approvals'",
    "'/api/workspace/admin/review-queues'",
    "'/api/workspace/admin/payments'"
  ]) {
    assert.ok(projects.includes(route), `missing admin endpoint ${route}`);
  }
  for (const helper of ['function adminInvoiceOut', 'function buildAdminPaymentsData', 'function buildAdminReviewQueues']) {
    assert.ok(projects.includes(helper), `missing admin helper ${helper}`);
  }
  assert.ok(projects.includes('Void milestones cannot be marked paid. Restore the milestone first.'));
  assert.ok(projects.includes('payments_due_count: Number(dueMilestones?.n || 0) + Number(sentInvoices?.n || 0)'));
  assert.ok(projects.includes('review_queue_count: reviewQueueCount'));

  const sections = readProjectFile('public/js/workspace-admin-sections.js');
  for (const fn of ['function openPaymentDialog', 'function mountApprovals', 'function mountPayments']) {
    assert.ok(sections.includes(fn), `missing admin section ${fn}`);
  }
  assert.ok(sections.includes("section === 'approvals'"));
  assert.ok(sections.includes("section === 'payments' || section === 'billing'"));

  const admin = readProjectFile('public/js/workspace-admin.js');
  assert.ok(admin.includes("const SECTION_ALIASES = { billing: 'payments' }"));
  assert.ok(admin.includes('function canonicalSection'));
  assert.ok(admin.includes('canonicalSection(parts[0])'));
  assert.ok(admin.includes("route.section === 'payments' && String(location.hash || '').toLowerCase() === '#billing'"));
});
