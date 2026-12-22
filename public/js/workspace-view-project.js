import { setButtonLoading } from './workspace-common.js';
import { esc, money, dateTime, badge, fileToBase64, emptyCard, imageUrl } from './workspace-view-shared.js';

function head(meta) {
  return `<div class="ws-view-head"><span class="ws-eyebrow">Client Workspace</span><h2>${esc(meta.label)}</h2><p>${esc(meta.description)}</p></div>`;
}

function progressBar(done, total) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return `<div class="ws-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>`;
}

function renderOverview(ctx) {
  const { data, meta, iconSvg } = ctx;
  const p = data.project || {};
  const s = data.summary || {};
  const stages = data.stages || [];
  const doneStages = stages.filter((x) => x.status === 'completed').length;
  const current = p.current_stage || stages.find((x) => x.status === 'in_progress') || {};
  const latest = (data.timeline || []).slice(0, 3);
  const days = p.days_remaining;
  const statusLine = days == null ? 'Launch date not set yet' : days > 0 ? `${days} day${days === 1 ? '' : 's'} to estimated launch` : days === 0 ? 'Estimated launch is today' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} past estimated launch`;
  return `${head(meta)}
  <section class="ws-card ws-overview-hero">
    <div class="ws-overview-main">
      <span class="ws-card-tag">${esc(p.status || 'active')} project</span>
      <h3>${esc(p.package_name || 'Your project is being set up')}</h3>
      <p>${esc(statusLine)}${p.start_date ? ` &middot; Started ${esc(dateTime(p.start_date).split(',')[0])}` : ''}${p.launch_date ? ` &middot; Target ${esc(dateTime(p.launch_date).split(',')[0])}` : ''}</p>
      <div class="ws-card-actions">
        <a class="ws-btn ws-btn-primary" href="#progress" data-ws-view="progress">View progress</a>
        <a class="ws-btn ws-btn-ghost" href="#messages" data-ws-view="messages">Message the team</a>
      </div>
    </div>
    <dl class="ws-details ws-overview-facts">
      <div><dt>Package</dt><dd>${esc(p.package_name || 'Not confirmed')}</dd></div>
      <div><dt>Investment</dt><dd>${esc(money(s.total_cents, p.currency))}</dd></div>
      <div><dt>Current stage</dt><dd>${esc(current.title || 'Not started')}</dd></div>
      <div><dt>Handover</dt><dd>${s.handover_done ? badge('completed', 'Completed') : badge('pending', `${Number(s.handover_completed) || 0}/${Number(s.handover_total) || 0} checked`)}</dd></div>
    </dl>
  </section>
  <div class="ws-stats ws-stats-4">
    <div class="ws-stat"><span>Build stages</span><b>${doneStages}/${stages.length || 4}</b>${progressBar(doneStages, stages.length || 4)}</div>
    <div class="ws-stat"><span>Pending approvals</span><b>${Number(s.pending_approvals) || 0}</b><a href="#approvals" data-ws-view="approvals">Review items</a></div>
    <div class="ws-stat"><span>Onboarding</span><b>${s.onboarding_complete ? 'Done' : 'Open'}</b><a href="#onboarding" data-ws-view="onboarding">${s.onboarding_complete ? 'View answers' : 'Complete brief'}</a></div>
    <div class="ws-stat"><span>Balance</span><b>${esc(money(s.balance_cents, p.currency))}</b><a href="#billing" data-ws-view="billing">View billing</a></div>
  </div>
  <div class="ws-grid">
    <section class="ws-card">
      <span class="ws-card-tag">Current stage</span>
      <h3>${esc(current.title || 'Project kickoff')}</h3>
      <p>${esc(current.description || 'Nexatech will update this area as your project moves through research, build, setup and launch.')}</p>
      ${progressBar(doneStages, stages.length || 4)}
      <div class="ws-stage-mini">${stages.map((st) => `<div class="ws-stage-mini-row"><span>${esc(st.title)}</span>${badge(st.status, st.status.replace('_', ' '))}</div>`).join('')}</div>
    </section>
    <section class="ws-card">
      <span class="ws-card-tag">Latest updates</span>
      <h3>What&rsquo;s new</h3>
      ${latest.length ? `<ul class="ws-update-list">${latest.map((t) => `<li><span>${esc(dateTime(t.created_at))}</span><b>${esc(t.title)}</b>${t.body ? `<p>${esc(t.body)}</p>` : ''}</li>`).join('')}</ul>` : '<p>No updates yet. Your project activity will appear here as soon as work begins.</p>'}
      <div class="ws-card-actions"><a class="ws-btn ws-btn-ghost ws-btn-sm" href="#timeline" data-ws-view="timeline">Full timeline</a></div>
    </section>
  </div>`;
}

function renderProgress(ctx) {
  const stages = ctx.data.stages || [];
  const done = stages.filter((s) => s.status === 'completed').length;
  return `${head(ctx.meta)}
  <section class="ws-card">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Build progress</span><h3>${done} of ${stages.length || 4} stages complete</h3></div><span class="ws-badge">${Math.round((done / (stages.length || 4)) * 100)}%</span></div>
    ${progressBar(done, stages.length || 4)}
    <p>Each stage is updated by the Nexatech team. Notes below the stage explain what was done or what is needed from you.</p>
  </section>
  <div class="ws-stage-list">${stages.map((st, i) => `<article class="ws-card ws-stage-card ws-stage-${esc(st.status)}">
    <div class="ws-stage-num">${String(i + 1).padStart(2, '0')}</div>
    <div class="ws-stage-body">
      <div class="ws-stage-top"><h3>${esc(st.title)}</h3>${badge(st.status, st.status.replace('_', ' '))}</div>
      <p>${esc(st.description || '')}</p>
      ${st.admin_note ? `<div class="ws-admin-note"><b>Note from Nexatech</b><p>${esc(st.admin_note)}</p></div>` : ''}
      <div class="ws-stage-meta">${st.started_at ? `<span>Started ${esc(dateTime(st.started_at))}</span>` : ''}${st.completed_at ? `<span>Completed ${esc(dateTime(st.completed_at))}</span>` : ''}</div>
    </div>
  </article>`).join('') || emptyCard(ctx.iconSvg, 'progress', 'No stages yet', 'Your build stages will appear here once your project is set up.')}</div>`;
}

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

function onboardingProgress(data) {
  const d = data || {};
  const required = ['niche', 'budget', 'target_country'];
  const filled = required.filter((k) => String(d[k] || '').trim()).length;
  const optional = ONBOARDING_FIELDS.filter((f) => !f.required && String(d[f.key] || '').trim()).length;
  return { done: filled, total: required.length, pct: Math.round(((filled / required.length) * 70) + ((optional / (ONBOARDING_FIELDS.length - required.length)) * 30)) };
}

function renderOnboarding(ctx) {
  const o = ctx.data.onboarding || {};
  const values = o.data || {};
  const indexed = onboardingProgress(values);
  return `${head(ctx.meta)}
  <form class="ws-card ws-form" id="ws-onboarding-form" novalidate>
    <div class="ws-card-head ws-card-head-flush">
      <div><span class="ws-card-tag">Project brief</span><h3>${o.complete ? 'Brief complete' : 'Tell us about your project'}</h3></div>
      <span class="ws-badge ${o.complete ? 'ws-badge-ok' : 'ws-badge-warn'}">${o.complete ? 'Completed' : `${indexed.pct}% complete`}</span>
    </div>
    <p>Fields marked * are needed to start research. Your answers save automatically as you type, and you can update them any time.</p>
    <div class="ws-form-grid">
      ${ONBOARDING_FIELDS.map((f) => `<label class="ws-field ${f.area ? 'ws-field-wide' : ''}">
        <span>${esc(f.label)}${f.required ? ' *' : ''}</span>
        ${f.area ? `<textarea name="${f.key}" rows="${f.key === 'notes' || f.key === 'brand_direction' ? 4 : 3}" placeholder="${esc(f.placeholder || '')}">${esc(values[f.key] || '')}</textarea>` : `<input name="${f.key}" type="text" value="${esc(values[f.key] || '')}" placeholder="${esc(f.placeholder || '')}" ${f.key === 'existing_store_url' ? 'inputmode="url"' : ''}>`}
      </label>`).join('')}
    </div>
    <div class="ws-form-foot">
      <span class="ws-save-status" id="ws-onboarding-status" role="status">${o.updated_at ? `Last saved ${esc(dateTime(o.updated_at))}` : 'Not saved yet'}</span>
      <button class="ws-btn ws-btn-primary" type="submit">Save brief</button>
    </div>
  </form>`;
}

function renderTimeline(ctx) {
  const items = ctx.data.timeline || [];
  return `${head(ctx.meta)}
  ${items.length ? `<ol class="ws-timeline">${items.map((t) => `<li class="ws-timeline-item ws-tl-${esc(t.type || 'update')}">
    <span class="ws-timeline-dot" aria-hidden="true"></span>
    <div class="ws-timeline-card"><div class="ws-timeline-top"><span class="ws-badge ws-badge-muted">${esc(String(t.type || 'update').replace(/_/g, ' '))}</span><time datetime="${esc(t.created_at || '')}">${esc(dateTime(t.created_at))}</time></div>
    <b>${esc(t.title)}</b>${t.body ? `<p>${esc(t.body)}</p>` : ''}</div>
  </li>`).join('')}</ol>` : emptyCard(ctx.iconSvg, 'timeline', 'No project activity yet', 'Milestones and updates from the Nexatech team will appear here as your project progresses.')}`;
}

function renderHandover(ctx) {
  const items = ctx.data.handover || [];
  const done = items.filter((i) => i.status === 'completed').length;
  const cats = {};
  for (const item of items) { const c = item.category || 'launch'; if (!cats[c]) cats[c] = []; cats[c].push(item); }
  const labels = { launch: 'Launch setup', ownership: 'Ownership', training: 'Training', general: 'General' };
  return `${head(ctx.meta)}
  <section class="ws-card">
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">Launch checklist</span><h3>${done} of ${items.length} handover items complete</h3></div>${ctx.data.summary?.handover_done ? badge('completed', 'Handover complete') : badge('pending', 'In progress')}</div>
    ${progressBar(done, items.length)}
    <p>This checklist is updated by the Nexatech team. Everything here should be complete before your store is officially handed over.</p>
  </section>
  ${items.length ? Object.keys(cats).map((cat) => `<section class="ws-card ws-handover-group">
    <span class="ws-card-tag">${esc(labels[cat] || cat)}</span>
    ${cats[cat].map((item) => `<div class="ws-check-item">
      <span class="ws-check-mark ${item.status === 'completed' ? 'is-done' : ''}" aria-hidden="true">${item.status === 'completed' ? '&#10003;' : ''}</span>
      <div><b>${esc(item.title)}</b>${item.description ? `<p>${esc(item.description)}</p>` : ''}${item.completed_at ? `<small>Completed ${esc(dateTime(item.completed_at))}</small>` : ''}</div>
      ${badge(item.status, item.status === 'completed' ? 'Done' : 'Pending')}
    </div>`).join('')}
  </section>`).join('') : emptyCard(ctx.iconSvg, 'handover', 'Handover checklist coming soon', 'Your launch checklist will appear here near handover.')}`;
}

function fileList(files, ctx) {
  if (!files.length) return `<p class="ws-muted">No files have been shared yet.</p>`;
  return `<div class="ws-file-list">${files.map((f) => {
    const url = imageUrl(f.url) || (String(f.url || '').startsWith('/api/workspace/files/') ? f.url : '');
    const link = url ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(url)}" target="_blank" rel="noopener" download>Download</a>` : '';
    return `<div class="ws-file-row">
      <span class="ws-file-icon" aria-hidden="true">${esc((String(f.name || 'file').split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span>
      <div class="ws-file-meta"><b>${esc(f.name)}</b><small>${esc(f.category || 'file')} &middot; ${Number(f.size) ? esc(Math.max(1, Math.round(Number(f.size) / 1024))) + ' KB' : 'Link'} &middot; ${f.uploaded_by_role === 'client' ? 'Shared by you' : 'From Nexatech'} &middot; ${esc(dateTime(f.created_at))}</small>${f.description ? `<p>${esc(f.description)}</p>` : ''}</div>
      ${link}
    </div>`;
  }).join('')}</div>`;
}

function renderFiles(ctx) {
  const files = ctx.data.files || [];
  const mine = files.filter((f) => f.uploaded_by_role === 'client');
  const their = files.filter((f) => f.uploaded_by_role !== 'client');
  return `${head(ctx.meta)}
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
  <section class="ws-card"><span class="ws-card-tag">From Nexatech</span><h3>Deliverables and resources</h3>${fileList(their, ctx)}</section>
  <section class="ws-card"><span class="ws-card-tag">Your uploads</span><h3>Files you shared</h3>${fileList(mine, ctx)}</section>`;
}

function renderMessages(ctx) {
  return `${head(ctx.meta)}
  <div class="ws-messages-shell"><iframe class="ws-messages-frame" id="ws-messages-frame" src="/workspace/messages?embed=1" title="Private messages with Nexatech" loading="lazy"></iframe></div>`;
}

const RENDERERS = { overview: renderOverview, progress: renderProgress, onboarding: renderOnboarding, timeline: renderTimeline, handover: renderHandover, files: renderFiles, messages: renderMessages };

export function hasProjectView(id) { return !!RENDERERS[id]; }

export function renderProjectView(id, ctx) {
  const fn = RENDERERS[id];
  return fn ? fn(ctx) : '';
}

function mountOnboarding(ctx) {
  const form = ctx.root.querySelector('#ws-onboarding-form');
  if (!form) return () => {};
  const status = form.querySelector('#ws-onboarding-status');
  const badgeEl = form.querySelector('.ws-card-head .ws-badge');
  let timer = null;
  const collect = () => Object.fromEntries(new FormData(form).entries());
  const save = async () => {
    clearTimeout(timer); timer = null;
    if (status) status.textContent = 'Saving...';
    try {
      const payload = collect();
      const res = await ctx.mutate('/api/workspace/onboarding', { method: 'PUT', body: payload });
      const complete = !!res?.onboarding?.complete;
      if (status) status.textContent = complete ? 'Saved - your brief is complete' : 'Saved just now';
      if (badgeEl) {
        badgeEl.textContent = complete ? 'Completed' : onboardingProgress(payload).pct + '% complete';
        badgeEl.classList.toggle('ws-badge-ok', complete);
        badgeEl.classList.toggle('ws-badge-warn', !complete);
      }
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

function mountFiles(ctx) {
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

export function mountProjectView(id, ctx) {
  if (id === 'onboarding') return mountOnboarding(ctx);
  if (id === 'files') return mountFiles(ctx);
  return () => {};
}
