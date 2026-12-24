import { setButtonLoading } from './workspace-common.js';
import { esc, money, dateTime, badge, copyText, emptyCard, imageUrl } from './workspace-view-shared.js';

function head(meta) {
  return `<div class="ws-view-head"><span class="ws-eyebrow">Client Workspace</span><h2>${esc(meta.label)}</h2><p>${esc(meta.description)}</p></div>`;
}

function metaRows(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const entries = Object.entries(meta).filter(([k, v]) => !['offer_id', 'attachments'].includes(k) && v != null && v !== '' && typeof v !== 'object').slice(0, 8);
  if (!entries.length) return '';
  return `<dl class="ws-details ws-approval-meta">${entries.map(([k, v]) => `<div><dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl>`;
}

export function approvalCard(a, ctx) {
  const p = ctx.data.project || {};
  const pending = a.status === 'pending';
  const preview = imageUrl(a.preview_url);
  const atLimit = Number(p.revisions_used) >= Number(p.revision_limit);
  const kindKey = String(a.kind || 'product').toLowerCase();
  const kindText = { niche: 'Niche', product: 'Products', products: 'Products', design: 'Design', designs: 'Design', document: 'Document', documents: 'Document' }[kindKey] || 'Review';
  return `<article class="ws-card ws-approval-card" data-approval-id="${a.id}">
    <div class="ws-approval-top"><div class="ws-badge-row">${badge(kindKey, kindText)}${badge(a.status, a.status.replace(/_/g, ' '))}</div><time>${esc(dateTime(a.created_at))}</time></div>
    <h3>${esc(a.title)}</h3>
    ${a.description ? `<p class="ws-preline">${esc(a.description)}</p>` : ''}
    ${metaRows(a.meta)}
    ${preview ? `<a class="ws-preview-link" href="${esc(preview)}" target="_blank" rel="noopener">Open preview <span aria-hidden="true">&rarr;</span></a>` : ''}
    ${a.admin_response ? `<div class="ws-admin-note"><b>Note from Nexatech</b><p>${esc(a.admin_response)}</p></div>` : ''}
    ${a.client_comment ? `<div class="ws-client-note"><b>Your comment</b><p>${esc(a.client_comment)}</p></div>` : ''}
    ${a.decided_at ? `<small class="ws-muted">Decided ${esc(dateTime(a.decided_at))}</small>` : ''}
    ${pending ? `<div class="ws-approval-actions">
      <label class="ws-field"><span>Comment ${atLimit ? '(required for rejection or changes)' : '(optional for approval)'}</span><textarea rows="2" maxlength="1500" placeholder="Share feedback or notes for the team..." data-approval-comment></textarea></label>
      <div class="ws-card-actions">
        <button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-decision="approved">Approve</button>
        <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-decision="changes_requested" ${atLimit ? 'disabled title="Revision limit reached"' : ''}>Request changes</button>
        <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-decision="rejected" ${atLimit ? 'disabled title="Revision limit reached"' : ''}>Reject</button>
      </div>
      ${atLimit ? '<small class="ws-muted">You have used all included revision rounds. Message the team if you need another review.</small>' : ''}
    </div>` : ''}
  </article>`;
}

function renderApprovals(ctx) {
  const p = ctx.data.project || {};
  const items = ctx.data.approvals || [];
  const pending = items.filter((a) => a.status === 'pending').length;
  const used = Number(p.revisions_used) || 0;
  const limit = Number(p.revision_limit) || 0;
  const group = (kind) => items.filter((a) => (a.kind === 'design' ? 'design' : 'product') === kind);
  const panel = (kind) => {
    const list = group(kind);
    return `<div class="ws-approval-panel" data-approval-panel="${kind}" ${kind === 'design' ? 'hidden' : ''}>${list.length ? list.map((a) => approvalCard(a, ctx)).join('') : emptyCard(ctx.iconSvg, kind === 'design' ? 'files' : 'approvals', kind === 'design' ? 'No design previews yet' : 'No product picks yet', 'Items ready for your review will appear in this tab.')}</div>`;
  };
  return `${head(ctx.meta)}
  <section class="ws-card ws-approval-summary">
    <div><span class="ws-card-tag">Your review queue</span><h3>${pending} item${pending === 1 ? '' : 's'} waiting for a decision</h3><p>Approve what you love. Use Request changes for tweaks, or Reject if it is not right. Comments help the team get the next version right.</p></div>
    <div class="ws-revision-box"><span class="ws-badge ${used >= limit && limit > 0 ? 'ws-badge-warn' : ''}">${used} of ${limit} revision rounds used</span><small>Revisions apply to requests for changes.</small></div>
  </section>
  <div class="ws-tabs" role="tablist" aria-label="Approval types">
    <button type="button" class="ws-tab is-active" role="tab" aria-selected="true" data-approval-tab="product">Products (${group('product').length})</button>
    <button type="button" class="ws-tab" role="tab" aria-selected="false" data-approval-tab="design">Designs (${group('design').length})</button>
  </div>
  ${panel('product')}${panel('design')}`;
}

function renderBilling(ctx) {
  const p = ctx.data.project || {};
  const s = ctx.data.summary || {};
  const invoices = ctx.data.invoices || [];
  const currency = p.currency || 'USD';
  return `${head(ctx.meta)}
  <div class="ws-stats ws-stats-3">
    <div class="ws-stat"><span>Package total</span><b>${esc(money(s.total_cents, currency))}</b><small>${esc(p.package_name || 'Package not confirmed')}</small></div>
    <div class="ws-stat"><span>Paid to date</span><b>${esc(money(s.paid_cents, currency))}</b><small>Recorded payments</small></div>
    <div class="ws-stat"><span>Balance due</span><b>${esc(money(s.balance_cents, currency))}</b><small>${s.balance_cents > 0 ? 'Check the invoices below' : 'Nothing outstanding'}</small></div>
  </div>
  <section class="ws-card">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Invoices</span><h3>Payments and receipts</h3></div></div>
    ${invoices.length ? `<div class="ws-invoice-list">${invoices.map((inv) => `<div class="ws-invoice-row">
      <div class="ws-invoice-main"><div class="ws-badge-row"><b>${esc(inv.number)}</b>${badge(inv.status, inv.status)}</div><p>${esc(inv.description || 'Client Workspace services')}</p><small>${inv.issued_at ? `Issued ${esc(dateTime(inv.issued_at))}` : ''}${inv.due_date ? ` &middot; Due ${esc(dateTime(inv.due_date).split(',')[0])}` : ''}${inv.paid_at ? ` &middot; Paid ${esc(dateTime(inv.paid_at))}` : ''}${inv.payment_method ? ` &middot; ${esc(inv.payment_method)}` : ''}</small>${inv.notes ? `<small>${esc(inv.notes)}</small>` : ''}</div>
      <div class="ws-invoice-side"><b>${esc(money(inv.amount_cents, inv.currency || currency))}</b>${inv.status === 'void' || inv.status === 'draft' ? '' : `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(inv.pdf_url)}" target="_blank" rel="noopener">Download PDF</a>`}</div>
    </div>`).join('')}</div>` : emptyCard(ctx.iconSvg, 'billing', 'No invoices yet', 'Invoices and receipts will appear here once your package and payments are confirmed.')}
  </section>
  <section class="ws-card ws-card-soft"><span class="ws-card-tag">Payment questions</span><h3>Need a receipt or payment plan?</h3><p>Message the team in Messages or email <a href="mailto:${esc(ctx.data.settings?.support_email || 'support@nexatechds.com')}">${esc(ctx.data.settings?.support_email || 'support@nexatechds.com')}</a> and we will help.</p></section>`;
}

function renderContract(ctx) {
  const c = ctx.data.contract;
  const signed = c && c.status === 'signed';
  const sent = c && (c.status === 'sent' || c.status === 'signed' || c.signed_at);
  if (!c || !sent) {
    return `${head(ctx.meta)}${emptyCard(ctx.iconSvg, 'contract', 'Your agreement is being prepared', 'Nexatech will publish your scope, timeline and refund policy here for review. You will be able to sign it online before work begins.')}`;
  }
  return `${head(ctx.meta)}
  <section class="ws-card ws-contract-card">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Service agreement</span><h3>${esc(c.title || 'Client Workspace Agreement')}</h3></div>${badge(c.status, signed ? 'Signed' : 'Awaiting signature')}</div>
    ${c.prepared_at ? `<p class="ws-muted">Prepared ${esc(dateTime(c.prepared_at))}</p>` : ''}
    <div class="ws-contract-section"><h4>Scope of work</h4><p class="ws-preline">${esc(c.scope || 'As discussed with your Nexatech project manager.')}</p></div>
    <div class="ws-contract-grid">
      <div class="ws-contract-section"><h4>Timeline</h4><p class="ws-preline">${esc(c.timeline || 'Timelines are confirmed in your project plan and updated in Progress.')}</p></div>
      <div class="ws-contract-section"><h4>Refund policy</h4><p class="ws-preline">${esc(c.refund_policy || 'Refunds are handled in line with the terms agreed at checkout and applicable consumer law.')}</p></div>
    </div>
  </section>
  ${signed ? `<section class="ws-card ws-signed-card"><span class="ws-card-tag">Signature</span><h3>Signed by ${esc(c.signed_name || 'you')}</h3><dl class="ws-details"><div><dt>Signed at</dt><dd>${esc(dateTime(c.signed_at))}</dd></div><div><dt>Status</dt><dd>${badge('signed', 'Agreement accepted')}</dd></div></dl><p>Work can now proceed. Keep this page for your records.</p></section>` : `<form class="ws-card ws-form" id="ws-contract-form" novalidate>
    <span class="ws-card-tag">Accept and sign</span><h3>Type your full name to sign</h3>
    <p>By signing you confirm you have read and accept the scope, timeline and refund policy above. Your name, timestamp and IP address will be recorded.</p>
    <div class="ws-form-grid"><label class="ws-field"><span>Full legal name *</span><input type="text" name="name" required autocomplete="name" maxlength="160" placeholder="Your full name"></label></div>
    <label class="ws-check-field"><input type="checkbox" name="agree" required><span>I have read and agree to ${esc(c.title || 'this agreement')}.</span></label>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-contract-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Sign agreement</button></div>
  </form>`}`;
}

function renderStoreAccess(ctx) {
  const a = ctx.data.store_access || {};
  return `${head(ctx.meta)}
  <section class="ws-card ws-safety-card"><span class="ws-card-tag">Security first</span><h3>Never share your store password</h3><p>Nexatech only needs your store URL and a collaborator or staff invite. We never ask for passwords, one-time codes or recovery details. If you are ever unsure, message us before sharing anything.</p></section>
  ${a.updated_at ? `<section class="ws-card"><div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Current access</span><h3>${esc(a.store_url || 'Store access details')}</h3></div>${badge(a.status || 'requested', (a.status || 'requested').replace(/_/g, ' '))}</div>
    <dl class="ws-details"><div><dt>Platform</dt><dd>${esc(a.platform || 'Not specified')}</dd></div><div><dt>Collaborator email</dt><dd>${esc(a.collaborator_email || 'Not provided')}</dd></div><div><dt>Last updated</dt><dd>${esc(dateTime(a.updated_at))}</dd></div>${a.admin_note ? `<div><dt>Note from Nexatech</dt><dd>${esc(a.admin_note)}</dd></div>` : ''}</dl>${a.client_note ? `<p class="ws-muted">Your note: ${esc(a.client_note)}</p>` : ''}</section>` : ''}
  <form class="ws-card ws-form" id="ws-store-access-form" novalidate>
    <span class="ws-card-tag">${a.updated_at ? 'Update access' : 'Share access'}</span><h3>Store access details</h3>
    <div class="ws-form-grid">
      <label class="ws-field ws-field-wide"><span>Store URL *</span><input type="url" name="store_url" required value="${esc(a.store_url || '')}" placeholder="https://your-store.com" autocomplete="url"></label>
      <label class="ws-field"><span>Platform</span><input type="text" name="platform" value="${esc(a.platform || '')}" placeholder="Shopify, WooCommerce..." list="ws-platform-list"><datalist id="ws-platform-list"><option value="Shopify"><option value="WooCommerce"><option value="Wix"><option value="Squarespace"><option value="Other"></datalist></label>
      <label class="ws-field"><span>Collaborator email</span><input type="email" name="collaborator_email" value="${esc(a.collaborator_email || '')}" placeholder="Email you invited as staff/collaborator"></label>
      <label class="ws-field ws-field-wide"><span>Note <em>optional</em></span><textarea name="client_note" rows="3" maxlength="1000" placeholder="Any access steps or restrictions we should know about">${esc(a.client_note || '')}</textarea></label>
    </div>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-store-access-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Save access details</button></div>
  </form>`;
}

function renderSupport(ctx) {
  const s = ctx.data.support || {};
  const tickets = s.tickets || [];
  const handoverDone = !!ctx.data.summary?.handover_done;
  const waDigits = String(s.whatsapp || '').replace(/\D/g, '');
  const contact = `${s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : ''}${s.email && waDigits ? ' or ' : ''}${waDigits ? `<a href="https://wa.me/${esc(waDigits)}" target="_blank" rel="noopener">WhatsApp us</a>` : ''}`;
  const ticketCards = tickets.length ? tickets.map((t) => {
    const closed = ['resolved', 'closed'].includes(t.status);
    return `<article class="ws-card ws-ticket-card">
      <div class="ws-approval-top"><div class="ws-badge-row">${badge(t.status, t.status)}${badge('ticket', t.category || 'general')}${t.priority === 'high' ? badge('blocked', 'High priority') : ''}</div><time>${esc(dateTime(t.created_at))}</time></div>
      <h3>#${t.id} ${esc(t.subject)}</h3>
      <div class="ws-thread">${(t.replies || []).map((r) => `<div class="ws-thread-msg ${r.author_role === 'client' ? 'from-client' : 'from-team'}"><span>${r.author_role === 'client' ? 'You' : 'Nexatech'} &middot; ${esc(dateTime(r.created_at))}</span><p class="ws-preline">${esc(r.body)}</p></div>`).join('')}</div>
      ${closed ? `<small class="ws-muted">${t.closed_at ? `Closed ${esc(dateTime(t.closed_at))}` : 'This ticket is closed.'} Open a new ticket if you still need help.</small>` : s.open ? `<form class="ws-reply-form" data-ticket-reply="${t.id}"><label class="ws-field"><span>Reply</span><textarea name="body" rows="2" maxlength="4000" placeholder="Add more details..." required></textarea></label><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Send reply</button></div></form>` : ''}
    </article>`;
  }).join('') : emptyCard(ctx.iconSvg, 'support', 'No support tickets yet', 'When you need help after launch, open a ticket and the team will respond here.');
  return `${head(ctx.meta)}
  ${s.open ? `<section class="ws-card ws-support-hero"><div><span class="ws-card-tag">Support active</span><h3>${s.remaining_days} day${s.remaining_days === 1 ? '' : 's'} of support remaining</h3><p>Your ${s.total_days}-day support window runs until ${esc(dateTime(s.expires_at).split(',')[0])}.${contact ? ` You can also reach us at ${contact}.` : ''}</p></div></section>
  <form class="ws-card ws-form" id="ws-ticket-form" novalidate>
    <span class="ws-card-tag">Open a ticket</span><h3>How can we help?</h3>
    <div class="ws-form-grid">
      <label class="ws-field ws-field-wide"><span>Subject *</span><input type="text" name="subject" required maxlength="160" placeholder="Short summary of the issue"></label>
      <label class="ws-field"><span>Category</span><select name="category"><option value="general">General</option><option value="orders">Orders</option><option value="payments">Payments</option><option value="suppliers">Suppliers</option><option value="technical">Technical</option><option value="other">Other</option></select></label>
      <label class="ws-field"><span>Priority</span><select name="priority"><option value="normal">Normal</option><option value="low">Low</option><option value="high">High</option></select></label>
      <label class="ws-field ws-field-wide"><span>Details *</span><textarea name="body" rows="4" required maxlength="4000" placeholder="What happened, what have you tried, and what do you need?"></textarea></label>
    </div>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-ticket-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Submit ticket</button></div>
  </form>` : `${emptyCard(ctx.iconSvg, 'support', handoverDone ? 'Your support period has ended' : 'Support opens after handover', handoverDone ? `Your ${s.total_days || 0}-day support window has finished.${contact ? ` For anything urgent, contact ${contact}.` : ' Contact the team if you need help.'}` : 'Once your store is handed over, you can open support tickets here throughout your support period.')}`}
  ${tickets.length ? `<div class="ws-section-head"><h3>Your tickets</h3><p>${s.open ? 'Replies are usually answered during business hours.' : 'Your support history is kept here for reference.'}</p></div>${ticketCards}` : ''}`;
}

function renderLearn(ctx) {
  const learn = ctx.data.learn || {};
  if (learn.locked) return `${head(ctx.meta)}${emptyCard(ctx.iconSvg, 'learn', 'Training unlocks after handover', 'Once your store is handed over, step-by-step guides and walkthrough resources will appear here to help you run your business.')}`;
  const resources = learn.resources || [];
  return `${head(ctx.meta)}
  ${resources.length ? `<div class="ws-resource-grid">${resources.map((r) => {
    const link = imageUrl(r.url);
    return `<article class="ws-card ws-resource-card">
      <div class="ws-badge-row">${badge(String(r.kind || 'guide'), r.kind || 'guide')}<span class="ws-card-tag">${esc(r.category || 'getting started')}</span></div>
      <h3>${esc(r.title)}</h3>
      ${r.description ? `<p>${esc(r.description)}</p>` : ''}
      ${r.content ? `<p class="ws-preline ws-resource-content">${esc(r.content)}</p>` : ''}
      ${link ? `<div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(link)}" target="_blank" rel="noopener">Open resource</a></div>` : ''}
    </article>`;
  }).join('')}</div>` : emptyCard(ctx.iconSvg, 'learn', 'No training resources yet', 'The team is preparing guides for your store. Check back shortly.')}`;
}

function starInput(value) {
  const rating = Number(value) || 0;
  return `<div class="ws-star-input" role="radiogroup" aria-label="Rating">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" id="ws-star-${n}" name="rating" value="${n}" ${rating === n ? 'checked' : ''} required><label for="ws-star-${n}" title="${n} star${n === 1 ? '' : 's'}"><span aria-hidden="true">&#9733;</span><span class="sr-only">${n} star${n === 1 ? '' : 's'}</span></label>`).join('')}</div>`;
}

function renderRefer(ctx) {
  const ref = ctx.data.referral || {};
  if (!ref.unlocked) return `${head(ctx.meta)}${emptyCard(ctx.iconSvg, 'refer', 'Referrals and reviews unlock after handover', 'Once your store is live and handed over, you can share your referral link and leave a review here.')}`;
  const review = ctx.data.review;
  return `${head(ctx.meta)}
  <section class="ws-card ws-referral-card">
    <span class="ws-card-tag">Share Nexatech</span><h3>Give ${esc(ref.reward || 'a reward')} to your network</h3>
    <p>Share this link with anyone who wants a professionally built dropshipping store. Your referral code is <b>${esc(ref.code || '-')}</b>.</p>
    <div class="ws-copy-row"><input type="text" readonly value="${esc(ref.link || '')}" aria-label="Your referral link" id="ws-referral-link"><button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-copy-referral>Copy link</button></div>
    <small class="ws-muted" id="ws-referral-copy-status" role="status"></small>
  </section>
  <form class="ws-card ws-form" id="ws-review-form" novalidate>
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Your review</span><h3>${review ? 'Update your review' : 'How did we do?'}</h3></div>${review ? badge(review.status, 'Submitted') : ''}</div>
    <p>Your honest feedback helps us improve and helps future store owners decide if Nexatech is right for them.</p>
    <div class="ws-form-grid">
      <div class="ws-field ws-field-wide"><span>Rating *</span>${starInput(review?.rating)}</div>
      <label class="ws-field"><span>Display name</span><input type="text" name="display_name" maxlength="120" value="${esc(review?.display_name || ctx.user?.name || '')}" placeholder="Name shown with your review"></label>
      <label class="ws-field ws-field-wide"><span>Testimonial *</span><textarea name="testimonial" rows="4" required maxlength="2500" placeholder="What was it like working with Nexatech?">${esc(review?.testimonial || '')}</textarea></label>
    </div>
    <label class="ws-check-field"><input type="checkbox" name="portfolio_permission" ${review?.portfolio_permission ? 'checked' : ''}><span>Nexatech may show my store and review in its portfolio and marketing.</span></label>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-review-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">${review ? 'Update review' : 'Submit review'}</button></div>
  </form>`;
}

const RENDERERS = { approvals: renderApprovals, billing: renderBilling, contract: renderContract, 'store-access': renderStoreAccess, support: renderSupport, learn: renderLearn, refer: renderRefer };

export function hasActionView(id) { return !!RENDERERS[id]; }

export function renderActionView(id, ctx) {
  const fn = RENDERERS[id];
  return fn ? fn(ctx) : '';
}

export function bindApprovalDecisions(root, ctx) {
  root.querySelectorAll('[data-decision]').forEach((btn) => btn.addEventListener('click', async () => {
    const card = btn.closest('[data-approval-id]');
    const id = card?.dataset.approvalId;
    if (!id) return;
    const decision = btn.dataset.decision;
    const commentEl = card.querySelector('[data-approval-comment]');
    const comment = (commentEl?.value || '').trim();
    if (['rejected', 'changes_requested'].includes(decision) && comment.length < 3) {
      ctx.notify('Add a short comment explaining your decision.', true); commentEl?.focus(); return;
    }
    const group = [...card.querySelectorAll('[data-decision]')];
    const wasDisabled = group.map((b) => b.disabled);
    group.forEach((b) => { b.disabled = true; });
    setButtonLoading(btn, true, 'Saving...');
    try {
      await ctx.mutate(`/api/workspace/approvals/${encodeURIComponent(id)}/decision`, { method: 'POST', body: { decision, comment } });
      ctx.notify(decision === 'approved' ? 'Approved - thank you! The team has been notified.' : 'Feedback sent to the team.');
      await ctx.reload();
    } catch (error) {
      group.forEach((b, i) => { b.disabled = wasDisabled[i]; });
      setButtonLoading(btn, false);
      ctx.notify(error.message || 'Could not save your decision.', true);
    }
  }));
}

function mountApprovals(ctx) {
  const tabs = [...ctx.root.querySelectorAll('[data-approval-tab]')];
  const panels = [...ctx.root.querySelectorAll('[data-approval-panel]')];
  tabs.forEach((btn) => btn.addEventListener('click', () => {
    const tab = btn.dataset.approvalTab;
    tabs.forEach((b) => { const on = b === btn; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    panels.forEach((p) => { p.hidden = p.dataset.approvalPanel !== tab; });
  }));
  bindApprovalDecisions(ctx.root, ctx);
  return () => {};
}

function mountContract(ctx) {
  const form = ctx.root.querySelector('#ws-contract-form');
  if (!form) return () => {};
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('#ws-contract-status');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = String(form.querySelector('[name="name"]')?.value || '').trim();
    const agree = !!form.querySelector('[name="agree"]')?.checked;
    if (name.length < 2) { ctx.notify('Type your full name to sign the agreement.', true); return; }
    if (!agree) { ctx.notify('Tick the box to confirm you accept the agreement.', true); return; }
    setButtonLoading(button, true, 'Signing...');
    if (status) status.textContent = 'Recording your signature...';
    try {
      await ctx.mutate('/api/workspace/contract/sign', { method: 'POST', body: { name } });
      ctx.notify('Agreement signed. Work is cleared to begin.');
      await ctx.reload();
    } catch (error) {
      if (status) status.textContent = '';
      setButtonLoading(button, false);
      ctx.notify(error.message || 'Could not sign the agreement.', true);
    }
  });
  return () => {};
}

function mountStoreAccess(ctx) {
  const form = ctx.root.querySelector('#ws-store-access-form');
  if (!form) return () => {};
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('#ws-store-access-status');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    if (!String(body.store_url || '').trim()) { ctx.notify('Enter your store URL.', true); return; }
    if (!String(body.collaborator_email || '').trim()) { ctx.notify('Enter the collaborator email you invited Nexatech with.', true); return; }
    setButtonLoading(button, true, 'Saving...');
    if (status) status.textContent = 'Saving...';
    try {
      await ctx.mutate('/api/workspace/store-access', { method: 'POST', body });
      ctx.notify('Store access details saved.');
      await ctx.reload();
    } catch (error) {
      if (status) status.textContent = '';
      setButtonLoading(button, false);
      ctx.notify(error.message || 'Could not save store access details.', true);
    }
  });
  return () => {};
}

function mountSupport(ctx) {
  const form = ctx.root.querySelector('#ws-ticket-form');
  if (form) {
    const button = form.querySelector('button[type="submit"]');
    const status = form.querySelector('#ws-ticket-status');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(form).entries());
      if (String(body.subject || '').trim().length < 3) { ctx.notify('Add a short subject for your ticket.', true); return; }
      if (String(body.body || '').trim().length < 5) { ctx.notify('Describe what you need help with.', true); return; }
      setButtonLoading(button, true, 'Submitting...');
      if (status) status.textContent = 'Submitting ticket...';
      try {
        await ctx.mutate('/api/workspace/tickets', { method: 'POST', body });
        ctx.notify('Support ticket opened. The team will reply here.');
        await ctx.reload();
      } catch (error) {
        if (status) status.textContent = '';
        setButtonLoading(button, false);
        ctx.notify(error.message || 'Could not open your support ticket.', true);
      }
    });
  }
  ctx.root.querySelectorAll('[data-ticket-reply]').forEach((replyForm) => {
    replyForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const id = replyForm.dataset.ticketReply;
      const area = replyForm.querySelector('textarea[name="body"]');
      const text = String(area?.value || '').trim();
      if (!text) { ctx.notify('Write a reply first.', true); return; }
      const button = replyForm.querySelector('button[type="submit"]');
      setButtonLoading(button, true, 'Sending...');
      try {
        await ctx.mutate(`/api/workspace/tickets/${encodeURIComponent(id)}/replies`, { method: 'POST', body: { body: text } });
        ctx.notify('Reply sent.');
        await ctx.reload();
      } catch (error) {
        setButtonLoading(button, false);
        ctx.notify(error.message || 'Could not send your reply.', true);
      }
    });
  });
  return () => {};
}

function mountRefer(ctx) {
  const copyBtn = ctx.root.querySelector('[data-copy-referral]');
  const copyStatus = ctx.root.querySelector('#ws-referral-copy-status');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const ok = await copyText(ctx.data.referral?.link || '');
    if (copyStatus) copyStatus.textContent = ok ? 'Referral link copied.' : 'Copy failed - select the link and copy it manually.';
  });
  const form = ctx.root.querySelector('#ws-review-form');
  if (!form) return () => {};
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('#ws-review-status');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const rating = Number(form.querySelector('input[name="rating"]:checked')?.value || 0);
    const testimonial = String(form.querySelector('[name="testimonial"]')?.value || '').trim();
    if (!rating) { ctx.notify('Choose a rating from 1 to 5 stars.', true); return; }
    if (testimonial.length < 5) { ctx.notify('Write a short testimonial.', true); return; }
    setButtonLoading(button, true, 'Saving...');
    if (status) status.textContent = 'Saving review...';
    try {
      await ctx.mutate('/api/workspace/review', { method: 'POST', body: {
        rating, testimonial,
        display_name: String(form.querySelector('[name="display_name"]')?.value || '').trim(),
        portfolio_permission: !!form.querySelector('[name="portfolio_permission"]')?.checked
      } });
      ctx.notify('Thank you - your review has been saved.');
      await ctx.reload();
    } catch (error) {
      if (status) status.textContent = '';
      setButtonLoading(button, false);
      ctx.notify(error.message || 'Could not save your review.', true);
    }
  });
  return () => {};
}

export function mountActionView(id, ctx) {
  if (id === 'approvals') return mountApprovals(ctx);
  if (id === 'contract') return mountContract(ctx);
  if (id === 'store-access') return mountStoreAccess(ctx);
  if (id === 'support') return mountSupport(ctx);
  if (id === 'refer') return mountRefer(ctx);
  return () => {};
}
