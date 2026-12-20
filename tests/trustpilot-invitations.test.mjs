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

test('sends once per order and uses InvitationScript source', () => {
  const calls = [];
  const values = new Map();
  const storage = {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value))
  };
  const tp = (...args) => calls.push(args);
  assert.equal(sendTrustpilotServiceInvitation(paidServiceOrder, { tp, storage }), true);
  assert.equal(sendTrustpilotServiceInvitation(paidServiceOrder, { tp, storage }), false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['createInvitation', {
    recipientEmail: 'ada@example.com',
    referenceId: 'NXT-TEST-123',
    source: 'InvitationScript',
    recipientName: 'Ada Lovelace'
  }]);
  assert.equal(storage.getItem('nx_trustpilot_invited:NXT-TEST-123'), '1');
});

test('does not call Trustpilot when the loader is unavailable', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  assert.equal(sendTrustpilotServiceInvitation(paidServiceOrder, { tp: null, storage }), false);
  assert.equal(values.size, 0);
});

test('checkout wiring injects Trustpilot and exposes name and amount for invitations', () => {
  const server = readProjectFile('server.js');
  assert.ok(server.includes('publicPage || /^checkout\\.html$/i.test(file)'));
  assert.match(server, /customer_email,customer_name,created_at,paid_at FROM orders/);
  assert.match(server, /name: o\.customer_name \|\| ''/);
  assert.match(server, /amount_cents: o\.amount_cents/);

  const checkout = readProjectFile('public/js/checkout.js');
  assert.match(checkout, /from '\.\/trustpilot-invite\.js'/);
  assert.match(checkout, /show\('co-success-view'\);\s*\n\s*try \{ sendTrustpilotServiceInvitation\(o\); \} catch \{\}/);
});
