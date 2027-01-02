const ZERO_DECIMAL_CURRENCIES = new Set(['XAF', 'XOF', 'RWF', 'UGX', 'GNF', 'JPY']);
const DEFAULT_SITE_URL = 'https://nexatechds.com';

function escapeHtml(value){
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[char]));
}

function oneLine(value, max = 160){
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function formatReceiptMoney(cents, currency = 'USD'){
  const code = String(currency || 'USD').toUpperCase();
  const divisor = ZERO_DECIMAL_CURRENCIES.has(code) ? 1 : 100;
  const amount = (Number(cents) || 0) / divisor;
  try{
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(amount);
  }catch{
    return code + ' ' + amount.toFixed(ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2);
  }
}

export function formatReceiptDate(value){
  let date = null;
  if(value instanceof Date){
    date = value;
  }else{
    const raw = String(value || '').trim();
    if(!raw) return '';
    if(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?$/.test(raw)){
      date = new Date(raw.replace(' ', 'T') + 'Z');
    }else if(/^\d{4}-\d{2}-\d{2}$/.test(raw)){
      date = new Date(raw + 'T00:00:00Z');
    }else{
      date = new Date(raw);
    }
  }
  if(!date || Number.isNaN(date.getTime())) return String(value || '');
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC'
  }).format(date) + ' UTC';
}

export function receiptKindLabel(order = {}){
  const kind = String(order.kind || '').toLowerCase();
  if(kind === 'theme') return 'Store theme (digital download)';
  if(kind === 'plan') return 'Launch package deposit';
  if(kind === 'plan_milestone') return 'Project milestone payment';
  if(kind === 'offer') return 'Custom offer';
  if(kind === 'dm') return 'Custom order';
  return kind ? kind.replace(/_/g, ' ') : 'Order';
}

export function receiptPaymentMethod(order = {}){
  const amount = Number(order.amount_cents) || 0;
  const reference = String(order.cryptomus_order_id || '').trim();
  if(amount <= 0 || reference === 'FREE') return 'No payment required';
  if(order.manual_payment || /^MANUAL/i.test(reference)) return 'Manual payment';
  if(reference) return 'Flutterwave (card, bank transfer, USSD or wallet)';
  return 'Online payment';
}

export function buildOrderReceiptEmail(order = {}, options = {}){
  const brandName = String(options.brandName || 'Nexatech Dropshipping').trim();
  const siteUrl = String(options.siteUrl || DEFAULT_SITE_URL).trim().replace(/\/+$/, '') || DEFAULT_SITE_URL;
  let siteHost = 'nexatechds.com';
  try{ siteHost = new URL(siteUrl).host || siteHost; }catch{}
  const supportEmail = String(options.supportEmail || 'support@nexatechds.com').trim();
  const logoUrl = String(options.logoUrl || '').trim();
  const ref = String(order.order_ref || '').trim();
  const itemName = oneLine(order.item_name || 'Your order', 120);
  const itemRef = oneLine(order.item_ref || '', 120);
  const kind = String(order.kind || '').toLowerCase();
  const kindLabel = receiptKindLabel(order);
  const customerName = oneLine(order.customer_name || '', 120);
  const customerEmail = oneLine(order.customer_email || '', 160);
  const customerWhatsapp = oneLine(order.customer_whatsapp || '', 60);
  const firstName = customerName ? customerName.split(/\s+/)[0] : 'there';
  const currency = String(order.currency || 'USD').toUpperCase();
  const amountCents = Number(order.amount_cents) || 0;
  const amountText = formatReceiptMoney(amountCents, currency);
  const planTotalCents = Number(order.plan_total_cents) || 0;
  const planTotalText = planTotalCents > 0 ? formatReceiptMoney(planTotalCents, 'USD') : '';
  const dateText = formatReceiptDate(order.paid_at || order.created_at || new Date());
  const paymentMethod = receiptPaymentMethod(order);
  const isTheme = kind === 'theme';
  const themeDownloadUrl = isTheme ? String(options.themeDownloadUrl || '').trim() : '';
  const themeAttached = isTheme && !!options.themeAttached;
  const themeFileName = isTheme ? oneLine(options.themeFileName || '', 140) : '';
  const planWorkspace = kind === 'plan' && String(order.milestone_key || '') === 'deposit';
  const workspaceUrl = planWorkspace
    ? siteUrl + '/workspace'
    : kind === 'plan_milestone'
      ? siteUrl + '/workspace#payments'
      : kind === 'dm'
        ? siteUrl + '/workspace/messages'
        : '';
  const workspaceLabel = kind === 'plan_milestone' ? 'Open Payments in Workspace' : kind === 'dm' ? 'Open Messages' : 'Open Client Workspace';
  const waDigits = String(options.whatsappNumber || '447411200927').replace(/\D/g, '');
  const waUrl = waDigits
    ? 'https://wa.me/' + waDigits + '?text=' + encodeURIComponent(`Hi ${brandName}, I need help with order ${ref || 'my order'}`)
    : '';
  const subject = isTheme
    ? `Your receipt and theme download - ${itemName} (${ref})`
    : `Your receipt - ${itemName} (${ref})`;

  let themeSectionHtml = '';
  let themeSectionText = '';
  if(isTheme){
    const attachedText = themeFileName ? ` (${themeFileName})` : '';
    const themeMessage = themeAttached
      ? `Your theme package${attachedText} is attached to this email.${themeDownloadUrl ? ' You can also download it using the secure button below.' : ''}`
      : themeDownloadUrl
        ? 'Your theme package is ready. Use the secure download button below to download the ZIP file.'
        : 'Your theme package is being prepared. Our team will send it to this email shortly.';
    themeSectionHtml = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;border:1px solid #F1D5D8;background:#FFF7F8;border-radius:12px">
        <tr><td style="padding:18px 20px">
          <div style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#C8323E">Your theme download</div>
          <div style="font-size:15px;font-weight:800;color:#0F183D;margin-top:6px">${escapeHtml(itemName)}</div>
          <p style="margin:8px 0 0;color:#334155;font-size:14px;line-height:1.6">${escapeHtml(themeMessage)}</p>
          ${themeDownloadUrl ? `<p style="margin:16px 0 0"><a href="${escapeHtml(themeDownloadUrl)}" style="display:inline-block;background:#C8323E;color:#ffffff;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:999px">Download Theme (.zip)</a></p>` : ''}
          ${themeAttached || themeDownloadUrl ? '<p style="margin:12px 0 0;color:#64748B;font-size:12px;line-height:1.5">This download is unique to this order. Keep this email for your records.</p>' : ''}
        </td></tr>
      </table>`;
    themeSectionText = [
      'YOUR THEME DOWNLOAD',
      themeMessage,
      themeDownloadUrl ? `Download Theme (.zip): ${themeDownloadUrl}` : '',
      themeAttached || themeDownloadUrl ? 'This download is unique to this order. Keep this email for your records.' : ''
    ].filter(Boolean).join('\n');
  }else if(workspaceUrl){
    themeSectionHtml = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;border:1px solid #E2E8F0;background:#F8FAFC;border-radius:12px">
        <tr><td style="padding:18px 20px">
          <div style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#0F183D">Your next step</div>
          <p style="margin:8px 0 0;color:#334155;font-size:14px;line-height:1.6">${kind === 'plan'
            ? 'Your payment is confirmed. Open your Client Workspace to see your project, payment schedule and next steps.'
            : kind === 'plan_milestone'
              ? 'Your milestone payment is confirmed. Open Payments in your Client Workspace to see your updated balance.'
              : 'Your custom order is confirmed. Open your Messages in the Client Workspace for updates from our team.'}</p>
          <p style="margin:16px 0 0"><a href="${escapeHtml(workspaceUrl)}" style="display:inline-block;background:#0F183D;color:#ffffff;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:999px">${escapeHtml(workspaceLabel)}</a></p>
        </td></tr>
      </table>`;
    themeSectionText = `YOUR NEXT STEP\n${workspaceLabel}: ${workspaceUrl}`;
  }

  const logoHtml = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" width="56" height="56" alt="${escapeHtml(brandName)}" style="display:block;margin:0 auto;border-radius:12px;background:#ffffff;object-fit:contain">`
    : '';
  const metaRow = (label, value, last = false) => `
    <tr>
      <td style="padding:9px 0;border-bottom:${last ? 'none' : '1px solid #EEF2F7'};color:#64748B;font-size:13px">${escapeHtml(label)}</td>
      <td align="right" style="padding:9px 0;border-bottom:${last ? 'none' : '1px solid #EEF2F7'};color:#0F183D;font-size:13px;font-weight:700">${value}</td>
    </tr>`;
  const billedLines = [
    customerName ? escapeHtml(customerName) : '',
    customerEmail ? escapeHtml(customerEmail) : '',
    customerWhatsapp ? escapeHtml(customerWhatsapp) : ''
  ].filter(Boolean).join('<br>');
  const planNoteHtml = planTotalCents > 0 && kind === 'plan'
    ? `<p style="margin:12px 0 0;color:#475569;font-size:12px;line-height:1.55"><b>Package total (USD):</b> ${escapeHtml(planTotalText)}. This receipt covers the deposit paid today; remaining milestones are visible in your Client Workspace.</p>`
    : '';
  const greetingLine = amountCents > 0
    ? `We have received your payment of <b>${escapeHtml(amountText)}</b> for <b>${escapeHtml(itemName)}</b>.`
    : `Your order for <b>${escapeHtml(itemName)}</b> is confirmed. No payment was required.`;
  const greetingText = amountCents > 0
    ? `We have received your payment of ${amountText} for ${itemName}.`
    : `Your order for ${itemName} is confirmed. No payment was required.`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:Inter,Arial,Helvetica,sans-serif;color:#0B1220">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">Receipt ${escapeHtml(ref)} - ${escapeHtml(amountText)} paid for ${escapeHtml(itemName)}.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F5F9">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid #E2E8F0;border-radius:16px">
        <tr><td style="background:#0F183D;border-radius:16px 16px 0 0;padding:22px 24px;text-align:center">
          ${logoHtml}
          <div style="color:#ffffff;font-weight:900;font-size:16px;margin-top:10px">${escapeHtml(brandName)}</div>
          <div style="color:#CBD5E1;font-size:12px;margin-top:4px;letter-spacing:.06em;text-transform:uppercase">Payment receipt</div>
        </td></tr>
        <tr><td style="padding:26px 24px;line-height:1.65;font-size:14px;color:#0B1220">
          <p style="margin:0 0 12px">Hi ${escapeHtml(firstName)},</p>
          <p style="margin:0 0 12px">${greetingLine} This email is your receipt.</p>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;border:1px solid #E2E8F0;border-radius:12px;background:#F8FAFC">
            <tr><td style="padding:16px 18px">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                ${metaRow('Order reference', escapeHtml(ref || '-'))}
                ${metaRow('Date paid', escapeHtml(dateText || '-'))}
                ${metaRow('Payment status', '<span style="display:inline-block;background:#DCFCE7;color:#166534;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase">Paid</span>')}
                ${metaRow('Payment method', escapeHtml(paymentMethod), true)}
              </table>
            </td></tr>
          </table>

          <h3 style="margin:24px 0 10px;font-size:15px;color:#0F183D">Receipt details</h3>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E2E8F0;border-radius:12px;overflow:hidden">
            <tr style="background:#F8FAFC">
              <th align="left" style="padding:10px 14px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#64748B;font-weight:800">Description</th>
              <th align="center" style="padding:10px 8px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#64748B;font-weight:800">Qty</th>
              <th align="right" style="padding:10px 14px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#64748B;font-weight:800">Amount</th>
            </tr>
            <tr>
              <td style="padding:14px;border-top:1px solid #E2E8F0">
                <div style="font-weight:800;color:#0F183D">${escapeHtml(itemName)}</div>
                <div style="color:#64748B;font-size:12px;margin-top:3px">${escapeHtml(kindLabel)}</div>
                ${itemRef ? `<div style="color:#94A3B8;font-size:11px;margin-top:2px">Item reference: ${escapeHtml(itemRef)}</div>` : ''}
              </td>
              <td align="center" style="padding:14px 8px;border-top:1px solid #E2E8F0;color:#334155">1</td>
              <td align="right" style="padding:14px;border-top:1px solid #E2E8F0;color:#0F183D;white-space:nowrap">${escapeHtml(amountText)}</td>
            </tr>
            <tr>
              <td colspan="2" align="right" style="padding:11px 14px;border-top:1px solid #E2E8F0;color:#64748B;font-size:13px">Subtotal</td>
              <td align="right" style="padding:11px 14px;border-top:1px solid #E2E8F0;color:#334155;white-space:nowrap">${escapeHtml(amountText)}</td>
            </tr>
            <tr>
              <td colspan="2" align="right" style="padding:12px 14px;border-top:1px solid #E2E8F0;color:#0F183D;font-weight:800">Total paid</td>
              <td align="right" style="padding:12px 14px;border-top:1px solid #E2E8F0;color:#0F183D;font-weight:800;white-space:nowrap">${escapeHtml(amountText)}</td>
            </tr>
          </table>
          ${planNoteHtml}

          <h3 style="margin:24px 0 8px;font-size:15px;color:#0F183D">Billed to</h3>
          <p style="margin:0;color:#334155;line-height:1.6">${billedLines || '-'}</p>

          ${themeSectionHtml}

          <p style="margin:22px 0 0;color:#475569;font-size:13px;line-height:1.6">Need help with this order? Reply to this email or contact <a href="mailto:${escapeHtml(supportEmail)}" style="color:#C8323E;font-weight:700">${escapeHtml(supportEmail)}</a>${waUrl ? ` or <a href="${escapeHtml(waUrl)}" style="color:#C8323E;font-weight:700">message us on WhatsApp</a>` : ''}.</p>
        </td></tr>
        <tr><td style="padding:16px 24px;border-top:1px solid #E2E8F0;background:#F8FAFC;border-radius:0 0 16px 16px;text-align:center;color:#64748B;font-size:11px;line-height:1.7">
          ${escapeHtml(brandName)} &middot; ${escapeHtml(siteHost)}<br>
          <a href="mailto:${escapeHtml(supportEmail)}" style="color:#64748B">${escapeHtml(supportEmail)}</a><br>
          This receipt was sent to ${escapeHtml(customerEmail || 'the email on this order')} because an order was paid on ${escapeHtml(siteHost)}.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const textLines = [
    `${brandName} - Payment receipt`,
    '',
    `Hi ${firstName},`,
    '',
    `${greetingText} This email is your receipt.`,
    '',
    'RECEIPT DETAILS',
    `Order reference: ${ref || '-'}`,
    `Date paid: ${dateText || '-'}`,
    'Payment status: Paid',
    `Payment method: ${paymentMethod}`,
    '',
    'ITEM',
    `Description: ${itemName}`,
    `Type: ${kindLabel}`,
    itemRef ? `Item reference: ${itemRef}` : '',
    'Quantity: 1',
    `Amount: ${amountText}`,
    `Total paid: ${amountText}`,
    planTotalCents > 0 && kind === 'plan' ? `Package total (USD): ${planTotalText}` : '',
    '',
    'BILLED TO',
    customerName || '-',
    customerEmail || '-',
    customerWhatsapp || '',
    '',
    themeSectionText,
    '',
    `Need help with this order? Reply to this email or contact ${supportEmail}${waUrl ? ' or WhatsApp: ' + waUrl : ''}.`,
    '',
    brandName,
    siteUrl
  ].filter(line => line !== '');
  const text = textLines.join('\n');

  return { subject, html, text, kindLabel, amountText, dateText, paymentMethod, themeDownloadUrl, themeAttached };
}
