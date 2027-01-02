import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOrderReceiptEmail,
  formatReceiptDate,
  formatReceiptMoney,
  receiptKindLabel,
  receiptPaymentMethod
} from '../order-receipt.js';
import {
  DEFAULT_MAILBOX,
  getSmtpSettings,
  isSmtpConfigured,
  sendResendMail,
  sendSmtpMail
} from '../mailer.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readProjectFile = (file) => readFileSync(path.join(PROJECT_ROOT, file), 'utf8');

const planOrder = {
  order_ref: 'NXT-PLAN-101',
  kind: 'plan',
  item_ref: 'pro',
  item_name: 'Pro Plan - Deposit',
  amount_cents: 14900,
  currency: 'USD',
  customer_name: 'Ada Lovelace',
  customer_email: 'ada@example.com',
  customer_whatsapp: '+44 7411 200927',
  status: 'paid',
  paid_at: '2026-01-02 10:20:30',
  cryptomus_order_id: '123456|flw-ref',
  milestone_key: 'deposit',
  plan_total_cents: 37500
};

const themeOrder = {
  order_ref: 'NXT-THEME-202',
  kind: 'theme',
  item_ref: 'technest-gadget',
  item_name: 'Technest Gadget Theme',
  amount_cents: 4900,
  currency: 'USD',
  customer_name: 'Grace Hopper',
  customer_email: 'grace@example.com',
  customer_whatsapp: '',
  status: 'paid',
  paid_at: '2026-01-03T09:05:00.000Z',
  cryptomus_order_id: '778899|flw-ref',
  download_token: 'theme-token-abc'
};

test('formats receipt money and dates across currencies', () => {
  assert.equal(formatReceiptMoney(14900, 'USD'), '$149.00');
  assert.match(formatReceiptMoney(250, 'XAF'), /250/);
  assert.doesNotMatch(formatReceiptMoney(250, 'XAF'), /2\.50/);
  assert.equal(formatReceiptMoney(500, 'JPY'), '¥500');
  assert.equal(formatReceiptDate('2026-01-02 10:20:30'), '2 Jan 2026, 10:20 UTC');
  assert.equal(formatReceiptDate('2026-01-03T09:05:00.000Z'), '3 Jan 2026, 09:05 UTC');
  assert.equal(formatReceiptDate(''), '');
});

test('labels receipt kinds and payment methods', () => {
  assert.equal(receiptKindLabel({ kind: 'theme' }), 'Store theme (digital download)');
  assert.equal(receiptKindLabel({ kind: 'plan' }), 'Launch package deposit');
  assert.equal(receiptKindLabel({ kind: 'plan_milestone' }), 'Project milestone payment');
  assert.equal(receiptKindLabel({ kind: 'dm' }), 'Custom order');
  assert.equal(receiptPaymentMethod({ amount_cents: 0, cryptomus_order_id: '' }), 'No payment required');
  assert.equal(receiptPaymentMethod({ amount_cents: 100, cryptomus_order_id: 'FREE' }), 'No payment required');
  assert.equal(receiptPaymentMethod({ amount_cents: 100, cryptomus_order_id: '123|abc' }), 'Flutterwave (card, bank transfer, USSD or wallet)');
  assert.equal(receiptPaymentMethod({ amount_cents: 100, cryptomus_order_id: 'MANUAL-ADMIN' }), 'Manual payment');
  assert.equal(receiptPaymentMethod({ amount_cents: 100, cryptomus_order_id: 'NXT-PLACEHOLDER', manual_payment: true }), 'Manual payment');
});

test('builds a full plan deposit receipt with billing, schedule and workspace details', () => {
  const receipt = buildOrderReceiptEmail(planOrder, {
    siteUrl: 'https://nexatechds.com/',
    logoUrl: 'https://nexatechds.com/icons/icon-512.png',
    whatsappNumber: '447411200927'
  });
  assert.equal(receipt.subject, 'Your receipt - Pro Plan - Deposit (NXT-PLAN-101)');
  assert.equal(receipt.kindLabel, 'Launch package deposit');
  assert.equal(receipt.amountText, '$149.00');
  assert.equal(receipt.dateText, '2 Jan 2026, 10:20 UTC');
  assert.equal(receipt.paymentMethod, 'Flutterwave (card, bank transfer, USSD or wallet)');
  assert.match(receipt.html, /Nexatech Dropshipping/);
  assert.match(receipt.html, /src="https:\/\/nexatechds\.com\/icons\/icon-512\.png"/);
  assert.match(receipt.html, /Hi Ada,/);
  assert.match(receipt.html, /\$149\.00/);
  assert.match(receipt.html, /Order reference[\s\S]*NXT-PLAN-101/);
  assert.match(receipt.html, /Date paid[\s\S]*2 Jan 2026, 10:20 UTC/);
  assert.match(receipt.html, /Payment method[\s\S]*Flutterwave/);
  assert.match(receipt.html, /Billed to[\s\S]*Ada Lovelace[\s\S]*ada@example\.com[\s\S]*\+44 7411 200927/);
  assert.match(receipt.html, /Package total \(USD\):[\s\S]*\$375\.00/);
  assert.match(receipt.html, /Open Client Workspace/);
  assert.match(receipt.html, /https:\/\/nexatechds\.com\/workspace/);
  assert.match(receipt.text, /Order reference: NXT-PLAN-101/);
  assert.match(receipt.text, /Total paid: \$149\.00/);
  assert.match(receipt.text, /Package total \(USD\): \$375\.00/);
  assert.match(receipt.text, /Open Client Workspace: https:\/\/nexatechds\.com\/workspace/);
  assert.match(receipt.text, /WhatsApp: https:\/\/wa\.me\/447411200927\?text=/);
});

test('theme receipts include the attached ZIP download and secure link', () => {
  const receipt = buildOrderReceiptEmail(themeOrder, {
    siteUrl: 'https://nexatechds.com',
    themeDownloadUrl: 'https://nexatechds.com/api/themes/technest-gadget/download?token=theme-token-abc',
    themeAttached: true,
    themeFileName: 'technest-gadget.zip'
  });
  assert.equal(receipt.subject, 'Your receipt and theme download - Technest Gadget Theme (NXT-THEME-202)');
  assert.equal(receipt.kindLabel, 'Store theme (digital download)');
  assert.match(receipt.html, /Store theme \(digital download\)/);
  assert.match(receipt.html, /Your theme package \(technest-gadget\.zip\) is attached to this email/);
  assert.match(receipt.html, /Download Theme \(\.zip\)/);
  assert.match(receipt.html, /href="https:\/\/nexatechds\.com\/api\/themes\/technest-gadget\/download\?token=theme-token-abc"/);
  assert.match(receipt.html, /Keep this email for your records/);
  assert.match(receipt.text, /YOUR THEME DOWNLOAD/);
  assert.match(receipt.text, /Download Theme \(\.zip\): https:\/\/nexatechds\.com\/api\/themes\/technest-gadget\/download\?token=theme-token-abc/);
  assert.equal(receipt.themeAttached, true);
  assert.equal(receipt.themeDownloadUrl, 'https://nexatechds.com/api/themes/technest-gadget/download?token=theme-token-abc');
});

test('large theme receipts fall back to a secure link and missing files say they are being prepared', () => {
  const linked = buildOrderReceiptEmail(themeOrder, {
    siteUrl: 'https://nexatechds.com',
    themeDownloadUrl: 'https://nexatechds.com/api/themes/technest-gadget/download?token=theme-token-abc',
    themeAttached: false,
    themeFileName: 'technest-gadget.zip'
  });
  assert.doesNotMatch(linked.html, /is attached to this email/);
  assert.match(linked.html, /secure download button/);
  assert.match(linked.html, /Download Theme \(\.zip\)/);

  const pending = buildOrderReceiptEmail({ ...themeOrder, download_token: '' }, { siteUrl: 'https://nexatechds.com' });
  assert.match(pending.html, /is being prepared/);
  assert.match(pending.text, /is being prepared/);
  assert.doesNotMatch(pending.html, /Download Theme \(\.zip\)/);
  assert.equal(pending.themeAttached, false);
});

test('free purchases still get a receipt with no-payment wording', () => {
  const receipt = buildOrderReceiptEmail({
    ...themeOrder,
    order_ref: 'NXT-FREE-303',
    amount_cents: 0,
    cryptomus_order_id: 'FREE',
    item_name: 'Starter Sample Theme'
  }, {
    siteUrl: 'https://nexatechds.com',
    themeDownloadUrl: 'https://nexatechds.com/api/themes/technest-gadget/download?token=free-token',
    themeAttached: false
  });
  assert.match(receipt.html, /No payment required/);
  assert.match(receipt.html, /No payment was required/);
  assert.match(receipt.html, /\$0\.00/);
  assert.match(receipt.text, /Your order for Starter Sample Theme is confirmed\. No payment was required\./);
  assert.match(receipt.html, /Download Theme \(\.zip\)/);
});

test('receipt escapes customer-controlled values and keeps links safe', () => {
  const receipt = buildOrderReceiptEmail({
    ...planOrder,
    item_name: 'Pro "Launch" <b>Plan</b>',
    customer_name: 'Ada <script>alert(1)</script>',
    customer_email: 'ada+<tag>@example.com',
    customer_whatsapp: '+44 7000 <b>000</b>'
  }, { siteUrl: 'https://nexatechds.com' });
  assert.doesNotMatch(receipt.html, /<script>/);
  assert.doesNotMatch(receipt.html, /<b>Plan<\/b>/);
  assert.match(receipt.html, /Ada &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(receipt.html, /Pro &quot;Launch&quot; &lt;b&gt;Plan&lt;\/b&gt;/);
  assert.match(receipt.html, /ada\+&lt;tag&gt;@example\.com/);
  assert.match(receipt.html, /\+44 7000 &lt;b&gt;000&lt;\/b&gt;/);
});

test('SMTP settings prefer the mailbox and default replies to it', () => {
  const env = {
    SMTP_HOST: 'mailserver.businessidentity.llc',
    SMTP_PORT: '465',
    SMTP_SECURE: 'true',
    SMTP_USER: DEFAULT_MAILBOX,
    SMTP_PASS: 'not-a-real-password',
    SMTP_FROM: DEFAULT_MAILBOX,
    SMTP_FROM_NAME: 'Nexatech Dropshipping'
  };
  const settings = getSmtpSettings(env);
  assert.equal(settings.configured, true);
  assert.equal(settings.fromEmail, DEFAULT_MAILBOX);
  assert.equal(settings.replyTo, DEFAULT_MAILBOX);
  assert.equal(settings.from, `Nexatech Dropshipping <${DEFAULT_MAILBOX}>`);
  assert.equal(settings.port, 465);
  assert.equal(settings.secure, true);
  assert.equal(isSmtpConfigured(env), true);
  assert.equal(isSmtpConfigured({ ...env, SMTP_PASS: '' }), false);
  const startTls = getSmtpSettings({ ...env, SMTP_PORT: '587', SMTP_SECURE: 'false' });
  assert.equal(startTls.port, 587);
  assert.equal(startTls.secure, false);
  assert.equal(getSmtpSettings({}).replyTo, DEFAULT_MAILBOX);
});

test('sendSmtpMail sends HTML, text, reply-to, BCC and attachments', async () => {
  const settings = getSmtpSettings({
    SMTP_HOST: 'mailserver.businessidentity.llc',
    SMTP_USER: DEFAULT_MAILBOX,
    SMTP_PASS: 'not-a-real-password',
    SMTP_FROM: DEFAULT_MAILBOX
  });
  let captured = null;
  const info = await sendSmtpMail({
    to: 'ada@example.com',
    subject: 'Your receipt',
    html: '<p>Receipt</p>',
    text: 'Receipt',
    fromName: 'Nexatech Dropshipping',
    replyTo: DEFAULT_MAILBOX,
    bcc: 'customer+abc@invite.trustpilot.com',
    attachments: [{ filename: 'technest-gadget.zip', content: Buffer.from('PK-test-zip'), contentType: 'application/zip' }]
  }, {
    env: {},
    settings,
    transport: {
      sendMail: async (message) => {
        captured = message;
        return { messageId: '<smtp-message-1>', accepted: ['ada@example.com'] };
      }
    }
  });
  assert.equal(info.provider, 'smtp');
  assert.equal(info.messageId, '<smtp-message-1>');
  assert.equal(captured.from, `Nexatech Dropshipping <${DEFAULT_MAILBOX}>`);
  assert.equal(captured.to, 'ada@example.com');
  assert.equal(captured.replyTo, DEFAULT_MAILBOX);
  assert.equal(captured.bcc, 'customer+abc@invite.trustpilot.com');
  assert.equal(captured.html, '<p>Receipt</p>');
  assert.equal(captured.text, 'Receipt');
  assert.equal(captured.attachments[0].filename, 'technest-gadget.zip');
  assert.equal(captured.attachments[0].contentType, 'application/zip');
  assert.equal(captured.attachments[0].content.toString(), 'PK-test-zip');
  await assert.rejects(
    () => sendSmtpMail({ to: 'ada@example.com', subject: 'x' }, { env: {}, settings: { ...settings, configured: false } }),
    /SMTP is not configured/
  );
});

test('sendResendMail keeps mailbox sender and supports attachments and BCC', async () => {
  let captured = null;
  const info = await sendResendMail({
    to: 'ada@example.com',
    subject: 'Your receipt',
    html: '<p>Receipt</p>',
    text: 'Receipt',
    bcc: 'customer+abc@invite.trustpilot.com',
    attachments: [{ filename: 'technest-gadget.zip', content: Buffer.from('PK-test-zip'), contentType: 'application/zip' }]
  }, {
    env: { RESEND_API_KEY: 're_test_key' },
    fetchImpl: async (url, init) => {
      captured = { url, headers: init.headers, body: JSON.parse(init.body) };
      return { ok: true, json: async () => ({ id: 'email_123' }) };
    }
  });
  assert.equal(info.provider, 'resend');
  assert.equal(info.messageId, 'email_123');
  assert.equal(captured.url, 'https://api.resend.com/emails');
  assert.equal(captured.headers.Authorization, 'Bearer re_test_key');
  assert.equal(captured.body.from, `Nexatech Dropshipping <${DEFAULT_MAILBOX}>`);
  assert.deepEqual(captured.body.to, ['ada@example.com']);
  assert.deepEqual(captured.body.bcc, ['customer+abc@invite.trustpilot.com']);
  assert.equal(captured.body.reply_to, DEFAULT_MAILBOX);
  assert.equal(captured.body.attachments[0].filename, 'technest-gadget.zip');
  assert.equal(captured.body.attachments[0].content_type, 'application/zip');
  assert.equal(Buffer.from(captured.body.attachments[0].content, 'base64').toString(), 'PK-test-zip');
  await assert.rejects(() => sendResendMail({ to: 'ada@example.com', subject: 'x' }, { env: {} }), /RESEND_API_KEY/);
});

test('receipt and theme delivery are wired through paid orders and all paid routes', () => {
  const server = readProjectFile('server.js');
  const workspace = readProjectFile('workspace.js');
  const pkg = JSON.parse(readProjectFile('package.json'));

  assert.ok(pkg.dependencies.nodemailer);
  assert.ok(server.includes("import { buildOrderReceiptEmail } from './order-receipt.js'"));
  assert.ok(server.includes("import { DEFAULT_MAILBOX, getSmtpSettings, isSmtpConfigured, sendResendMail, sendSmtpMail } from './mailer.js'"));
  assert.ok(server.includes('async function prepareThemeReceiptDelivery'));
  assert.ok(server.includes('async function readThemeZipForEmail'));
  assert.ok(server.includes('const THEME_EMAIL_ATTACHMENT_LIMIT = 15 * 1024 * 1024'));
  assert.ok(server.includes('if(delivery.themeAttachment) mail.attachments = [delivery.themeAttachment]'));
  assert.ok(server.includes('replyTo: DEFAULT_MAILBOX'));
  assert.ok(server.includes('via: \'transactional\''));
  assert.ok(server.includes('if(via === \'transactional\') return await sendTransactionalMail'));
  assert.ok(server.includes('await sendSmtpMail(message, { env, settings: smtp });'));
  assert.ok(server.includes('await sendResendMail({'));
  assert.ok(server.includes('attachments: message.attachments'));
  assert.ok(server.includes('if(delivery.themeAttachment)'));
  assert.ok(server.includes("WHERE order_ref=? AND status<>'paid'"));
  assert.ok(server.includes('sendOrderConfirmationEmail(updatedOrder).catch'));
  assert.ok(!server.includes("skipped:'free order'"));
  assert.ok(server.includes('Content-Type: multipart/mixed; boundary='));
  assert.ok(server.includes('Content-Disposition: attachment; filename='));
  assert.ok(server.includes("if(bcc) raw += `Bcc: ${mailHeaderValue(bcc)}\\r\\n`;"));
  assert.ok(server.includes('db.prepare(\'SELECT * FROM themes WHERE slug=?\').get(slug)'));
  assert.ok(server.includes('const order = await db.prepare("SELECT id FROM orders WHERE kind=\'theme\' AND item_ref IN (?,?) AND download_token=? AND status=\'paid\'").get(slug, requestedSlug, token);'));

  const directPaidUpdates = server.match(/UPDATE orders SET status='paid'/g) || [];
  assert.equal(directPaidUpdates.length, 1);
  const manualCalls = server.match(/await markOrderPaid\(ex\.order_ref, ex\.cryptomus_order_id \|\| 'MANUAL-(?:ADMIN|DM)', \{ manual: true \}\)/g) || [];
  assert.equal(manualCalls.length, 4);

  assert.ok(workspace.includes("import { DEFAULT_MAILBOX, isSmtpConfigured, sendSmtpMail } from './mailer.js'"));
  assert.ok(workspace.includes('if(isSmtpConfigured(env))'));
  assert.ok(workspace.includes('await sendSmtpMail({ to, subject, html, text, fromName: brandName, replyTo }, { env });'));
  assert.ok(workspace.includes("provider = 'smtp'"));
  assert.ok(workspace.includes('reply_to: replyTo'));
  assert.ok(workspace.includes('replyTo });'));
});
