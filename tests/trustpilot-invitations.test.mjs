import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildTrustpilotServiceInvitation,
  sendTrustpilotServiceInvitation
} from '../public/js/trustpilot-invite.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readProjectFile(file) {
  return readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
}

const paidServiceOrder = {
  status: 'paid',
  kind: 'plan',
  amount_cents: 149900,
  order_ref: 'NXT-TEST-123',
  email: 'ada@example.com',
  name: 'Ada Lovelace'
};

test('builds service review invitation for paid service orders', () => {
  assert.deepEqual(buildTrustpilotServiceInvitation(paidServiceOrder), {
    recipientEmail: 'ada@example.com',
    referenceId: 'NXT-TEST-123',
    source: 'InvitationScript',
    recipientName: 'Ada Lovelace'
  });
  assert.equal(buildTrustpilotServiceInvitation({ ...paidServiceOrder, kind: 'offer' }).recipientEmail, 'ada@example.com');
  assert.equal(buildTrustpilotServiceInvitation({ ...paidServiceOrder, kind: 'dm' }).referenceId, 'NXT-TEST-123');
});

test('skips unpaid, theme, free, and incomplete orders', () => {
  for (const order of [
    { ...paidServiceOrder, status: 'pending' },
    { ...paidServiceOrder, kind: 'theme' },
    { ...paidServiceOrder, amount_cents: 0 },
    { ...paidServiceOrder, email: '' },
    { ...paidServiceOrder, order_ref: '' },
    null
  ]) {
    assert.equal(buildTrustpilotServiceInvitation(order), null);
  }
});

test('sends once per order and uses InvitationScript source', async () => {
  const calls = [];
  const values = new Map();
  const claims = [];
  const storage = {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value))
  };
  const claim = async ref => {
    claims.push(ref);
    return { allowed: !values.has('server:' + ref), invitation: null };
  };
  const tp = (...args) => calls.push(args);
  assert.equal(await sendTrustpilotServiceInvitation(paidServiceOrder, { tp, storage, claim }), true);
  assert.equal(await sendTrustpilotServiceInvitation(paidServiceOrder, { tp, storage, claim }), false);
  assert.deepEqual(claims, ['NXT-TEST-123']);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['createInvitation', {
    recipientEmail: 'ada@example.com',
    referenceId: 'NXT-TEST-123',
    source: 'InvitationScript',
    recipientName: 'Ada Lovelace'
  }]);
  assert.equal(storage.getItem('nx_trustpilot_invited:NXT-TEST-123'), '1');
});

test('skips when the server already claimed the invitation email', async () => {
  let claimCalls = 0;
  let tpCalls = 0;
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  const result = await sendTrustpilotServiceInvitation(paidServiceOrder, {
    tp: () => { tpCalls++; },
    storage,
    claim: async () => { claimCalls++; return { allowed: false, reason: 'already_invited' }; }
  });
  assert.equal(result, false);
  assert.equal(claimCalls, 1);
  assert.equal(tpCalls, 0);
});

test('releases the server claim when Trustpilot throws', async () => {
  const released = [];
  let tpCalls = 0;
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  const result = await sendTrustpilotServiceInvitation(paidServiceOrder, {
    tp: () => { tpCalls++; throw new Error('script blocked'); },
    storage,
    claim: async () => ({ allowed: true, invitation: null }),
    release: async ref => { released.push(ref); }
  });
  assert.equal(result, false);
  assert.equal(tpCalls, 1);
  assert.deepEqual(released, ['NXT-TEST-123']);
  assert.equal(values.size, 0);
});

test('does not call Trustpilot or claim when the loader is unavailable', async () => {
  let claimCalls = 0;
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  const result = await sendTrustpilotServiceInvitation(paidServiceOrder, {
    tp: null,
    storage,
    claim: async () => { claimCalls++; return { allowed: true }; }
  });
  assert.equal(result, false);
  assert.equal(claimCalls, 0);
  assert.equal(values.size, 0);
});

test('checkout wiring injects Trustpilot and exposes name and amount for invitations', () => {
  const server = readProjectFile('server.js');
  assert.ok(server.includes('publicPage || /^checkout\\.html$/i.test(file)'));
  assert.match(server, /customer_email,customer_name,created_at,paid_at FROM orders/);
  assert.match(server, /name: o\.customer_name \|\| ''/);
  assert.match(server, /amount_cents: o\.amount_cents/);

  const checkout = readProjectFile('public/js/checkout.js');
  assert.match(checkout, /from '\.\/trustpilot-invite\.js\?v=2'/);
  assert.match(checkout, /show\('co-success-view'\);\s*\n\s*sendTrustpilotServiceInvitation\(o\)\.catch\(\(\) => \{\}\);/);
});

test('BCC automation dedupes invitations and uses the real brand and logo', () => {
  const server = readProjectFile('server.js');
  assert.ok(server.includes("nexatechds.com+10dbeb6c97@invite.trustpilot.com"));
  assert.ok(server.includes("const BRAND_NAME = 'Nexatech Dropshipping'"));
  assert.ok(server.includes("const EMAIL_LOGO_URL = SITE_URL + '/icons/icon-512.png'"));
  assert.ok(server.includes('CREATE TABLE IF NOT EXISTS trustpilot_invitations'));
  assert.ok(server.includes('email TEXT UNIQUE NOT NULL'));
  assert.ok(server.includes('async function claimTrustpilotInvitation'));
  assert.ok(server.includes('async function releaseTrustpilotInvitation'));
  assert.ok(server.includes('async function sendGmailWithTrustpilotBcc'));
  assert.ok(server.includes('if(bcc) raw += `Bcc: ${mailHeaderValue(bcc)}\\r\\n`;'));
  assert.ok(server.includes("app.post('/api/checkout/order/:ref/trustpilot-invitation'"));
  assert.ok(server.includes("trustpilotSource: 'followup'"));
  assert.ok(server.includes("trustpilotSource: 'campaign'"));
  assert.ok(server.includes("trustpilotSource: 'personal_email'"));
  assert.ok(server.includes("trustpilotSource:'gmail_ai_reply'"));
  assert.ok(server.includes("trustpilotSource: 'order_confirmation'"));
  assert.ok(server.includes('async function sendOrderConfirmationEmail'));
  assert.ok(server.includes('src="${EMAIL_LOGO_URL}"'));
});
