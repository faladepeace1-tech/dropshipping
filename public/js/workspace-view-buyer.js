import { setButtonLoading } from './workspace-common.js';
import { esc, money, dateTime, badge, emptyCard, imageUrl, fileToBase64 } from './workspace-view-shared.js';
import { approvalCard, bindApprovalDecisions, renderActionView, mountActionView, hasActionView } from './workspace-view-actions.js';

const STAGE_ORDER = ['niche', 'products', 'design', 'suppliers', 'launch'];
const STAGE_META = {
  niche: { num: '01', icon: 'onboarding', title: 'Choose Your Niche', text: 'Tell us about your business and what you want to sell so we can research the right direction.' },
  products: { num: '02', icon: 'approvals', title: 'Products Listing', text: 'Review the product picks and approve the winning products for your store.' },
  design: { num: '03', icon: 'files', title: 'Store Design & Build', text: 'Approve the look and feel while we build your store around your brand.' },
  suppliers: { num: '04', icon: 'store', title: 'Suppliers & Payments', text: 'We connect reliable suppliers and set up your payment gateway, then request safe collaborator access.' },
  launch: { num: '05', icon: 'handover', title: 'Testing & Launch', text: 'We test orders, check the full checklist and hand over your store and accounts.' }
};

const STAGE_LABEL = {
  pending: 'Not started', in_progress: 'In progress', waiting_client: 'Needs your decision',
  completed: 'Done', blocked: 'Waiting for Nexatech'
};
const STAGE_TONE = { pending: 'muted', in_progress: 'info', waiting_client: 'warn', completed: 'ok', blocked: 'warn' };

const MILESTONE_LABEL = { paid: 'Paid', due: 'Due now', upcoming: 'Upcoming', void: 'Void' };
const MILESTONE_TONE = { paid: 'ok', due: 'warn', upcoming: 'muted', void: 'muted' };
const MILESTONE_ICON = { ok: 'paid', warn: 'due', info: 'due', muted: 'upcoming' };

const ONBOARDING_FIELDS = [
  { key: 'business_name', label: 'Business or store name', placeholder: 'Not sure yet? Leave blank', type: 'text' },
  { key: 'niche', label: 'Niche or product category', placeholder: 'e.g. home fitness, pet accessories, beauty', required: true },
  { key: 'budget', label: 'Budget for products and ads', placeholder: 'e.g. $500 - $1,500', required: true },
  { key: 'target_country', label: 'Target country / market', placeholder: 'e.g. United Kingdom, United States', required: true },
  { key: 'brand_direction', label: 'Brand direction and style', placeholder: 'Colors, mood, brands you admire, do/don&rsquo;t wants', area: true },
  { key: 'liked_stores', label: 'Stores or websites you like', placeholder: 'Paste links or names, one per line', area: true },
  { key: 'product_interests', label: 'Products or categories you are interested in', placeholder: 'List any products you want us to consider', area: true },
  { key: 'goals', label: 'Goals for the next 90 days', placeholder: 'Revenue target, launch timing, number of products...', area: true },
  { key: 'existing_store_url', label: 'Existing store or website', placeholder: 'https://...' },
  { key: 'notes', label: 'Anything else we should know', placeholder: 'Questions, constraints, accounts, preferences', area: true }
];

function head(meta) {
  return `<div class="ws-view-head"><span class="ws-eyebrow">Client Workspace</span><h2>${esc(meta.label)}</h2><p>${esc(meta.description || '')}</p></div>`;
}

function progressBar(done, total) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return `<div class="ws-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>`;
}

function stageState(status, hasPendingApproval) {
  if (status === 'completed') return { key: 'completed', label: 'Done', tone: 'ok' };
  if (hasPendingApproval || status === 'waiting_client') return { key: 'waiting_client', label: 'Needs your decision', tone: 'warn' };
  if (status === 'blocked') return { key: 'blocked', label: 'Waiting for Nexatech', tone: 'warn' };
  if (status === 'in_progress') return { key: 'in_progress', label: 'In progress', tone: 'info' };
  return { key: 'pending', label: 'Not started', tone: 'muted' };
}

function stageBadgeHtml(state) {
  return `<span class="ws-badge ws-badge-${state.tone}">${esc(state.label)}</span>`;
}

function milestoneBadge(status) {
  const key = String(status || 'upcoming');
  return `<span class="ws-badge ws-badge-${MILESTONE_TONE[key] || 'muted'}">${esc(MILESTONE_LABEL[key] || key.replace(/_/g, ' '))}</span>`;
}

function orderedStages(data) {
  const stages = data.stages || [];
  const byKey = new Map(stages.map((stage) => [stage.key, stage]));
  const ordered = STAGE_ORDER.map((key) => byKey.get(key)).filter(Boolean);
  for (const stage of stages) {
    if (!STAGE_ORDER.includes(stage.key)) ordered.push(stage);
  }
  return ordered;
}

function approvalStage(kind) {
  const key = String(kind || '').toLowerCase();
  if (key === 'niche') return 'niche';
  if (key === 'product' || key === 'products') return 'products';
  if (key === 'design' || key === 'designs') return 'design';
  if (key === 'document' || key === 'documents' || key === 'supplier' || key === 'suppliers') return 'suppliers';
  return 'launch';
}

function onboardingProgress(data) {
  const d = data || {};
  const required = ['niche', 'budget', 'target_country'];
  const filled = required.filter((k) => String(d[k] || '').trim()).length;
  const optional = ONBOARDING_FIELDS.filter((f) => !f.required && String(d[f.key] || '').trim()).length;
  return { done: filled, total: required.length, pct: Math.round(((filled / required.length) * 70) + ((optional / (ONBOARDING_FIELDS.length - required.length)) * 30)) };
}

function isHandoverDone(ctx) {
  return !!(ctx.data.summary?.handover_done || ctx.data.project?.handover_completed_at);
}

function nextMilestone(ctx) {
  const list = ctx.data.payments?.milestones || [];
  return list.find((m) => m.status === 'due') || list.find((m) => m.status === 'upcoming') || null;
}

function primaryAction(ctx) {
  const s = ctx.data.summary || {};
  const pay = ctx.data.payments || {};
  const due = (pay.milestones || []).find((m) => m.status === 'due');
  if (due) {
    return {
      tag: 'Payment due', title: `Pay ${due.label}`, text: `${due.amount_text || ''} is due now. ${due.description || due.due_text || ''}`.trim(),
      cta: 'Go to Payments', view: 'payments', secondary: { label: 'Message the team', view: 'messages' }
    };
  }
  if (Number(s.pending_approvals) > 0) {
    const n = Number(s.pending_approvals);
    return {
      tag: 'Needs your decision', title: `${n} item${n === 1 ? '' : 's'} waiting for your approval`,
      text: 'Review what the team prepared, then approve or request changes so the build keeps moving.',
      cta: 'Review in Build', view: 'build', focus: 'ws-approvals'
    };
  }
  if (!s.onboarding_complete) {
    return {
      tag: 'Start here', title: 'Complete your project brief',
      text: 'Tell us your niche, budget and target market so the team can begin research.',
      cta: 'Complete brief', view: 'build', focus: 'ws-brief'
    };
  }
  if (!isHandoverDone(ctx)) {
    const stage = orderedStages(ctx.data).find((st) => st.status !== 'completed') || {};
    const title = stage.title ? `Next stage: ${stage.title}` : 'Your store is taking shape';
    return {
      tag: 'In progress', title,
      text: stage.description || 'Follow each stage in Build to see what is done, what is in progress and what comes next.',
      cta: 'Open Build', view: 'build'
    };
  }
  return {
    tag: 'Store live', title: 'Your store is handed over',
    text: 'Open training, support and referral tools in More, or check your payment records in Payments.',
    cta: 'Open More', view: 'more', secondary: { label: 'Payments', view: 'payments' }
  };
}

function renderHome(ctx) {
  const p = ctx.data.project || {};
  const s = ctx.data.summary || {};
  const pay = ctx.data.payments || {};
  const stages = orderedStages(ctx.data);
  const pendingByStage = new Map();
  for (const a of ctx.data.approvals || []) {
    if (a.status !== 'pending') continue;
    const stage = approvalStage(a.kind);
    pendingByStage.set(stage, (pendingByStage.get(stage) || 0) + 1);
  }
  const doneStages = stages.filter((st) => st.status === 'completed').length;
  const current = stages.find((st) => st.status === 'in_progress') || stages.find((st) => st.status !== 'completed') || stages[stages.length - 1] || {};
  const action = primaryAction(ctx);
  const latest = (ctx.data.timeline || []).slice(0, 3);
  const due = (pay.milestones || []).find((m) => m.status === 'due');
  const next = nextMilestone(ctx);
  const days = p.days_remaining;
  const daysLine = days == null ? 'Launch date not set yet' : days > 0 ? `${days} day${days === 1 ? '' : 's'} to estimated launch` : days === 0 ? 'Estimated launch is today' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} past estimated launch`;
  return `<div class="ws-view-head ws-home-head">
    <span class="ws-eyebrow">Client Workspace</span>
    <h2>${esc(p.package_name ? 'Your ' + p.package_name + ' build' : 'Welcome to your Workspace')}</h2>
    <p>${esc(daysLine)}${p.start_date ? ` · Started ${esc(dateTime(p.start_date).split(',')[0])}` : ''}${p.launch_date ? ` · Target ${esc(dateTime(p.launch_date).split(',')[0])}` : ''}</p>
  </div>
  <section class="ws-card ws-next-card ws-next-${due ? 'warn' : 'ok'}">
    <div class="ws-next-copy">
      <span class="ws-card-tag">${esc(action.tag)}</span>
      <h3>${esc(action.title)}</h3>
      <p>${esc(action.text)}</p>
      <div class="ws-card-actions">
        ${action.focus
          ? `<a class="ws-btn ws-btn-primary" href="#build" data-ws-view="build" data-ws-focus="${esc(action.focus)}">${esc(action.cta)}</a>`
          : `<a class="ws-btn ws-btn-primary" href="#${esc(action.view)}" data-ws-view="${esc(action.view)}">${esc(action.cta)}</a>`}
        ${action.secondary ? (action.secondary.view === 'messages'
          ? `<a class="ws-btn ws-btn-ghost" href="/workspace/messages">${esc(action.secondary.label)}</a>`
          : `<a class="ws-btn ws-btn-ghost" href="#${esc(action.secondary.view)}" data-ws-view="${esc(action.secondary.view)}">${esc(action.secondary.label)}</a>`) : ''}
      </div>
    </div>
    <dl class="ws-details ws-overview-facts">
      <div><dt>Current stage</dt><dd>${esc(current.title || 'Project kickoff')}</dd></div>
      <div><dt>Package</dt><dd>${esc(p.package_name || 'Not confirmed')}</dd></div>
      <div><dt>Paid so far</dt><dd>${esc(money(s.paid_cents, pay.currency || p.currency || 'USD'))}</dd></div>
      <div><dt>Balance</dt><dd>${s.payment_scheduled ? esc(money(s.balance_cents, 'USD')) : esc(money(s.balance_cents, p.currency || 'USD'))}</dd></div>
    </dl>
  </section>
  ${due ? `<section class="ws-card ws-inline-pay-banner">
    <div><span class="ws-card-tag">Payment due now</span><b>${esc(due.label)} — ${esc(due.amount_text || '')}</b><p>${esc(due.description || due.due_text || 'Pay online to keep your project on track for handover.')}</p></div>
    <a class="ws-btn ws-btn-primary ws-btn-sm" href="#payments" data-ws-view="payments">Go to Payments</a>
  </section>` : ''}
  <div class="ws-grid ws-home-grid">
    <section class="ws-card">
      <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Build progress</span><h3>${doneStages} of ${stages.length || 5} stages complete</h3></div><span class="ws-badge">${Math.round((doneStages / (stages.length || 5)) * 100)}%</span></div>
      ${progressBar(doneStages, stages.length || 5)}
      <div class="ws-stage-mini">${stages.map((st) => {
        const state = stageState(st.status, pendingByStage.get(st.key));
        return `<div class="ws-stage-mini-row"><span>${esc((STAGE_META[st.key]?.title || st.title))}</span>${stageBadgeHtml(state)}</div>`;
      }).join('')}</div>
      <div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="#build" data-ws-view="build">Open Build</a></div>
    </section>
    <section class="ws-card">
      <span class="ws-card-tag">Payments</span>
      <h3>${next ? (next.status === 'due' ? `${esc(next.label)} due now` : `Next: ${esc(next.label)}`) : 'No payment scheduled'}</h3>
      ${pay.payment_scheduled
        ? `<p>${next ? `${esc(money(next.amount_cents, 'USD'))} · ${esc(next.description || next.due_text || '')}` : 'All scheduled milestones are paid.'}</p>
           <div class="ws-details ws-payment-mini"><div><dt>Plan total</dt><dd>${esc(money(pay.total_cents, 'USD'))}</dd></div><div><dt>Paid</dt><dd>${esc(money(pay.paid_cents, 'USD'))}</dd></div><div><dt>Balance</dt><dd>${esc(money(pay.balance_cents, 'USD'))}</dd></div></div>`
        : `<p>Your package is billed by invoice. Your balance and invoices are in Payments.</p>`}
      <div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="#payments" data-ws-view="payments">${due ? 'Pay now' : 'View Payments'}</a></div>
    </section>
  </div>
  <div class="ws-grid">
    <section class="ws-card">
      <span class="ws-card-tag">Latest updates</span>
      <h3>What&rsquo;s new</h3>
      ${latest.length ? `<ul class="ws-update-list">${latest.map((t) => `<li><span>${esc(dateTime(t.created_at))}</span><b>${esc(t.title)}</b>${t.body ? `<p>${esc(t.body)}</p>` : ''}</li>`).join('')}</ul>` : '<p>No updates yet. Your project activity will appear here as soon as work begins.</p>'}
      <div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="#build" data-ws-view="build" data-ws-focus="ws-activity">Full activity</a></div>
    </section>
    <section class="ws-card">
      <span class="ws-card-tag">Need something?</span>
      <h3>Talk to the team</h3>
      <p>Send a message, share a file or review your agreement in More. Build work keeps moving while scheduled payments wait, but launch and handover need the pre-launch milestone paid.</p>
      <div class="ws-card-actions">
        <a class="ws-btn ws-btn-primary ws-btn-sm" href="/workspace/messages">Messages</a>
        <a class="ws-btn ws-btn-ghost ws-btn-sm" href="#more" data-ws-view="more">More tools</a>
      </div>
    </section>
  </div>`;
}

function renderBrief(ctx) {
  const o = ctx.data.onboarding || {};
  const values = o.data || {};
  const indexed = onboardingProgress(values);
  const fields = `<div class="ws-form-grid">
    ${ONBOARDING_FIELDS.map((f) => `<label class="ws-field ${f.area ? 'ws-field-wide' : ''}">
      <span>${esc(f.label)}${f.required ? ' *' : ''}</span>
      ${f.area ? `<textarea name="${f.key}" rows="${f.key === 'notes' || f.key === 'brand_direction' ? 4 : 3}" placeholder="${esc(f.placeholder || '')}">${esc(values[f.key] || '')}</textarea>` : `<input name="${f.key}" type="text" value="${esc(values[f.key] || '')}" placeholder="${esc(f.placeholder || '')}" ${f.key === 'existing_store_url' ? 'inputmode="url"' : ''}>`}
    </label>`).join('')}
  </div>
  <div class="ws-form-foot">
    <span class="ws-save-status" id="ws-onboarding-status" role="status">${o.updated_at ? `Last saved ${esc(dateTime(o.updated_at))}` : 'Not saved yet'}</span>
    <button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save brief</button>
  </div>`;
  if (o.complete) {
    return `<details class="ws-build-brief" id="ws-brief">
      <summary><div><span class="ws-card-tag">Project brief</span><b>Brief complete — ${esc(values.niche || 'your niche')}</b></div><span class="ws-badge ws-badge-ok">Completed</span></summary>
      <form class="ws-form" id="ws-onboarding-form" novalidate>${fields}</form>
    </details>`;
  }
  return `<section class="ws-build-brief" id="ws-brief">
    <div class="ws-block-head"><div><span class="ws-card-tag">Project brief</span><b>Tell us about your project</b></div><span class="ws-badge ws-badge-warn">${indexed.pct}% complete</span></div>
    <p class="ws-muted">Fields marked * are required to start research. Answers save automatically as you type.</p>
    <form class="ws-form" id="ws-onboarding-form" novalidate>${fields}</form>
  </section>`;
}

function renderApprovalsBlock(ctx, list) {
  if (!list.length) return '';
  const pending = list.filter((a) => a.status === 'pending').length;
  return `<div class="ws-build-approvals" id="ws-approvals">
    <div class="ws-block-head"><div><span class="ws-card-tag">Your review</span><b>${pending ? `${pending} waiting for your decision` : 'Approval history'}</b></div></div>
    ${list.map((a) => approvalCard(a, ctx)).join('')}
  </div>`;
}

function renderStoreAccessBlock(ctx) {
  const a = ctx.data.store_access || {};
  return `<div class="ws-build-access" id="ws-store-access">
    <div class="ws-block-head"><div><span class="ws-card-tag">Store access</span><b>${a.updated_at ? 'Your access details' : 'Invite Nexatech safely'}</b></div>${a.updated_at ? badge(a.status || 'requested', (a.status || 'requested').replace(/_/g, ' ')) : ''}</div>
    <p class="ws-muted">Never share your store password. Invite Nexatech as a staff or collaborator account and add the details here.</p>
    ${a.updated_at ? `<dl class="ws-details ws-access-facts"><div><dt>Store URL</dt><dd>${esc(a.store_url || '-')}</dd></div><div><dt>Platform</dt><dd>${esc(a.platform || 'Not specified')}</dd></div><div><dt>Collaborator</dt><dd>${esc(a.collaborator_email || 'Not provided')}</dd></div>${a.admin_note ? `<div><dt>Note from Nexatech</dt><dd>${esc(a.admin_note)}</dd></div>` : ''}</dl>` : ''}
    <form class="ws-form" id="ws-store-access-form" novalidate>
      <div class="ws-form-grid">
        <label class="ws-field ws-field-wide"><span>Store URL *</span><input type="url" name="store_url" required value="${esc(a.store_url || '')}" placeholder="https://your-store.com" autocomplete="url"></label>
        <label class="ws-field"><span>Platform</span><input type="text" name="platform" value="${esc(a.platform || '')}" placeholder="Shopify, WooCommerce..." list="ws-platform-list"><datalist id="ws-platform-list"><option value="Shopify"><option value="WooCommerce"><option value="Wix"><option value="Squarespace"><option value="Other"></datalist></label>
        <label class="ws-field"><span>Collaborator email *</span><input type="email" name="collaborator_email" required value="${esc(a.collaborator_email || '')}" placeholder="Email you invited as staff/collaborator"></label>
        <label class="ws-field ws-field-wide"><span>Note <em>optional</em></span><textarea name="client_note" rows="2" maxlength="1000" placeholder="Any access steps or restrictions we should know about">${esc(a.client_note || '')}</textarea></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-store-access-status" role="status"></span><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save access details</button></div>
    </form>
  </div>`;
}

function renderHandoverBlock(ctx) {
  const items = ctx.data.handover || [];
  const done = items.filter((i) => i.status === 'completed').length;
  const cats = {};
  for (const item of items) {
    const c = item.category || 'launch';
    if (!cats[c]) cats[c] = [];
    cats[c].push(item);
  }
  const labels = { launch: 'Launch setup', ownership: 'Ownership', training: 'Training', general: 'General' };
  const pay = ctx.data.payments || {};
  const handoverDone = isHandoverDone(ctx);
  const blockAlert = pay.handover_blocked && !handoverDone
    ? `<div class="ws-inline-note ws-inline-note-warn" role="status"><b>Final payment needed before handover.</b> Build and testing can continue, but handover is marked complete only after the pre-launch milestone is paid. <a href="#payments" data-ws-view="payments">Go to Payments</a></div>`
    : '';
  return `<div class="ws-build-handover" id="ws-handover">
    ${blockAlert}
    <div class="ws-block-head"><div><span class="ws-card-tag">Launch checklist</span><b>${done} of ${items.length} handover items complete</b></div>${handoverDone ? badge('completed', 'Handover complete') : badge('pending', 'In progress')}</div>
    ${progressBar(done, items.length)}
    ${items.length ? Object.keys(cats).map((cat) => `<div class="ws-handover-group">
      <span class="ws-card-tag">${esc(labels[cat] || cat)}</span>
      ${cats[cat].map((item) => `<div class="ws-check-item">
        <span class="ws-check-mark ${item.status === 'completed' ? 'is-done' : ''}" aria-hidden="true">${item.status === 'completed' ? '&#10003;' : ''}</span>
        <div><b>${esc(item.title)}</b>${item.description ? `<p>${esc(item.description)}</p>` : ''}${item.completed_at ? `<small>Completed ${esc(dateTime(item.completed_at))}</small>` : ''}</div>
        ${badge(item.status, item.status === 'completed' ? 'Done' : 'Pending')}
      </div>`).join('')}
    </div>`).join('') : '<p class="ws-muted">Your launch checklist will appear here near handover.</p>'}
  </div>`;
}

function renderBuildActivity(ctx) {
  const items = ctx.data.timeline || [];
  if (!items.length) return `<div class="ws-build-activity" id="ws-activity"><div class="ws-block-head"><div><span class="ws-card-tag">Activity</span><b>Project updates</b></div></div><p class="ws-muted">Milestones and updates from the team will appear here as your project progresses.</p></div>`;
  return `<section class="ws-build-activity" id="ws-activity">
    <div class="ws-block-head"><div><span class="ws-card-tag">Activity</span><b>Project updates</b></div><span class="ws-badge ws-badge-muted">${items.length}</span></div>
    <ul class="ws-update-list">${items.slice(0, 12).map((t) => `<li><span>${esc(dateTime(t.created_at))}</span><b>${esc(t.title)}</b>${t.body ? `<p>${esc(t.body)}</p>` : ''}</li>`).join('')}</ul>
  </section>`;
}

function renderBuild(ctx) {
  const stages = orderedStages(ctx.data);
  const approvals = ctx.data.approvals || [];
  const pendingByStage = new Map();
  for (const a of approvals) {
    if (a.status !== 'pending') continue;
    const stage = approvalStage(a.kind);
    pendingByStage.set(stage, (pendingByStage.get(stage) || 0) + 1);
  }
  const done = stages.filter((st) => st.status === 'completed').length;
  const cards = stages.map((st) => {
    const meta = STAGE_META[st.key] || { num: String((st.sort_order ?? 0) + 1).padStart(2, '0'), icon: 'progress', title: st.title || 'Stage', text: st.description || '' };
    const stageApprovals = approvals.filter((a) => approvalStage(a.kind) === st.key);
    const state = stageState(st.status, pendingByStage.get(st.key));
    const inline = [
      st.key === 'niche' ? renderBrief(ctx) : '',
      renderApprovalsBlock(ctx, stageApprovals),
      st.key === 'suppliers' ? renderStoreAccessBlock(ctx) : '',
      st.key === 'launch' ? renderHandoverBlock(ctx) : ''
    ].filter(Boolean).join('');
    return `<article class="ws-card ws-stage-card ws-stage-${esc(st.status || 'pending')}" id="stage-${esc(st.key)}" data-stage="${esc(st.key)}">
      <div class="ws-stage-num">${esc(meta.num || String((st.sort_order ?? 0) + 1).padStart(2, '0'))}</div>
      <div class="ws-stage-body">
        <div class="ws-stage-top"><div><span class="ws-card-tag">Step ${esc(meta.num || '')}</span><h3>${esc(meta.title || st.title)}</h3></div>${stageBadgeHtml(state)}</div>
        <p>${esc(st.description || meta.text || '')}</p>
        ${st.admin_note ? `<div class="ws-admin-note"><b>Note from Nexatech</b><p>${esc(st.admin_note)}</p></div>` : ''}
        ${inline ? `<div class="ws-build-inline">${inline}</div>` : ''}
        <div class="ws-stage-meta">${st.started_at ? `<span>Started ${esc(dateTime(st.started_at))}</span>` : ''}${st.completed_at ? `<span>Completed ${esc(dateTime(st.completed_at))}</span>` : ''}</div>
      </div>
    </article>`;
  }).join('');
  return `${head(ctx.meta)}
  <section class="ws-card ws-build-summary">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Your build</span><h3>${done} of ${stages.length || 5} stages complete</h3></div><span class="ws-badge">${Math.round((done / (stages.length || 5)) * 100)}%</span></div>
    ${progressBar(done, stages.length || 5)}
    <p>Each stage is run by the Nexatech team. Your brief, approvals, store access and launch checklist live right beside the stage where you need them.</p>
    <div class="ws-build-jump">${stages.map((st) => `<a class="ws-jump-chip" href="#stage-${esc(st.key)}" data-ws-jump="stage-${esc(st.key)}">${esc(STAGE_META[st.key]?.title || st.title)}</a>`).join('')}</div>
  </section>
  <div class="ws-stage-list">${cards || emptyCard(ctx.iconSvg, 'progress', 'No stages yet', 'Your build stages will appear here once your project is set up.')}</div>
  <section class="ws-card ws-build-timeline">${renderBuildActivity(ctx)}</section>`;
}

function milestoneActions(m) {
  const payable = m.payable || ['due', 'upcoming'].includes(m.status);
  const invoice = m.invoice_pdf_url
    ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(m.invoice_pdf_url)}" target="_blank" rel="noopener">${m.invoice_status === 'paid' ? 'View receipt' : 'View invoice'}</a>`
    : '';
  const request = payable && !m.invoice_pdf_url
    ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="/workspace/messages">Request invoice</a>`
    : '';
  return `${payable ? `<button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-pay-milestone="${esc(m.id)}">Pay now ${esc(m.amount_text || '')}</button>` : ''}${invoice}${request}`;
}

function renderPayments(ctx) {
  const p = ctx.data.project || {};
  const s = ctx.data.summary || {};
  const pay = ctx.data.payments || {};
  const milestones = pay.milestones || [];
  const invoices = ctx.data.invoices || [];
  const scheduled = !!pay.scheduled && milestones.length > 0;
  const currency = scheduled ? 'USD' : (p.currency || 'USD');
  const total = scheduled ? pay.total_cents : s.total_cents;
  const paid = scheduled ? pay.paid_cents : s.paid_cents;
  const balance = scheduled ? pay.balance_cents : s.balance_cents;
  const dueCents = Number(pay.due_cents) || 0;
  const next = nextMilestone(ctx);
  return `${head(ctx.meta)}
  <div class="ws-stats ws-stats-4">
    <div class="ws-stat"><span>Plan total</span><b>${esc(money(total, currency))}</b><small>${esc(p.package_name || 'Package not confirmed')}${scheduled ? ' · USD' : ''}</small></div>
    <div class="ws-stat"><span>Paid to date</span><b>${esc(money(paid, currency))}</b><small>Recorded payments</small></div>
    <div class="ws-stat"><span>Balance</span><b>${esc(money(balance, currency))}</b><small>${balance > 0 ? 'Remaining on your plan' : 'Nothing outstanding'}</small></div>
    <div class="ws-stat"><span>Due now</span><b>${esc(money(dueCents, currency))}</b><small>${dueCents > 0 ? 'Ready to pay online' : 'No milestone due now'}</small></div>
  </div>
  ${Number(pay.due_cents) > 0 ? `<section class="ws-card ws-payment-due">
    <div><span class="ws-card-tag">Payment due now</span><b>${esc(next?.label || 'Next milestone')} — ${esc(money(pay.due_cents, 'USD'))}</b><p>Pay online with card, bank transfer, USSD or wallet, or use the invoice from Nexatech. Your balance updates as soon as payment confirms.</p></div>
  </section>` : ''}
  <section class="ws-card" id="ws-next-payment">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Payment schedule</span><h3>${scheduled ? 'Your milestone payments' : 'Invoices and receipts'}</h3></div>${scheduled ? `<span class="ws-badge ws-badge-${pay.handover_blocked ? 'warn' : 'ok'}">${pay.handover_blocked ? 'Pre-launch payment open' : 'All milestones paid'}</span>` : ''}</div>
    ${scheduled ? `<p class="ws-muted">Milestone amounts are in USD and split from your locked plan total. Build work continues while a scheduled milestone is unpaid; only launch and handover wait for the pre-launch milestone.</p>
      <div class="ws-milestone-list">${milestones.map((m) => `<article class="ws-card ws-milestone-card ws-ms-${esc(m.status || 'upcoming')}" data-milestone-id="${esc(m.id)}">
        <div class="ws-ms-main">
          <div class="ws-ms-top"><div><span class="ws-card-tag">${esc(m.label || m.key)} · ${Number(m.percent) || 0}%</span><b>${esc(m.amount_text || money(m.amount_cents, 'USD'))}</b></div>${milestoneBadge(m.status)}</div>
          <p>${esc(m.description || m.due_text || '')}</p>
          <small>${m.status === 'paid' ? `Paid${m.paid_at ? ' ' + esc(dateTime(m.paid_at)) : ''}${m.payment_method ? ' · ' + esc(m.payment_method) : ''}${m.order_ref ? ' · ' + esc(m.order_ref) : ''}` : `${m.due_date ? 'Due date: ' + esc(dateTime(m.due_date).split(',')[0]) + ' · ' : ''}${m.blocking ? 'Required before launch and handover' : 'Payable when this step is reached'}`}</small>
        </div>
        <div class="ws-ms-side">${milestoneActions(m)}</div>
      </article>`).join('')}</div>`
      : `<p class="ws-muted">Your package is billed by invoice. Any invoices and receipts appear below.</p>`}
  </section>
  <section class="ws-card">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Receipts</span><h3>Invoices</h3></div></div>
    ${invoices.length ? `<div class="ws-invoice-list">${invoices.map((inv) => `<div class="ws-invoice-row">
      <div class="ws-invoice-main"><div class="ws-badge-row"><b>${esc(inv.number)}</b>${badge(inv.status, inv.status)}</div><p>${esc(inv.description || 'Client Workspace services')}</p><small>${inv.issued_at ? `Issued ${esc(dateTime(inv.issued_at))}` : ''}${inv.due_date ? ` &middot; Due ${esc(dateTime(inv.due_date).split(',')[0])}` : ''}${inv.paid_at ? ` &middot; Paid ${esc(dateTime(inv.paid_at))}` : ''}${inv.payment_method ? ` &middot; ${esc(inv.payment_method)}` : ''}</small>${inv.notes ? `<small>${esc(inv.notes)}</small>` : ''}</div>
      <div class="ws-invoice-side"><b>${esc(money(inv.amount_cents, inv.currency || currency))}</b>${inv.status === 'void' || inv.status === 'draft' ? '' : `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(inv.pdf_url)}" target="_blank" rel="noopener">Download PDF</a>`}</div>
    </div>`).join('')}</div>` : emptyCard(ctx.iconSvg, 'billing', 'No invoices yet', 'Invoices and receipts will appear here once issued.')}
  </section>
  <section class="ws-card ws-card-soft"><span class="ws-card-tag">Payment help</span><h3>Need a receipt or a different payment method?</h3><p>If you prefer a bank transfer or manual invoice, message the team and we will send one to your email. You can also email <a href="mailto:${esc(ctx.data.settings?.support_email || 'support@nexatechds.com')}">${esc(ctx.data.settings?.support_email || 'support@nexatechds.com')}</a>.</p><div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="/workspace/messages">Message the team</a></div></section>`;
}

function withBack(html) {
  return String(html || '').replace('<div class="ws-view-head">', '<div class="ws-view-head"><a class="ws-back-link" href="#more" data-ws-view="more">← More</a>');
}

function renderFilesTool(ctx) {
  const files = ctx.data.files || [];
  const mine = files.filter((f) => f.uploaded_by_role === 'client');
  const their = files.filter((f) => f.uploaded_by_role !== 'client');
  const fileList = (list, emptyText) => {
    if (!list.length) return `<p class="ws-muted">${emptyText}</p>`;
    return `<div class="ws-file-list">${list.map((f) => {
      const url = imageUrl(f.url) || (String(f.url || '').startsWith('/api/workspace/files/') ? f.url : '');
      const link = url ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(url)}" target="_blank" rel="noopener" download>Download</a>` : '';
      return `<div class="ws-file-row">
        <span class="ws-file-icon" aria-hidden="true">${esc((String(f.name || 'file').split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span>
        <div class="ws-file-meta"><b>${esc(f.name)}</b><small>${esc(f.category || 'file')} &middot; ${Number(f.size) ? esc(Math.max(1, Math.round(Number(f.size) / 1024))) + ' KB' : 'Link'} &middot; ${f.uploaded_by_role === 'client' ? 'Shared by you' : 'From Nexatech'} &middot; ${esc(dateTime(f.created_at))}</small>${f.description ? `<p>${esc(f.description)}</p>` : ''}</div>
        ${link}
      </div>`;
    }).join('')}</div>`;
  };
  return `${withBack(head(ctx.meta))}
  <section class="ws-card ws-upload-card">
    <span class="ws-card-tag">Share a file</span>
    <h3>Upload brand assets or documents</h3>
    <p>PDF, image, Office document, text or CSV. Maximum 10MB per file. Files are private to your Workspace.</p>
    <form id="ws-file-form" class="ws-form" novalidate>
      <div class="ws-form-grid">
        <label class="ws-field"><span>File *</span><input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.rtf"></label>
        <label class="ws-field"><span>Category</span><select name="category"><option value="brand">Brand assets</option><option value="document">Document</option><option value="product">Product info</option><option value="other">Other</option></select></label>
        <label class="ws-field ws-field-wide"><span>Description <em>optional</em></span><input type="text" name="description" maxlength="500" placeholder="What is this file for?"></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" id="ws-file-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Upload file</button></div>
    </form>
  </section>
  <section class="ws-card"><span class="ws-card-tag">From Nexatech</span><h3>Deliverables and resources</h3>${fileList(their, 'No files from the team yet.')}</section>
  <section class="ws-card"><span class="ws-card-tag">Your uploads</span><h3>Files you shared</h3>${fileList(mine, 'You have not uploaded any files yet.')}</section>`;
}

function renderMoreHub(ctx) {
  const done = isHandoverDone(ctx);
  const cards = [
    { id: 'more-files', icon: 'files', title: 'Files', text: 'Deliverables from Nexatech and files you share.', tag: `${(ctx.data.files || []).length} files` },
    { id: 'more-contract', icon: 'contract', title: 'Contract', text: 'Read your scope, timeline and refund policy, then sign online.', tag: ctx.data.contract?.status === 'signed' ? 'Signed' : ctx.data.contract ? 'Review' : 'Preparing' }
  ];
  if (done) {
    cards.push(
      { id: 'more-support', icon: 'support', title: 'Support', text: 'Open and track support tickets during your support window.', tag: ctx.data.support?.open ? `${ctx.data.support.remaining_days} days left` : 'Open' },
      { id: 'more-learn', icon: 'learn', title: 'Learn', text: 'Walkthroughs, first-order guide and the ad playbook.', tag: `${(ctx.data.learn?.resources || []).length} resources` },
      { id: 'more-refer', icon: 'refer', title: 'Refer & Review', text: 'Share your referral link and leave an honest review.', tag: ctx.data.review ? 'Reviewed' : 'Open' }
    );
  }
  cards.push({ id: 'account', icon: 'account', title: 'Account', text: 'Your account details, email status and sign-in method.', tag: 'Settings' });
  return `${head(ctx.meta)}
  <div class="ws-more-grid">${cards.map((c) => `<a class="ws-card ws-more-card" href="#${esc(c.id)}" data-ws-view="${esc(c.id)}">
    <span class="ws-more-icon" aria-hidden="true">${ctx.iconSvg(c.icon, 24)}</span>
    <div class="ws-more-copy"><span class="ws-card-tag">${esc(c.tag)}</span><h3>${esc(c.title)}</h3><p>${esc(c.text)}</p></div>
    <span class="ws-more-arrow" aria-hidden="true">→</span>
  </a>`).join('')}</div>
  ${done ? '' : `<section class="ws-card ws-card-soft"><span class="ws-card-tag">After handover</span><h3>Support, training and referrals unlock at handover</h3><p>Once your store is live and handed over, those tools will appear here automatically.</p></section>`}`;
}

const MORE_TOOLS = { 'more-contract': 'contract', 'more-support': 'support', 'more-learn': 'learn', 'more-refer': 'refer' };

export function hasBuyerView(id) {
  return ['home', 'build', 'payments', 'more'].includes(id) || id === 'more-files' || !!MORE_TOOLS[id];
}

export function renderBuyerView(id, ctx) {
  if (id === 'home') return renderHome(ctx);
  if (id === 'build') return renderBuild(ctx);
  if (id === 'payments') return renderPayments(ctx);
  if (id === 'more') return renderMoreHub(ctx);
  if (id === 'more-files') return renderFilesTool(ctx);
  const tool = MORE_TOOLS[id];
  if (tool && hasActionView(tool)) return withBack(renderActionView(tool, ctx));
  return '';
}

export function mountBuyerView(id, ctx) {
  if (id === 'build') return mountBuild(ctx);
  if (id === 'payments') return mountPayments(ctx);
  if (id === 'more-files') return mountFilesTool(ctx);
  const tool = MORE_TOOLS[id];
  if (tool && hasActionView(tool)) return mountActionView(tool, ctx);
  return () => {};
}

function bindOnboarding(ctx) {
  const form = ctx.root.querySelector('#ws-onboarding-form');
  if (!form) return () => {};
  const status = form.querySelector('#ws-onboarding-status');
  let timer = null;
  const collect = () => Object.fromEntries(new FormData(form).entries());
  const save = async () => {
    clearTimeout(timer); timer = null;
    if (status) status.textContent = 'Saving...';
    try {
      await ctx.mutate('/api/workspace/onboarding', { method: 'PUT', body: collect() });
      if (status) status.textContent = 'Saved just now';
    } catch (error) {
      if (status) status.textContent = 'Could not save - try again';
      ctx.notify(error.message || 'Could not save your onboarding answers.', true);
    }
  };
  form.addEventListener('input', () => {
    if (status) status.textContent = 'Unsaved changes...';
    clearTimeout(timer); timer = setTimeout(save, 1200);
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); save(); });
  return () => { if (timer) clearTimeout(timer); };
}

function bindStoreAccess(ctx) {
  const form = ctx.root.querySelector('#ws-store-access-form');
  if (!form) return;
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
}

function mountBuild(ctx) {
  const cleanupOnboarding = bindOnboarding(ctx);
  bindStoreAccess(ctx);
  bindApprovalDecisions(ctx.root, ctx);
  return () => { if (typeof cleanupOnboarding === 'function') cleanupOnboarding(); };
}

function mountPayments(ctx) {
  ctx.root.querySelectorAll('[data-pay-milestone]').forEach((btn) => btn.addEventListener('click', async () => {
    const id = btn.dataset.payMilestone;
    if (!id) return;
    const card = btn.closest('[data-milestone-id]');
    const buttons = card ? [...card.querySelectorAll('button')] : [btn];
    buttons.forEach((b) => { b.disabled = true; });
    setButtonLoading(btn, true, 'Opening checkout...');
    try {
      const res = await ctx.mutate(`/api/workspace/payments/milestones/${encodeURIComponent(id)}/checkout`, { method: 'POST', body: {} });
      if (!res?.checkout_url) throw new Error('Could not start checkout.');
      location.href = res.checkout_url;
    } catch (error) {
      buttons.forEach((b) => { b.disabled = false; });
      setButtonLoading(btn, false);
      ctx.notify(error.message || 'Could not start this payment.', true);
    }
  }));
  return () => {};
}

function mountFilesTool(ctx) {
  const form = ctx.root.querySelector('#ws-file-form');
  if (!form) return () => {};
  const status = form.querySelector('#ws-file-status');
  const button = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = form.querySelector('input[type="file"]')?.files?.[0];
    if (!file) { ctx.notify('Choose a file to upload.', true); return; }
    if (file.size > 10 * 1024 * 1024) { ctx.notify('That file is larger than 10MB. Choose a smaller file.', true); return; }
    setButtonLoading(button, true, 'Uploading...');
    if (status) status.textContent = 'Reading ' + file.name + '...';
    try {
      const payload = await fileToBase64(file);
      await ctx.mutate('/api/workspace/files', { method: 'POST', body: { ...payload, category: form.querySelector('[name="category"]')?.value || 'brand', description: form.querySelector('[name="description"]')?.value || '' } });
      ctx.notify('File uploaded.');
      await ctx.reload();
    } catch (error) {
      if (status) status.textContent = '';
      ctx.notify(error.message || 'Could not upload the file.', true);
      setButtonLoading(button, false);
    }
  });
  return () => {};
}
