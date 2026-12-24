import { setButtonLoading } from './workspace-common.js';
import { esc, money, dateTime, badge, fileToBase64, formToObject, checked, confirmAction, options } from './workspace-admin-helpers.js';

const TABS = [
  ['overview', 'Overview & brief'], ['stages', 'Stages'], ['approvals', 'Approvals'], ['files', 'Files'],
  ['timeline', 'Timeline'], ['billing', 'Billing'], ['contract', 'Contract'], ['access', 'Store access'],
  ['handover', 'Handover'], ['support', 'Support'], ['activity', 'Activity log']
];
const TAB_IDS = new Set(TABS.map(([id]) => id));

function moneyInput(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function detailHead(c, ctx, tab) {
  const u = c.user || {};
  const p = c.project || {};
  const s = c.summary || {};
  const currency = p.currency || 'USD';
  const initials = esc((String(u.name || u.email || 'C').trim()[0] || 'C').toUpperCase());
  return `<div class="ws-admin-client-head">
    <div class="ws-account-cell"><span class="ws-avatar ws-avatar-lg">${initials}</span><div><span class="ws-card-tag">Client Workspace</span><h2>${esc(u.name || 'Unnamed client')}</h2><small>${esc(u.email || '')}${u.email_verified ? ' - Verified' : ' - Email pending'}</small></div></div>
    <div class="ws-card-actions"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-cd-back>All clients</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-cd-refresh>Refresh</button></div>
  </div>
  <div class="ws-stats ws-stats-4 ws-admin-client-stats">
    <div class="ws-stat"><span>Package</span><b class="ws-stat-text">${esc(p.package_name || 'Not set')}</b><small>${esc(money(s.total_cents || 0, currency))}</small></div>
    <div class="ws-stat"><span>Balance</span><b>${esc(money(s.balance_cents || 0, currency))}</b><small>Paid ${esc(money(s.paid_cents || 0, currency))}</small></div>
    <div class="ws-stat"><span>Launch date</span><b class="ws-stat-text">${esc(p.launch_date || 'Not set')}</b><small>${p.days_remaining == null ? 'No target set' : p.days_remaining >= 0 ? p.days_remaining + ' days remaining' : Math.abs(p.days_remaining) + ' days past target'}</small></div>
    <div class="ws-stat"><span>Queue</span><b>${Number(s.pending_approvals) || 0} / ${Number(s.open_tickets) || 0}</b><small>Pending approvals / open tickets</small></div>
  </div>
  <div class="ws-admin-detail-tabs" role="tablist" aria-label="Client workspace sections">${TABS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${id === tab}" class="ws-admin-detail-tab ${id === tab ? 'is-active' : ''}" data-client-tab="${id}">${label}</button>`).join('')}</div>`;
}

function onboardingRows(data) {
  const entries = Object.entries(data || {}).filter(([, v]) => String(v || '').trim());
  if (!entries.length) return '<p class="ws-muted">The client has not completed the onboarding brief yet.</p>';
  return `<dl class="ws-details ws-admin-onboarding">${entries.map(([k, v]) => `<div><dt>${esc(k.replace(/_/g, ' '))}</dt><dd class="ws-preline">${esc(String(v))}</dd></div>`).join('')}</dl>`;
}

function reviewCard(review) {
  if (!review) return '<p class="ws-muted">No review submitted yet. Reviews unlock after handover.</p>';
  return `<dl class="ws-details"><div><dt>Rating</dt><dd>${'&#9733;'.repeat(Math.max(0, Math.min(5, Number(review.rating) || 0)))} ${Number(review.rating) || 0}/5</dd></div>
    <div><dt>Display name</dt><dd>${esc(review.display_name || '-')}</dd></div>
    <div><dt>Status</dt><dd>${badge(review.status, 'Submitted')}</dd></div>
    <div><dt>Portfolio permission</dt><dd>${review.portfolio_permission ? 'Yes' : 'No'}</dd></div>
    <div><dt>Testimonial</dt><dd class="ws-preline">${esc(review.testimonial || '')}</dd></div>
    <div><dt>Submitted</dt><dd>${esc(dateTime(review.created_at))}</dd></div></dl>`;
}

function renderOverview(c, ctx) {
  const p = c.project || {};
  const u = c.user || {};
  const onboarding = c.onboarding || {};
  const sources = c.sources || {};
  const src = [];
  if (sources.lead) src.push(`Lead #${sources.lead.id}: ${esc(sources.lead.name || '')} (${esc(sources.lead.email || '')})`);
  if (sources.order) src.push(`Order ${esc(sources.order.order_ref || sources.order.id)}: ${esc(sources.order.item_name || '')}`);
  return `<div class="ws-admin-detail-grid">
    <form class="ws-card ws-form" id="ws-cd-project" novalidate>
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Project controls</span><h3>Package, dates and status</h3></div>${badge(p.status || 'active', String(p.status || 'active').replace(/_/g, ' '))}</div>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Package name</span><input type="text" name="package_name" maxlength="160" value="${esc(p.package_name || '')}"></label>
        <label class="ws-field"><span>Package price</span><input type="number" name="package_price" min="0" step="0.01" value="${esc(moneyInput(p.package_price_cents))}"></label>
        <label class="ws-field"><span>Currency</span><select name="currency">${options(['USD', 'GBP', 'EUR', 'CAD', 'AUD'], p.currency || 'USD')}</select></label>
        <label class="ws-field"><span>Project status</span><select name="status">${options([['active', 'Active'], ['paused', 'Paused'], ['launched', 'Launched'], ['completed', 'Completed']], p.status || 'active')}</select></label>
        <label class="ws-field"><span>Start date</span><input type="date" name="start_date" value="${esc(p.start_date || '')}"></label>
        <label class="ws-field"><span>Target launch date</span><input type="date" name="launch_date" value="${esc(p.launch_date || '')}"></label>
        <label class="ws-field"><span>Support days</span><input type="number" name="support_days" min="0" max="3650" value="${Number(p.support_days) || 0}"></label>
        <label class="ws-field"><span>Revision limit</span><input type="number" name="revision_limit" min="0" max="100" value="${Number(p.revision_limit) || 0}"></label>
        <div class="ws-field"><span>Handover status</span><label class="ws-check-field ws-admin-check"><input type="checkbox" name="handover_completed" ${p.handover_completed_at ? 'checked' : ''}><span>Handover completed (unlocks support, Learn, referral and reviews)</span></label></div>
        <div class="ws-field"><span>Contract requirement</span><label class="ws-check-field ws-admin-check"><input type="checkbox" name="contract_required" ${p.contract_required ? 'checked' : ''}><span>Require a signed agreement before stages can start</span></label></div>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-project-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Save project</button></div>
    </form>
    <div class="ws-admin-detail-side">
      <section class="ws-card"><span class="ws-card-tag">Account</span><h3>Client details</h3>
        <dl class="ws-details">
          <div><dt>Name</dt><dd>${esc(u.name || '-')}</dd></div><div><dt>Email</dt><dd>${esc(u.email || '-')}</dd></div>
          <div><dt>Email status</dt><dd>${u.email_verified ? badge('completed', 'Verified') : badge('pending', 'Pending')}</dd></div>
          <div><dt>Joined</dt><dd>${esc(dateTime(u.created_at))}</dd></div><div><dt>Last sign-in</dt><dd>${esc(dateTime(u.last_login))}</dd></div>
          <div><dt>Referral code</dt><dd>${esc(p.referral_code || '-')}</dd></div>
          ${src.length ? `<div><dt>Source</dt><dd>${src.join('<br>')}</dd></div>` : ''}
        </dl>
      </section>
      <section class="ws-card"><span class="ws-card-tag">Onboarding brief</span><div class="ws-card-head ws-card-head-flush"><h3>${onboarding.complete ? 'Completed' : 'Incomplete'}</h3>${onboarding.complete ? badge('completed', 'Complete') : badge('pending', 'Waiting on client')}</div>
        ${onboarding.updated_at ? `<small class="ws-muted">Last updated ${esc(dateTime(onboarding.updated_at))}</small>` : ''}
        ${onboardingRows(onboarding.data)}
      </section>
      <section class="ws-card"><span class="ws-card-tag">Client review</span><h3>Feedback</h3>${reviewCard(c.review)}</section>
    </div>
  </div>`;
}

function renderStages(c) {
  const stages = c.stages || [];
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <div class="ws-inline-note">Stage changes are logged to the client timeline. Moving a stage to In progress or Completed is blocked until the contract is signed when a contract is required.</div>
    ${stages.map((st, i) => `<form class="ws-card ws-form ws-admin-stage-form" data-stage-form="${esc(st.key)}">
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Stage ${i + 1}</span><h3>${esc(st.title)}</h3></div>${badge(st.status, String(st.status || '').replace(/_/g, ' '))}</div>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Stage title</span><input type="text" name="title" maxlength="120" value="${esc(st.title || '')}"></label>
        <label class="ws-field"><span>Status</span><select name="status">${options([['pending', 'Pending'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['blocked', 'Blocked']], st.status)}</select></label>
        <div class="ws-field"><span>Timestamps</span><small>${st.started_at ? 'Started ' + esc(dateTime(st.started_at)) : 'Not started'}${st.completed_at ? ' - Completed ' + esc(dateTime(st.completed_at)) : ''}</small></div>
        <label class="ws-field ws-field-wide"><span>Client-facing description</span><textarea name="description" rows="2" maxlength="1000">${esc(st.description || '')}</textarea></label>
        <label class="ws-field ws-field-wide"><span>Admin note shown to client</span><textarea name="admin_note" rows="3" maxlength="2000" placeholder="Explain what was done or what is needed next">${esc(st.admin_note || '')}</textarea></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" data-stage-status role="status"></span><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save stage</button></div>
    </form>`).join('')}
  </div>`;
}

function approvalMetaText(meta) {
  try { return JSON.stringify(meta || {}, null, 2); } catch { return '{}'; }
}

function renderApprovals(c) {
  const items = c.approvals || [];
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <form class="ws-card ws-form" id="ws-cd-approval-new" novalidate>
      <span class="ws-card-tag">Request a decision</span><h3>Add a product or design for approval</h3>
      <p>Creates a pending item in the client's Approvals tab and adds a timeline update.</p>
      <div class="ws-form-grid">
        <label class="ws-field"><span>Type</span><select name="kind">${options([['product', 'Product'], ['design', 'Design']], 'product')}</select></label>
        <label class="ws-field"><span>Title *</span><input type="text" name="title" required maxlength="160" placeholder="e.g. Product shortlist or Homepage design v1"></label>
        <label class="ws-field ws-field-wide"><span>Description</span><textarea name="description" rows="3" maxlength="3000" placeholder="Explain what the client is reviewing and what you need from them."></textarea></label>
        <label class="ws-field ws-field-wide"><span>Preview URL <em>optional</em></span><input type="url" name="preview_url" placeholder="https://..."></label>
        <label class="ws-field ws-field-wide"><span>Details JSON <em>optional</em></span><textarea name="meta_json" rows="2" placeholder='{"supplier":"...","price":"..."}'>${'{}'}</textarea></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-approval-new-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Add approval item</button></div>
    </form>
    ${items.length ? items.map((a) => `<form class="ws-card ws-form ws-admin-approval-form" data-approval-form="${a.id}">
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">${esc(a.kind)} approval</span><h3>${esc(a.title)}</h3></div><div class="ws-badge-row">${badge(a.status, String(a.status || '').replace(/_/g, ' '))}</div></div>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Title</span><input type="text" name="title" maxlength="160" value="${esc(a.title || '')}"></label>
        <label class="ws-field ws-field-wide"><span>Description</span><textarea name="description" rows="2" maxlength="3000">${esc(a.description || '')}</textarea></label>
        <label class="ws-field ws-field-wide"><span>Preview URL</span><input type="url" name="preview_url" value="${esc(a.preview_url || '')}"></label>
        <label class="ws-field"><span>Status</span><select name="status">${options([['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['changes_requested', 'Changes requested']], a.status)}</select></label>
        <div class="ws-field"><span>Client decision</span><small>${a.decided_at ? esc(dateTime(a.decided_at)) + (a.client_comment ? ' - ' + esc(a.client_comment) : '') : 'Awaiting client decision'}</small></div>
        <label class="ws-field ws-field-wide"><span>Note to client (admin response)</span><textarea name="admin_response" rows="2" maxlength="2000" placeholder="Optional note shown on the item">${esc(a.admin_response || '')}</textarea></label>
      </div>
      ${Object.keys(a.meta || {}).length ? `<details class="ws-admin-details"><summary>Item metadata</summary><pre>${esc(approvalMetaText(a.meta))}</pre></details>` : ''}
      <div class="ws-form-foot"><span class="ws-save-status" data-approval-status role="status"></span><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save changes</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-approval-reset="${a.id}">Reopen for approval</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-approval-delete="${a.id}">Delete</button></div></div>
    </form>`).join('') : '<div class="ws-empty-card"><div class="ws-empty-copy"><b>No approval items yet</b><p>Add a product or design above to request a client decision.</p></div></div>'}
  </div>`;
}

function renderFiles(c, ctx) {
  const files = c.files || [];
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <form class="ws-card ws-form" id="ws-cd-file-form" novalidate>
      <span class="ws-card-tag">Share with client</span><h3>Upload a deliverable or add a link</h3>
      <p>Uploads are private and downloaded through short-lived signed links. Add either a file or a URL.</p>
      <div class="ws-form-grid">
        <label class="ws-field"><span>File <em>max 10MB</em></span><input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.rtf"></label>
        <label class="ws-field"><span>Or external URL</span><input type="url" name="url" placeholder="https://... (Loom, Drive, etc.)"></label>
        <label class="ws-field"><span>Link name <em>for external URL</em></span><input type="text" name="name" maxlength="180" placeholder="e.g. Store walkthrough recording"></label>
        <label class="ws-field"><span>Category</span><select name="category">${options([['deliverable', 'Deliverable'], ['brand', 'Brand asset'], ['document', 'Document'], ['report', 'Report'], ['other', 'Other']], 'deliverable')}</select></label>
        <label class="ws-field ws-field-wide"><span>Description <em>optional</em></span><input type="text" name="description" maxlength="600" placeholder="What is this file for?"></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-file-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Add file</button></div>
    </form>
    <section class="ws-card ws-table-card">
      <div class="ws-card-head"><div><h2>Shared files</h2><p>${files.length} file${files.length === 1 ? '' : 's'} and link${files.length === 1 ? '' : 's'} in this project.</p></div></div>
      <div class="ws-table-wrap"><table class="ws-table"><thead><tr><th scope="col">File</th><th scope="col">Category</th><th scope="col">Shared by</th><th scope="col">Added</th><th scope="col"></th></tr></thead>
      <tbody>${files.length ? files.map((f) => `<tr>
        <td><b>${esc(f.name)}</b><br><small>${esc(f.description || (f.has_file ? Math.max(1, Math.round((Number(f.size) || 0) / 1024)) + ' KB' : 'External link'))}</small></td>
        <td><span class="ws-badge">${esc(f.category)}</span></td><td>${f.uploaded_by_role === 'client' ? 'Client' : 'Nexatech'}</td>
        <td>${esc(dateTime(f.created_at))}</td>
        <td><div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(f.url || '#')}" target="_blank" rel="noopener">Open</a><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-file-delete="${f.id}">Delete</button></div></td>
      </tr>`).join('') : '<tr><td colspan="5" class="ws-table-empty">No files shared yet.</td></tr>'}</tbody></table></div>
    </section>
  </div>`;
}

function renderTimeline(c) {
  const items = c.timeline || [];
  return `<div class="ws-admin-detail-grid">
    <form class="ws-card ws-form" id="ws-cd-timeline-form" novalidate>
      <span class="ws-card-tag">Post an update</span><h3>Add timeline entry</h3>
      <p>Client-visible updates appear in the client's Timeline and Overview. Internal notes stay admin-only.</p>
      <div class="ws-form-grid">
        <label class="ws-field"><span>Type</span><select name="type">${options([['update', 'Update'], ['milestone', 'Milestone'], ['stage', 'Stage'], ['payment', 'Payment'], ['approval', 'Approval'], ['file', 'File'], ['support', 'Support']], 'update')}</select></label>
        <label class="ws-field ws-field-wide"><span>Title *</span><input type="text" name="title" required maxlength="240" placeholder="Short headline"></label>
        <label class="ws-field ws-field-wide"><span>Details</span><textarea name="body" rows="3" maxlength="4000" placeholder="Optional detail for the client"></textarea></label>
      </div>
      <label class="ws-check-field ws-admin-check"><input type="checkbox" name="visible_to_client" checked><span>Visible to the client</span></label>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-timeline-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Add update</button></div>
    </form>
    <section class="ws-card"><span class="ws-card-tag">Full history</span><h3>${items.length} timeline entr${items.length === 1 ? 'y' : 'ies'}</h3>
      ${items.length ? `<div class="ws-timeline ws-admin-timeline-list">${items.map((t) => `<div class="ws-timeline-card"><div class="ws-timeline-top"><div class="ws-badge-row">${badge(t.type || 'update', String(t.type || 'update').replace(/_/g, ' '))}${t.visible_to_client ? badge('completed', 'Client visible') : badge('draft', 'Internal')}</div><time>${esc(dateTime(t.created_at))}</time></div><b>${esc(t.title)}</b>${t.body ? `<p>${esc(t.body)}</p>` : ''}</div>`).join('')}</div>` : '<p class="ws-muted">No timeline entries yet.</p>'}
    </section>
  </div>`;
}

function renderSupportTab(c, ctx) {
  const s = c.support || {};
  const tickets = s.tickets || [];
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <section class="ws-card"><div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Support access</span><h3>${s.open ? `${s.remaining_days} support day${s.remaining_days === 1 ? '' : 's'} remaining` : s.started_at ? 'Support period ended' : 'Support locked until handover'}</h3></div>${s.open ? badge('completed', 'Support active') : badge('pending', 'Inactive')}</div>
      <p>${s.started_at ? `Window: ${esc(dateTime(s.started_at))} to ${esc(dateTime(s.expires_at))} (${Number(s.total_days) || 0} days).` : 'Support starts when handover is marked complete.'}</p>
      <div class="ws-card-actions"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-go-tickets>Manage tickets in Support Tickets</button></div>
    </section>
    ${tickets.length ? tickets.map((t) => `<article class="ws-card ws-ticket-card"><div class="ws-approval-top"><div class="ws-badge-row">${badge(t.status, String(t.status || '').replace(/_/g, ' '))}${badge(t.category || 'general', t.category || 'general')}${badge(t.priority || 'normal', t.priority || 'normal')}</div><time>${esc(dateTime(t.created_at))}</time></div>
      <h3>#${t.id} ${esc(t.subject)}</h3>
      <div class="ws-thread">${(t.replies || []).map((r) => `<div class="ws-thread-msg ${r.author_role === 'client' ? 'from-client' : 'from-team'}"><span>${r.author_role === 'client' ? 'Client' : 'Nexatech'} - ${esc(dateTime(r.created_at))}</span><p class="ws-preline">${esc(r.body)}</p></div>`).join('')}</div>
    </article>`).join('') : '<div class="ws-inline-note">This client has not opened any support tickets.</div>'}
  </div>`;
}

function renderActivity(c) {
  const items = c.activity || [];
  return `<section class="ws-card ws-table-card">
    <div class="ws-card-head"><div><h2>Admin activity log</h2><p>Audit trail of changes made to this client's Workspace.</p></div><span class="ws-badge">${items.length} events</span></div>
    <div class="ws-table-wrap"><table class="ws-table"><thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Detail</th><th scope="col">Actor ID</th></tr></thead>
    <tbody>${items.length ? items.map((a) => `<tr><td>${esc(dateTime(a.created_at))}</td><td><span class="ws-badge">${esc(String(a.action || '').replace(/_/g, ' '))}</span></td><td>${esc(a.detail || '')}</td><td>${a.actor_id ? '#' + esc(String(a.actor_id)) : 'System'}</td></tr>`).join('') : '<tr><td colspan="4" class="ws-table-empty">No admin activity recorded yet.</td></tr>'}</tbody></table></div>
  </section>`;
}

const INVOICE_STATUS_OPTIONS = [['draft', 'Draft'], ['sent', 'Sent'], ['paid', 'Paid'], ['void', 'Void']];

const PLAN_OPTIONS = [
  ['starter', 'Starter - 50% deposit / 50% before launch'],
  ['pro', 'Pro - 40% deposit / 30% products + designs / 30% before launch'],
  ['elite', 'Elite - 30% deposit / 25% products / 25% designs / 20% handover']
];

function renderBilling(c) {
  const p = c.project || {};
  const s = c.summary || {};
  const pay = c.payments || {};
  const invoices = c.invoices || [];
  const milestones = pay.milestones || [];
  const scheduled = !!pay.scheduled && milestones.length > 0;
  const currency = scheduled ? 'USD' : (p.currency || 'USD');
  const total = scheduled ? pay.total_cents : (s.total_cents || 0);
  const paid = scheduled ? pay.paid_cents : (s.paid_cents || 0);
  const balance = scheduled ? pay.balance_cents : (s.balance_cents || 0);
  const dueCents = scheduled ? (pay.due_cents || 0) : 0;
  const defaultTotal = p.package_price_cents ? moneyInput(p.package_price_cents) : '';
  const milestoneOptions = [['', 'No milestone (general invoice)'], ...milestones.map((m) => [String(m.id), `${m.label} - ${m.amount_text || ''} (${m.status})`])];
  const milestoneLabel = (id) => milestones.find((m) => String(m.id) === String(id));
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <div class="ws-stats ws-stats-4">
      <div class="ws-stat"><span>Package total</span><b>${esc(money(total, currency))}</b><small>${esc(p.package_name || 'Not set')}${scheduled ? ' · USD' : ''}</small></div>
      <div class="ws-stat"><span>Paid</span><b>${esc(money(paid, currency))}</b><small>Recorded payments</small></div>
      <div class="ws-stat"><span>Balance</span><b>${esc(money(balance, currency))}</b><small>${balance > 0 ? 'Remaining' : 'Nothing outstanding'}</small></div>
      <div class="ws-stat"><span>Due now</span><b>${esc(money(dueCents, currency))}</b><small>${pay.handover_blocked ? 'Handover blocked' : 'No handover block'}</small></div>
    </div>
    ${scheduled ? `<section class="ws-card" id="ws-cd-milestones">
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Payment schedule</span><h3>${milestones.length} milestone${milestones.length === 1 ? '' : 's'}</h3></div><span class="ws-badge ws-badge-${pay.handover_blocked ? 'warn' : 'ok'}">${pay.handover_blocked ? 'Pre-launch payment open' : 'Handover clear'}</span></div>
      <p class="ws-muted">Marking a milestone paid updates the client balance and unlocks launch/handover when the blocking milestone is cleared. Use the invoice form below to send a milestone invoice instead of paying online.</p>
      ${milestones.map((milestone) => `<form class="ws-admin-invoice-form" data-milestone-form="${milestone.id}">
          <div class="ws-approval-top">
            <div class="ws-badge-row"><b>${esc(milestone.label)} &middot; ${Number(milestone.percent) || 0}%</b>${badge(milestone.status, milestone.status)}${milestone.blocking ? '<span class="ws-badge ws-badge-warn">Blocks handover</span>' : ''}${milestone.invoice_pdf_url ? '<span class="ws-badge ws-badge-info">Invoice linked</span>' : ''}</div>
            <div class="ws-card-actions">
              ${milestone.status !== 'paid' ? `<button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-ms-action="mark_paid">Mark paid</button>` : ''}
              ${milestone.status === 'upcoming' ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ms-action="mark_due">Mark due</button>` : ''}
              ${['due', 'void'].includes(milestone.status) ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ms-action="restore">Restore upcoming</button>` : ''}
              ${['upcoming', 'due'].includes(milestone.status) ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ms-action="void">Void</button>` : ''}
            </div>
          </div>
          <p class="ws-muted"><b>${esc(milestone.amount_text || money(milestone.amount_cents, 'USD'))}</b> &middot; ${esc(milestone.description || '')}${milestone.paid_at ? ` &middot; Paid ${esc(dateTime(milestone.paid_at))}${milestone.payment_method ? ' via ' + esc(milestone.payment_method) : ''}` : ''}${milestone.order_ref ? ` &middot; Order ${esc(milestone.order_ref)}` : ''}</p>
          ${milestone.status === 'paid' ? '' : `<div class="ws-form-grid">
            <label class="ws-field"><span>Due date</span><input type="date" name="due_date" value="${esc(milestone.due_date || '')}"></label>
            <label class="ws-field"><span>Payment method <em>when marking paid</em></span><input type="text" name="method" maxlength="120" placeholder="Bank transfer, cash, Flutterwave..."></label>
            <label class="ws-field ws-field-wide"><span>Internal note <em>when marking paid</em></span><input type="text" name="notes" maxlength="1000" placeholder="Reference or note for this payment"></label>
          </div>
          <div class="ws-form-foot"><span class="ws-save-status" data-milestone-status role="status"></span><button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Save due date</button></div>`}
        </form>`).join('')}
    </section>` : `<form class="ws-card ws-form" id="ws-cd-schedule-new" novalidate>
      <span class="ws-card-tag">Payment schedule</span><h3>Set milestone payments</h3>
      <p>Create a locked USD schedule for this project from the package total. Starter splits 50/50, Pro 40/30/30 and Elite 30/25/25/20. Existing one-time paid clients stay as they are unless you set a schedule here.</p>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Plan *</span><select name="plan_key">${options(PLAN_OPTIONS, p.plan_key || 'pro')}</select></label>
        <label class="ws-field"><span>Plan total (USD) *</span><input type="number" name="total" min="1" step="0.01" required value="${esc(defaultTotal)}" placeholder="1290.00"></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-schedule-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Create payment schedule</button></div>
    </form>`}
    <form class="ws-card ws-form" id="ws-cd-invoice-new" novalidate>
      <span class="ws-card-tag">New invoice</span><h3>Create an invoice</h3>
      <p>Invoices are visible in the client's Payments tab with a downloadable PDF. Marking an invoice paid updates their balance${scheduled ? '; linking it to a milestone also settles that milestone and can unblock handover' : ''}.</p>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Description *</span><input type="text" name="description" required maxlength="240" placeholder="e.g. Launch Store Build - deposit"></label>
        <label class="ws-field"><span>Amount *</span><input type="number" name="amount" required min="0.01" step="0.01" placeholder="250.00"></label>
        <label class="ws-field"><span>Currency</span><select name="currency">${options(['USD', 'GBP', 'EUR', 'CAD', 'AUD'], currency)}</select></label>
        <label class="ws-field"><span>Status</span><select name="status">${options(INVOICE_STATUS_OPTIONS, 'sent')}</select></label>
        <label class="ws-field"><span>Due date</span><input type="date" name="due_date"></label>
        <label class="ws-field"><span>Payment method <em>if paid</em></span><input type="text" name="payment_method" maxlength="120" placeholder="Bank transfer, Stripe..."></label>
        ${scheduled ? `<label class="ws-field ws-field-wide"><span>Linked milestone</span><select name="milestone_id">${options(milestoneOptions, '')}</select></label>` : ''}
        <label class="ws-field ws-field-wide"><span>Notes</span><textarea name="notes" rows="2" maxlength="2000"></textarea></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-invoice-new-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Create invoice</button></div>
    </form>
    <section class="ws-card"><div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Invoices</span><h3>${invoices.length} invoice${invoices.length === 1 ? '' : 's'}</h3></div></div>
      ${invoices.length ? invoices.map((inv) => {
        const linked = inv.milestone_id ? milestoneLabel(inv.milestone_id) : null;
        return `<form class="ws-admin-invoice-form" data-invoice-form="${inv.id}">
        <div class="ws-approval-top"><div class="ws-badge-row"><b>${esc(inv.number)}</b>${badge(inv.status, inv.status)}${linked ? `<span class="ws-badge ws-badge-info">Milestone: ${esc(linked.label)}</span>` : ''}</div><div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(inv.pdf_url)}" target="_blank" rel="noopener">PDF</a><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-invoice-delete="${inv.id}">Delete</button></div></div>
        <div class="ws-form-grid">
          <label class="ws-field ws-field-wide"><span>Description</span><input type="text" name="description" maxlength="240" value="${esc(inv.description || '')}"></label>
          <label class="ws-field"><span>Amount</span><input type="number" name="amount" min="0.01" step="0.01" value="${esc(moneyInput(inv.amount_cents))}"></label>
          <label class="ws-field"><span>Status</span><select name="status">${options(INVOICE_STATUS_OPTIONS, inv.status)}</select></label>
          <label class="ws-field"><span>Due date</span><input type="date" name="due_date" value="${esc(inv.due_date || '')}"></label>
          <label class="ws-field"><span>Payment method</span><input type="text" name="payment_method" maxlength="120" value="${esc(inv.payment_method || '')}"></label>
          <label class="ws-field ws-field-wide"><span>Notes</span><textarea name="notes" rows="2" maxlength="2000">${esc(inv.notes || '')}</textarea></label>
        </div>
        <div class="ws-form-foot"><span class="ws-save-status" data-invoice-status role="status"></span><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save invoice</button></div>
      </form>`;
      }).join('') : '<p class="ws-muted">No invoices yet. Create the first invoice above.</p>'}
    </section>
  </div>`;
}

function renderContract(c) {
  const ct = c.contract;
  const tpl = c.contract_templates || {};
  const signed = ct && ct.status === 'signed';
  const existing = !!ct;
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    ${signed ? `<section class="ws-card ws-signed-card"><span class="ws-card-tag">Signed agreement</span><h3>${esc(ct.title || 'Client Services Agreement')}</h3>
      <dl class="ws-details"><div><dt>Signed by</dt><dd>${esc(ct.signed_name || '-')}</dd></div><div><dt>Signature email</dt><dd>${esc(ct.signed_email || '-')}</dd></div><div><dt>Signed at</dt><dd>${esc(dateTime(ct.signed_at))}</dd></div><div><dt>Signed IP</dt><dd>${esc(ct.signed_ip || '-')}</dd></div><div><dt>User agent</dt><dd>${esc(ct.signer_user_agent || '-')}</dd></div></dl>
      <p>To edit the agreement after signing, save a new version below to reset the signature and send it back to the client.</p></section>` : ''}
    <form class="ws-card ws-form" id="ws-cd-contract-form" novalidate>
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">${signed ? 'Prepare new version' : existing ? 'Edit agreement' : 'New agreement'}</span><h3>${esc(ct?.title || 'Client Services Agreement')}</h3></div>${ct ? badge(ct.status, String(ct.status || '').replace(/_/g, ' ')) : badge('draft', 'Not created')}</div>
      <p>Saving a Sent contract adds a timeline milestone and unlocks the Sign button in the client's Contract tab. Stages cannot start before signature while the contract requirement is on.</p>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Agreement title</span><input type="text" name="title" maxlength="180" value="${esc(ct?.title || 'Client Services Agreement')}"></label>
        <label class="ws-field ws-field-wide"><span>Scope of work *</span><textarea name="scope" rows="5" maxlength="12000" placeholder="Describe what Nexatech will deliver...">${esc(ct?.scope || tpl.scope || '')}</textarea></label>
        <label class="ws-field ws-field-wide"><span>Timeline</span><textarea name="timeline" rows="4" maxlength="6000" placeholder="Start conditions and expected delivery...">${esc(ct?.timeline || tpl.timeline || '')}</textarea></label>
        <label class="ws-field ws-field-wide"><span>Refund policy</span><textarea name="refund_policy" rows="4" maxlength="6000" placeholder="Deposits, refunds and consumer rights...">${esc(ct?.refund_policy || tpl.refund_policy || '')}</textarea></label>
        <label class="ws-field"><span>Status after save</span><select name="status">${options([['draft', 'Draft - not visible for signing'], ['sent', 'Sent - ready for client signature']], signed ? 'sent' : (ct?.status || 'draft'))}</select></label>
        ${signed ? `<div class="ws-field"><span>Signature reset</span><small>Saving this form will require the client to sign again.</small></div>` : ''}
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-contract-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">${signed ? 'Reset and save new version' : ct ? 'Save contract' : 'Create contract'}</button></div>
    </form>
  </div>`;
}

function renderAccess(c) {
  const a = c.store_access || {};
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <div class="ws-inline-note">Never ask a client for passwords, one-time codes or recovery details. Use the store URL and collaborator/staff invite email only.</div>
    <form class="ws-card ws-form" id="ws-cd-access-form" novalidate>
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Store access</span><h3>${esc(a.store_url || 'Access details')}</h3></div>${a.status ? badge(a.status, String(a.status || '').replace(/_/g, ' ')) : badge('requested', 'Not requested')}</div>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Store URL</span><input type="url" name="store_url" value="${esc(a.store_url || '')}" placeholder="https://client-store.com"></label>
        <label class="ws-field"><span>Platform</span><input type="text" name="platform" maxlength="60" value="${esc(a.platform || '')}" placeholder="Shopify, WooCommerce..."></label>
        <label class="ws-field"><span>Collaborator email</span><input type="email" name="collaborator_email" value="${esc(a.collaborator_email || '')}" placeholder="Email the client invited"></label>
        <label class="ws-field"><span>Status</span><select name="status">${options([['requested', 'Requested'], ['submitted', 'Submitted'], ['verified', 'Verified'], ['action_required', 'Action required']], a.status || 'requested')}</select></label>
        <label class="ws-field ws-field-wide"><span>Admin note shown to client</span><textarea name="admin_note" rows="3" maxlength="1500" placeholder="Explain what is needed or confirm access">${esc(a.admin_note || '')}</textarea></label>
      </div>
      ${a.client_note ? `<div class="ws-admin-note"><b>Client note</b><p>${esc(a.client_note)}</p></div>` : ''}
      <dl class="ws-details">${a.submitted_at ? `<div><dt>Submitted by client</dt><dd>${esc(dateTime(a.submitted_at))}</dd></div>` : ''}${a.verified_at ? `<div><dt>Verified</dt><dd>${esc(dateTime(a.verified_at))}</dd></div>` : ''}${a.updated_at ? `<div><dt>Last updated</dt><dd>${esc(dateTime(a.updated_at))}</dd></div>` : ''}</dl>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-access-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Save store access</button></div>
    </form>
  </div>`;
}

function renderHandover(c) {
  const items = c.handover || [];
  const done = items.filter((i) => i.status === 'completed').length;
  const p = c.project || {};
  return `<div class="ws-admin-detail-grid ws-admin-detail-grid-1">
    <section class="ws-card"><div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Handover checklist</span><h3>${done} of ${items.length} items complete</h3></div>${p.handover_completed_at ? badge('completed', 'Handover marked complete') : badge('pending', 'Handover not marked complete')}</div>
      <p>Marking handover complete is done in the Overview &amp; brief tab. It starts the support window and unlocks Learn, referral link and reviews for the client.</p>
      <div class="ws-progress"><span style="width:${items.length ? Math.round((done / items.length) * 100) : 0}%"></span></div>
    </section>
    <form class="ws-card ws-form" id="ws-cd-handover-new" novalidate>
      <span class="ws-card-tag">Add checklist item</span><h3>New handover item</h3>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Title *</span><input type="text" name="title" required maxlength="220" placeholder="e.g. Domain connected and DNS verified"></label>
        <label class="ws-field ws-field-wide"><span>Description</span><textarea name="description" rows="2" maxlength="1000"></textarea></label>
        <label class="ws-field"><span>Category</span><input type="text" name="category" maxlength="40" value="launch" list="ws-handover-cats"><datalist id="ws-handover-cats"><option value="launch"><option value="ownership"><option value="training"><option value="general"></datalist></label>
        <label class="ws-field"><span>Sort order</span><input type="number" name="sort_order" min="0" max="9999" placeholder="Auto"></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-cd-handover-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Add item</button></div>
    </form>
    ${items.length ? items.map((it) => `<form class="ws-card ws-form ws-admin-handover-form" data-handover-form="${it.id}">
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">${esc(it.category || 'launch')} - order ${Number(it.sort_order) || 0}</span><h3>${esc(it.title)}</h3></div>${badge(it.status, it.status === 'completed' ? 'Completed' : 'Pending')}</div>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Title</span><input type="text" name="title" maxlength="220" value="${esc(it.title || '')}"></label>
        <label class="ws-field ws-field-wide"><span>Description</span><textarea name="description" rows="2" maxlength="1000">${esc(it.description || '')}</textarea></label>
        <label class="ws-field"><span>Category</span><input type="text" name="category" maxlength="40" value="${esc(it.category || 'launch')}"></label>
        <label class="ws-field"><span>Sort order</span><input type="number" name="sort_order" min="0" max="9999" value="${Number(it.sort_order) || 0}"></label>
        <label class="ws-field"><span>Status</span><select name="status">${options([['pending', 'Pending'], ['completed', 'Completed']], it.status)}</select></label>
        <div class="ws-field"><span>Completed</span><small>${it.completed_at ? esc(dateTime(it.completed_at)) : 'Not completed'}</small></div>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" data-handover-status role="status"></span><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save item</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-handover-delete="${it.id}">Delete</button></div></div>
    </form>`).join('') : '<div class="ws-inline-note">No handover checklist items yet. Add the first item above.</div>'}
  </div>`;
}

export async function mountClientDetail(userId, tab, ctx) {
  const c = await ctx.api(`/api/workspace/admin/clients/${encodeURIComponent(userId)}`);
  if (!ctx.isCurrent()) return () => {};
  const uid = c.user?.id || userId;
  const activeTab = TAB_IDS.has(tab) ? tab : 'overview';
  const bodyHtml = () => {
    if (activeTab === 'stages') return renderStages(c);
    if (activeTab === 'approvals') return renderApprovals(c);
    if (activeTab === 'files') return renderFiles(c, ctx);
    if (activeTab === 'timeline') return renderTimeline(c);
    if (activeTab === 'billing') return renderBilling(c);
    if (activeTab === 'contract') return renderContract(c);
    if (activeTab === 'access') return renderAccess(c);
    if (activeTab === 'handover') return renderHandover(c);
    if (activeTab === 'support') return renderSupportTab(c, ctx);
    if (activeTab === 'activity') return renderActivity(c);
    return renderOverview(c, ctx);
  };
  ctx.root.innerHTML = detailHead(c, ctx, activeTab) + `<div id="ws-cd-body">${bodyHtml()}</div>`;
  const body = ctx.root.querySelector('#ws-cd-body');
  ctx.root.querySelector('[data-cd-back]')?.addEventListener('click', () => ctx.navigate('clients'));
  ctx.root.querySelector('[data-cd-refresh]')?.addEventListener('click', () => ctx.reload());
  ctx.root.querySelectorAll('[data-client-tab]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(uid, btn.dataset.clientTab)));

  const run = async (button, fn, loadingText = 'Saving...') => {
    setButtonLoading(button, true, loadingText);
    try { await fn(); }
    catch (error) { setButtonLoading(button, false); ctx.notify(error.message || 'Something went wrong. Please try again.', true); }
  };
  const done = async (message) => { ctx.notify(message); await ctx.reload(); };
  const goTickets = body.querySelector('[data-go-tickets]');
  goTickets?.addEventListener('click', () => ctx.navigate('tickets'));

  if (activeTab === 'overview') {
    const form = body.querySelector('#ws-cd-project');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(form);
      const status = form.querySelector('#ws-cd-project-status');
      const payload = {
        package_name: raw.package_name, package_price: raw.package_price, currency: raw.currency, status: raw.status,
        start_date: raw.start_date || null, launch_date: raw.launch_date || null,
        support_days: Number(raw.support_days) || 0, revision_limit: Number(raw.revision_limit) || 0,
        contract_required: checked(form, 'contract_required'),
        handover_completed_at: checked(form, 'handover_completed') ? (c.project?.handover_completed_at ? true : 'now') : null
      };
      const button = form.querySelector('button[type="submit"]');
      if (status) status.textContent = 'Saving project...';
      run(button, async () => { await ctx.mutate(`/api/workspace/admin/clients/${uid}/project`, { method: 'PATCH', body: payload }); await done('Project settings saved.'); }, 'Saving...');
    });
  }

  if (activeTab === 'stages') {
    body.querySelectorAll('[data-stage-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const key = form.dataset.stageForm;
        const raw = formToObject(form);
        const status = form.querySelector('[data-stage-status]');
        const button = form.querySelector('button[type="submit"]');
        if (status) status.textContent = 'Saving stage...';
        run(button, async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/stages/${encodeURIComponent(key)}`, { method: 'PATCH', body: { title: raw.title, description: raw.description, status: raw.status, admin_note: raw.admin_note } });
          await done('Stage updated and logged to the client timeline.');
        });
      });
    });
  }

  if (activeTab === 'approvals') {
    const newForm = body.querySelector('#ws-cd-approval-new');
    newForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(newForm);
      let meta = {};
      try { meta = raw.meta_json && raw.meta_json.trim() ? JSON.parse(raw.meta_json) : {}; }
      catch { ctx.notify('Details JSON is not valid. Enter a JSON object or leave it blank.', true); return; }
      if (!String(raw.title || '').trim()) { ctx.notify('Add a title for this approval item.', true); return; }
      const status = newForm.querySelector('#ws-cd-approval-new-status');
      if (status) status.textContent = 'Adding item...';
      run(newForm.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/approvals`, { method: 'POST', body: { kind: raw.kind, title: raw.title, description: raw.description, preview_url: raw.preview_url, meta } });
        await done('Approval item added. The client has been notified in their timeline.');
      }, 'Adding...');
    });
    body.querySelectorAll('[data-approval-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const raw = formToObject(form);
        const id = form.dataset.approvalForm;
        const status = form.querySelector('[data-approval-status]');
        if (status) status.textContent = 'Saving approval...';
        run(form.querySelector('button[type="submit"]'), async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/approvals/${id}`, { method: 'PATCH', body: { title: raw.title, description: raw.description, preview_url: raw.preview_url, status: raw.status, admin_response: raw.admin_response } });
          await done('Approval item saved.');
        });
      });
      form.querySelector(`[data-approval-reset="${form.dataset.approvalForm}"]`)?.addEventListener('click', (event) => {
        if (!confirmAction('Reopen this item for client approval? The previous client decision and comment will be cleared.')) return;
        run(event.currentTarget, async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/approvals/${form.dataset.approvalForm}`, { method: 'PATCH', body: { reset: true } });
          await done('Approval item reopened for the client.');
        }, 'Reopening...');
      });
      form.querySelector(`[data-approval-delete="${form.dataset.approvalForm}"]`)?.addEventListener('click', (event) => {
        if (!confirmAction('Delete this approval item permanently?')) return;
        run(event.currentTarget, async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/approvals/${form.dataset.approvalForm}`, { method: 'DELETE', body: {} });
          await done('Approval item deleted.');
        }, 'Deleting...');
      });
    });
  }

  if (activeTab === 'files') {
    const fileForm = body.querySelector('#ws-cd-file-form');
    fileForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const raw = formToObject(fileForm);
      const fileEl = fileForm.querySelector('input[type="file"]');
      const file = fileEl?.files?.[0];
      const status = fileForm.querySelector('#ws-cd-file-status');
      const button = fileForm.querySelector('button[type="submit"]');
      let payload;
      if (file) {
        if (file.size > 10 * 1024 * 1024) { ctx.notify('That file is larger than 10MB.', true); return; }
        if (status) status.textContent = 'Reading file...';
        try { payload = { ...(await fileToBase64(file)), category: raw.category, description: raw.description }; }
        catch (error) { ctx.notify(error.message || 'Could not read that file.', true); return; }
      } else if (String(raw.url || '').trim()) {
        payload = { url: raw.url, name: raw.name || 'Shared link', category: raw.category, description: raw.description };
      } else { ctx.notify('Choose a file or enter an external URL.', true); return; }
      if (status) status.textContent = 'Sharing file...';
      run(button, async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/files`, { method: 'POST', body: payload });
        await done('File shared with the client.');
      }, 'Sharing...');
    });
    body.querySelectorAll('[data-file-delete]').forEach((btn) => btn.addEventListener('click', () => {
      if (!confirmAction('Delete this shared file or link?')) return;
      run(btn, async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/files/${btn.dataset.fileDelete}`, { method: 'DELETE', body: {} });
        await done('File deleted.');
      }, 'Deleting...');
    }));
  }

  if (activeTab === 'timeline') {
    const form = body.querySelector('#ws-cd-timeline-form');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(form);
      if (String(raw.title || '').trim().length < 2) { ctx.notify('Add a title for the timeline update.', true); return; }
      const status = form.querySelector('#ws-cd-timeline-status');
      if (status) status.textContent = 'Adding update...';
      run(form.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/timeline`, { method: 'POST', body: { type: raw.type, title: raw.title, body: raw.body, visible_to_client: checked(form, 'visible_to_client') } });
        await done('Timeline update added.');
      }, 'Adding...');
    });
  }

  if (activeTab === 'billing') {
    const scheduleForm = body.querySelector('#ws-cd-schedule-new');
    scheduleForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(scheduleForm);
      if (!(Number(raw.total) > 0)) { ctx.notify('Enter a plan total greater than zero.', true); return; }
      const status = scheduleForm.querySelector('#ws-cd-schedule-status');
      if (status) status.textContent = 'Creating schedule...';
      run(scheduleForm.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/payments/schedule`, { method: 'POST', body: { plan_key: raw.plan_key, total: raw.total } });
        await done('Payment schedule created.');
      }, 'Creating...');
    });
    body.querySelectorAll('[data-milestone-form]').forEach((form) => {
      const id = form.dataset.milestoneForm;
      const status = form.querySelector('[data-milestone-status]');
      const patch = (action, okMessage) => {
        if (action === 'mark_paid' && !confirmAction('Mark this milestone as paid? This updates the client balance and may unlock launch or handover.')) return;
        if (action === 'void' && !confirmAction('Void this milestone? It will no longer be collectible.')) return;
        const raw = formToObject(form);
        const payload = action === 'mark_paid'
          ? { action, method: raw.method || '', notes: raw.notes || '', due_date: raw.due_date || '' }
          : action === 'due_date'
            ? { due_date: raw.due_date || '' }
            : { action, due_date: raw.due_date || '' };
        if (status) status.textContent = 'Saving milestone...';
        run(form.querySelector(`[data-ms-action="${action}"]`) || form.querySelector('button[type="submit"]'), async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/payments/${id}`, { method: 'PATCH', body: payload });
          await done(okMessage);
        }, 'Saving...');
      };
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        patch('due_date', 'Due date saved.');
      });
      form.querySelectorAll('[data-ms-action]').forEach((btn) => btn.addEventListener('click', () => patch(btn.dataset.msAction, btn.dataset.msAction === 'mark_paid' ? 'Milestone marked paid.' : 'Payment milestone updated.')));
    });
    const newForm = body.querySelector('#ws-cd-invoice-new');
    newForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(newForm);
      if (!String(raw.description || '').trim()) { ctx.notify('Add a description for the invoice.', true); return; }
      if (!(Number(raw.amount) > 0)) { ctx.notify('Enter an invoice amount greater than zero.', true); return; }
      const status = newForm.querySelector('#ws-cd-invoice-new-status');
      if (status) status.textContent = 'Creating invoice...';
      run(newForm.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/invoices`, { method: 'POST', body: { description: raw.description, amount: raw.amount, currency: raw.currency, status: raw.status, due_date: raw.due_date || '', payment_method: raw.payment_method, notes: raw.notes, milestone_id: raw.milestone_id || '' } });
        await done('Invoice created.');
      }, 'Creating...');
    });
    body.querySelectorAll('[data-invoice-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const raw = formToObject(form);
        const id = form.dataset.invoiceForm;
        const status = form.querySelector('[data-invoice-status]');
        if (status) status.textContent = 'Saving invoice...';
        run(form.querySelector('button[type="submit"]'), async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/invoices/${id}`, { method: 'PATCH', body: { description: raw.description, amount: raw.amount, status: raw.status, due_date: raw.due_date || '', payment_method: raw.payment_method, notes: raw.notes } });
          await done('Invoice updated.');
        });
      });
      form.querySelector(`[data-invoice-delete="${form.dataset.invoiceForm}"]`)?.addEventListener('click', (event) => {
        if (!confirmAction('Delete this invoice permanently?')) return;
        run(event.currentTarget, async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/invoices/${form.dataset.invoiceForm}`, { method: 'DELETE', body: {} });
          await done('Invoice deleted.');
        }, 'Deleting...');
      });
    });
  }

  if (activeTab === 'contract') {
    const form = body.querySelector('#ws-cd-contract-form');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const isSigned = c.contract?.status === 'signed';
      if (isSigned && !confirmAction('Saving will reset the existing signature and send the agreement back to the client for signature. Continue?')) return;
      const raw = formToObject(form);
      const status = form.querySelector('#ws-cd-contract-status');
      if (status) status.textContent = isSigned ? 'Resetting contract...' : 'Saving contract...';
      const payload = { title: raw.title, scope: raw.scope, timeline: raw.timeline, refund_policy: raw.refund_policy, status: raw.status };
      if (isSigned) payload.reset = true;
      run(form.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/contract`, { method: 'PUT', body: payload });
        await done(isSigned ? 'New contract version prepared and sent to the client.' : raw.status === 'sent' ? 'Contract saved and sent to the client for signature.' : 'Contract draft saved.');
      });
    });
  }

  if (activeTab === 'access') {
    const form = body.querySelector('#ws-cd-access-form');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(form);
      const status = form.querySelector('#ws-cd-access-status');
      if (status) status.textContent = 'Saving access...';
      run(form.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/store-access`, { method: 'PATCH', body: { store_url: raw.store_url, platform: raw.platform, collaborator_email: raw.collaborator_email, status: raw.status, admin_note: raw.admin_note } });
        await done('Store access updated.');
      });
    });
  }

  if (activeTab === 'handover') {
    const newForm = body.querySelector('#ws-cd-handover-new');
    newForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = formToObject(newForm);
      if (String(raw.title || '').trim().length < 2) { ctx.notify('Add a title for the handover item.', true); return; }
      const status = newForm.querySelector('#ws-cd-handover-status');
      if (status) status.textContent = 'Adding item...';
      run(newForm.querySelector('button[type="submit"]'), async () => {
        await ctx.mutate(`/api/workspace/admin/clients/${uid}/handover`, { method: 'POST', body: { title: raw.title, description: raw.description, category: raw.category, sort_order: raw.sort_order !== '' ? Number(raw.sort_order) : undefined } });
        await done('Handover item added.');
      }, 'Adding...');
    });
    body.querySelectorAll('[data-handover-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const raw = formToObject(form);
        const id = form.dataset.handoverForm;
        const status = form.querySelector('[data-handover-status]');
        if (status) status.textContent = 'Saving item...';
        run(form.querySelector('button[type="submit"]'), async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/handover/${id}`, { method: 'PATCH', body: { title: raw.title, description: raw.description, category: raw.category, sort_order: Number(raw.sort_order) || 0, status: raw.status } });
          await done('Handover item saved.');
        });
      });
      form.querySelector(`[data-handover-delete="${form.dataset.handoverForm}"]`)?.addEventListener('click', (event) => {
        if (!confirmAction('Delete this handover item permanently?')) return;
        run(event.currentTarget, async () => {
          await ctx.mutate(`/api/workspace/admin/clients/${uid}/handover/${form.dataset.handoverForm}`, { method: 'DELETE', body: {} });
          await done('Handover item deleted.');
        }, 'Deleting...');
      });
    });
  }

  return () => {};
}

