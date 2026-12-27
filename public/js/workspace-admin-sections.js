import { setButtonLoading } from './workspace-common.js';
import { esc, money, dateTime, badge, fileToBase64, formToObject, checked, confirmAction, options, safeMeta } from './workspace-admin-helpers.js';

export const SECTION_META = {
  dashboard: { label: 'Dashboard', title: 'Dashboard', subtitle: 'A live snapshot of Workspace accounts, projects, approvals, payments and support.' },
  clients: { label: 'Clients', title: 'Clients', subtitle: 'Search client accounts, open a project workspace, or create a new client from a lead or order.' },
  create: { label: 'Create client', title: 'Create client', subtitle: 'Create a Workspace account from an existing lead or order, or enter the client details manually.' },
  messages: { label: 'Messages', title: 'Messages', subtitle: 'Read and reply to private client conversations from the Workspace messaging system.' },
  approvals: { label: 'Approvals', title: 'Approvals', subtitle: 'Client approval decisions and the review queues that need an admin follow-up.' },
  payments: { label: 'Payments', title: 'Payments', subtitle: 'Milestones, invoices and balances across every Workspace client.' },
  tickets: { label: 'Support tickets', title: 'Support tickets', subtitle: 'Review, reply to and resolve support tickets opened after handover.' },
  content: { label: 'Content', title: 'Learn content', subtitle: 'Publish guides, videos and checklists that unlock for clients after handover.' },
  settings: { label: 'Settings', title: 'Workspace settings', subtitle: 'Support contact details, defaults, referral reward and contract templates.' },
  client: { label: 'Client detail', title: 'Client workspace', subtitle: 'Manage this client\'s project, stages, approvals, files, billing, contract, access and handover.' }
};

const APPROVAL_STATUS_LABELS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes requested' };
const APPROVAL_STATUS_OPTIONS = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['changes_requested', 'Changes requested']];

function statCard(label, value, hint = '') {
  return `<div class="ws-stat"><span>${esc(label)}</span><b>${esc(value)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</div>`;
}

function statusText(status) {
  return String(status || '').replace(/_/g, ' ') || '-';
}

function paymentStatusLabel(status) {
  const map = { due: 'Due', upcoming: 'Upcoming', paid: 'Paid', void: 'Void' };
  return map[status] || statusText(status);
}

function clientAccountCell(name, email) {
  const initial = esc((String(name || email || 'C').trim()[0] || 'C').toUpperCase());
  return `<div class="ws-account-cell"><span class="ws-avatar">${initial}</span><div><b>${esc(name || 'Unnamed')}</b><small>${esc(email || '')}</small></div></div>`;
}

async function mountDashboard(ctx) {
  const data = await ctx.api('/api/workspace/admin/dashboard');
  if (!ctx.isCurrent()) return () => {};
  const s = data.stats || {};
  const users = data.users || [];
  const pendingApprovals = Number(s.pending_approvals) || 0;
  const reviewQueueCount = Number(s.review_queue_count) || 0;
  const paymentsDue = Number(s.payments_due_count) || 0;
  ctx.setDots({ tickets: Number(s.open_tickets) || 0, approvals: pendingApprovals + reviewQueueCount, payments: paymentsDue });
  ctx.root.innerHTML = `
  <div class="ws-stats ws-stats-4">
    ${statCard('Total accounts', Number(s.total_users) || 0, `${Number(s.verified_users) || 0} verified / ${Number(s.unverified_users) || 0} pending`)}
    ${statCard('Clients in build', Number(s.projects) || 0, `${Number(s.admin_users) || 0} admins`)}
    ${statCard('Needs attention', pendingApprovals + reviewQueueCount, `${pendingApprovals} approvals / ${reviewQueueCount} review items`)}
    ${statCard('Collected', money(s.collected_cents || 0), `${paymentsDue} payments due / ${Number(s.open_tickets) || 0} open tickets`)}
  </div>
  <div class="ws-admin-quick">
    <button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-admin-go="create">Create client</button>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go="clients">View clients</button>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go="messages">Messages</button>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go="approvals">Approvals</button>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go="payments">Payments</button>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go="tickets">Support tickets</button>
  </div>
  <section class="ws-card ws-table-card">
    <div class="ws-card-head"><div><h2>Recent accounts</h2><p>Newest 100 Workspace accounts, including unverified sign-ups.</p></div></div>
    <div class="ws-table-wrap"><table class="ws-table">
      <thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col">Last sign-in</th><th scope="col"></th></tr></thead>
      <tbody>${users.length ? users.map((user) => {
        const initial = esc((String(user.name || user.email || 'N').trim()[0] || 'N').toUpperCase());
        const isClient = (user.role || 'client') !== 'admin';
        return `<tr>
          <td><div class="ws-account-cell"><span class="ws-avatar">${initial}</span><div><b>${esc(user.name || 'Unnamed')}</b><small>${esc(user.email || '')}</small></div></div></td>
          <td><span class="ws-badge ${isClient ? '' : 'ws-badge-admin'}">${isClient ? 'Client' : 'Admin'}</span></td>
          <td><div class="ws-badge-row">${user.email_verified ? badge('completed', 'Verified') : badge('pending', 'Pending')}</div></td>
          <td>${esc(dateTime(user.created_at))}</td><td>${esc(dateTime(user.last_login))}</td>
          <td>${isClient ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-client="${user.id}">Open</button>` : ''}</td>
        </tr>`;
      }).join('') : '<tr><td colspan="6" class="ws-table-empty">No Workspace accounts yet.</td></tr>'}</tbody>
    </table></div>
  </section>`;
  ctx.root.querySelectorAll('[data-admin-go]').forEach((btn) => btn.addEventListener('click', () => ctx.navigate(btn.dataset.adminGo)));
  ctx.root.querySelectorAll('[data-open-client]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(btn.dataset.openClient)));
  return () => {};
}

let clientsQuery = '';

async function mountClients(ctx) {
  const data = await ctx.api(`/api/workspace/admin/clients${clientsQuery ? `?q=${encodeURIComponent(clientsQuery)}` : ''}`);
  if (!ctx.isCurrent()) return () => {};
  const clients = data.clients || [];
  ctx.root.innerHTML = `
  <div class="ws-admin-toolbar">
    <form class="ws-admin-search" id="ws-clients-search" role="search">
      <label class="sr-only" for="ws-clients-q">Search clients</label>
      <input id="ws-clients-q" type="search" name="q" value="${esc(clientsQuery)}" placeholder="Search by name or email...">
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Search</button>
      ${clientsQuery ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-clear-search>Clear</button>' : ''}
    </form>
    <button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-admin-go="create">Create client</button>
  </div>
  <section class="ws-card ws-table-card">
    <div class="ws-card-head"><div><h2>${clientsQuery ? `Results for "${esc(clientsQuery)}"` : 'Workspace clients'}</h2><p>${clients.length} client account${clients.length === 1 ? '' : 's'} found. Open a client to manage their Workspace.</p></div>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-clients>Refresh</button></div>
    <div class="ws-table-wrap"><table class="ws-table">
      <thead><tr><th scope="col">Client</th><th scope="col">Package</th><th scope="col">Project</th><th scope="col">Balance</th><th scope="col">Queue</th><th scope="col">Support</th><th scope="col"></th></tr></thead>
      <tbody>${clients.length ? clients.map((c) => `<tr>
        <td><div class="ws-account-cell"><span class="ws-avatar">${esc((String(c.name || c.email || 'C').trim()[0] || 'C').toUpperCase())}</span><div><b>${esc(c.name || 'Unnamed')}</b><small>${esc(c.email || '')}</small></div></div></td>
        <td><b>${esc(c.package_name || 'Not set')}</b><br><small>${esc(money(c.total_cents || 0, c.currency))}</small></td>
        <td><span class="ws-badge ${c.status === 'active' ? '' : 'ws-badge-muted'}">${esc(String(c.status || 'active').replace(/_/g, ' '))}</span><br><small>${esc(c.launch_date ? 'Launch ' + c.launch_date : c.start_date ? 'Start ' + c.start_date : 'Dates not set')}</small></td>
        <td><b>${esc(money(c.balance_cents || 0, c.currency))}</b><br><small>Paid ${esc(money(c.paid_cents || 0, c.currency))}</small></td>
        <td><div class="ws-badge-row">${Number(c.pending_approvals) ? badge('pending', c.pending_approvals + ' approvals') : ''}${Number(c.open_tickets) ? badge('open', c.open_tickets + ' tickets') : ''}${!Number(c.pending_approvals) && !Number(c.open_tickets) ? '<span class="ws-muted">Clear</span>' : ''}</div></td>
        <td>${c.support_open ? badge('completed', c.support_remaining_days + ' days left') : badge('pending', 'Not active')}</td>
        <td><button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-open-client="${c.user_id}">Open</button></td>
      </tr>`).join('') : `<tr><td colspan="7" class="ws-table-empty">${clientsQuery ? 'No clients match that search.' : 'No Workspace clients yet. Create the first client account.'}</td></tr>`}</tbody>
    </table></div>
  </section>`;
  const search = ctx.root.querySelector('#ws-clients-search');
  search?.addEventListener('submit', (event) => { event.preventDefault(); clientsQuery = String(search.querySelector('input')?.value || '').trim(); ctx.reload(); });
  ctx.root.querySelector('[data-clear-search]')?.addEventListener('click', () => { clientsQuery = ''; ctx.reload(); });
  ctx.root.querySelector('[data-refresh-clients]')?.addEventListener('click', () => ctx.reload());
  ctx.root.querySelectorAll('[data-open-client]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(btn.dataset.openClient)));
  ctx.root.querySelectorAll('[data-admin-go]').forEach((btn) => btn.addEventListener('click', () => ctx.navigate(btn.dataset.adminGo)));
  return () => {};
}

async function mountCreate(ctx) {
  const [sources, settingsData] = await Promise.all([
    ctx.api('/api/workspace/admin/sources'),
    ctx.api('/api/workspace/admin/settings').catch(() => ({ settings: {} }))
  ]);
  if (!ctx.isCurrent()) return () => {};
  const defaults = settingsData.settings || {};
  const leads = sources.leads || [];
  const orders = sources.orders || [];
  const leadMap = new Map(leads.map((l) => [String(l.id), l]));
  const orderMap = new Map(orders.map((o) => [String(o.id), o]));
  ctx.root.innerHTML = `
  <form class="ws-card ws-form" id="ws-create-client" novalidate>
    <span class="ws-card-tag">Reuse an existing record</span>
    <h3>Start from a lead or order</h3>
    <p>Pick a lead or order to prefill the client details. Existing records are linked to the new project, not duplicated. Leave both blank to create a manual account.</p>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Lead</span><select name="lead_id"><option value="">No lead selected</option>${leads.map((l) => `<option value="${l.id}">${esc(l.name || 'Lead')} - ${esc(l.email || l.whatsapp || 'no email')} (${esc(l.pipeline_stage || 'new')})</option>`).join('')}</select></label>
      <label class="ws-field"><span>Order</span><select name="order_id"><option value="">No order selected</option>${orders.map((o) => `<option value="${o.id}">${esc(o.order_ref || 'Order #' + o.id)} - ${esc(o.item_name || '')} - ${esc(o.customer_email || '')}</option>`).join('')}</select></label>
    </div>
    ${leads.length || orders.length ? '' : '<div class="ws-inline-note">No leads or orders are available yet. Enter the client details manually below.</div>'}
    <div class="ws-admin-divider"></div>
    <span class="ws-card-tag">Client account</span>
    <h3>Account details</h3>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Full name *</span><input type="text" name="name" required maxlength="120" autocomplete="off" placeholder="Client name"></label>
      <label class="ws-field"><span>Email *</span><input type="email" name="email" required maxlength="190" autocomplete="off" placeholder="client@example.com"></label>
      <label class="ws-field ws-field-wide"><span>Password <em>optional</em></span><input type="password" name="password" minlength="8" autocomplete="new-password" placeholder="Leave blank to email a secure setup link"><small>If you set a password the account is verified immediately; otherwise the client receives a 7-day invite link to set their own password.</small></label>
    </div>
    <div class="ws-admin-divider"></div>
    <span class="ws-card-tag">Project setup</span>
    <h3>Package and dates</h3>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Package name</span><input type="text" name="package_name" maxlength="160" placeholder="e.g. Launch Store Build"></label>
      <label class="ws-field"><span>Package price</span><input type="number" name="package_price" min="0" step="0.01" placeholder="499.00"></label>
      <label class="ws-field"><span>Currency</span><select name="currency">${options(['USD', 'GBP', 'EUR', 'CAD', 'AUD'], 'USD')}</select></label>
      <label class="ws-field"><span>Project status</span><select name="status">${options(['active', 'paused', 'launched', 'completed'], 'active')}</select></label>
      <label class="ws-field"><span>Start date</span><input type="date" name="start_date"></label>
      <label class="ws-field"><span>Target launch date</span><input type="date" name="launch_date"></label>
      <label class="ws-field"><span>Support days</span><input type="number" name="support_days" min="0" max="3650" value="${esc(defaults.default_support_days ?? 30)}"></label>
      <label class="ws-field"><span>Revision limit</span><input type="number" name="revision_limit" min="0" max="100" value="${esc(defaults.default_revision_limit ?? 2)}"></label>
    </div>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-create-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Create client Workspace</button></div>
  </form>`;
  const form = ctx.root.querySelector('#ws-create-client');
  const status = form.querySelector('#ws-create-status');
  const leadSel = form.querySelector('[name="lead_id"]');
  const orderSel = form.querySelector('[name="order_id"]');
  const fill = (fields) => { for (const [key, value] of Object.entries(fields)) { if (value == null || value === '') continue; const input = form.querySelector(`[name="${key}"]`); if (input) input.value = String(value); } };
  leadSel.addEventListener('change', () => {
    const lead = leadMap.get(leadSel.value);
    if (!lead) return;
    orderSel.value = '';
    fill({ name: lead.name, email: lead.email, package_name: lead.preferredNiche ? `Store build - ${lead.preferredNiche}` : '' });
  });
  orderSel.addEventListener('change', () => {
    const order = orderMap.get(orderSel.value);
    if (!order) return;
    leadSel.value = '';
    fill({ name: order.customer_name, email: order.customer_email, package_name: order.item_name, package_price: order.amount_cents != null ? (Number(order.amount_cents) / 100).toFixed(2) : '', currency: order.currency || 'USD' });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = formToObject(form);
    for (const key of ['lead_id', 'order_id']) if (!body[key]) delete body[key];
    if (!String(body.password || '').trim()) delete body.password;
    if (!String(body.name || '').trim()) { ctx.notify('Enter the client name.', true); return; }
    if (!String(body.email || '').trim()) { ctx.notify('Enter the client email address.', true); return; }
    const button = form.querySelector('button[type="submit"]');
    setButtonLoading(button, true, 'Creating...');
    if (status) status.textContent = 'Creating the Workspace and project...';
    try {
      const res = await ctx.mutate('/api/workspace/admin/clients', { method: 'POST', body });
      const user = res.client?.user || {};
      const inviteNote = res.invite_sent ? '<p class="ws-inline-note">A secure setup link was emailed to the client.</p>' : res.invite_error ? `<p class="ws-inline-note">The account was created, but the invite email could not be sent: ${esc(res.invite_error)}</p>` : '';
      ctx.root.innerHTML = `<section class="ws-card ws-admin-result"><span class="ws-card-tag">Client created</span><h3>${esc(user.name || 'Client')} is ready</h3>
        <p>${esc(user.email || '')} now has a Client Workspace project. ${res.invite_sent ? 'The invite email was sent.' : res.invite_error ? 'The invite email failed - share the setup link manually from your email tools or set a password later.' : 'No invite email was needed.'}</p>
        ${inviteNote}
        ${res.invite_url ? `<div class="ws-dev-link"><b>Dev invite link:</b> <a href="${esc(res.invite_url)}" target="_blank" rel="noopener">${esc(res.invite_url)}</a></div>` : ''}
        <div class="ws-card-actions"><button class="ws-btn ws-btn-primary" type="button" data-open-created="${user.id}">Open client Workspace</button><button class="ws-btn ws-btn-ghost" type="button" data-create-another>Create another client</button></div>
      </section>`;
      ctx.root.querySelector('[data-open-created]')?.addEventListener('click', (e) => ctx.openClient(e.currentTarget.dataset.openCreated));
      ctx.root.querySelector('[data-create-another]')?.addEventListener('click', () => ctx.reload());
    } catch (error) {
      if (status) status.textContent = '';
      setButtonLoading(button, false);
      ctx.notify(error.message || 'Could not create the client.', true);
    }
  });
  return () => {};
}

let messagesQuery = '';
let activeConversationId = null;

async function mountMessages(ctx) {
  const list = await ctx.api(`/api/workspace/admin/conversations${messagesQuery ? `?q=${encodeURIComponent(messagesQuery)}` : ''}`);
  if (!ctx.isCurrent()) return () => {};
  let conversations = list.conversations || [];
  let unreadTotal = Number(list.unread) || 0;
  ctx.setDots({ messages: unreadTotal });
  if (activeConversationId && !conversations.some((c) => String(c.id) === String(activeConversationId))) activeConversationId = null;
  ctx.root.innerHTML = `
  <div class="ws-admin-toolbar">
    <form class="ws-admin-search" id="ws-conv-search" role="search"><label class="sr-only" for="ws-conv-q">Search conversations</label>
      <input id="ws-conv-q" type="search" value="${esc(messagesQuery)}" placeholder="Search by client, email or message...">
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Search</button>
      ${messagesQuery ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-clear-conv>Clear</button>' : ''}
    </form>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-conv>Refresh</button>
  </div>
  <div class="ws-admin-inbox">
    <aside class="ws-card ws-conv-panel" aria-label="Conversations"><div class="ws-conv-list" id="ws-conv-list"></div></aside>
    <section class="ws-card ws-thread-panel" id="ws-admin-thread"><div class="ws-empty-copy"><b>Select a conversation</b><p>Choose a client conversation to read and reply.</p></div></section>
  </div>`;
  const listEl = ctx.root.querySelector('#ws-conv-list');
  const threadEl = ctx.root.querySelector('#ws-admin-thread');
  const drawList = () => {
    listEl.innerHTML = conversations.length ? conversations.map((c) => `<button type="button" class="ws-conv-item ${String(c.id) === String(activeConversationId) ? 'is-active' : ''}" data-conv-id="${c.id}">
      <span class="ws-conv-top"><b>${esc(c.name || 'Client')}</b>${Number(c.owner_unread) ? `<i class="ws-conv-unread">${c.owner_unread}</i>` : ''}</span>
      <small>${esc(c.email || c.whatsapp || '')}</small>
      <span class="ws-conv-preview">${esc(c.last_sender === 'owner' ? 'You: ' : '')}${esc(c.last_message_preview || 'No messages yet')}</span>
      <time>${esc(dateTime(c.last_message_at || c.created_at))}</time>
    </button>`).join('') : `<p class="ws-muted ws-conv-empty">${messagesQuery ? 'No conversations match that search.' : 'No client conversations yet. Conversations start when a client messages from their Workspace.'}</p>`;
    listEl.querySelectorAll('[data-conv-id]').forEach((btn) => btn.addEventListener('click', () => selectConversation(btn.dataset.convId)));
  };
  const loadThread = async (conv) => {
    threadEl.innerHTML = '<div class="ws-view-loading">Loading conversation...</div>';
    try {
      const data = await ctx.api(`/api/workspace/admin/conversations/${conv.id}/messages`);
      if (!ctx.isCurrent()) return;
      const messages = data.messages || [];
      const threadConv = data.conversation || {};
      const c = conversations.find((x) => String(x.id) === String(conv.id));
      if (c && Number(c.owner_unread)) { unreadTotal = Math.max(0, unreadTotal - Number(c.owner_unread)); c.owner_unread = 0; ctx.setDots({ messages: unreadTotal }); }
      threadEl.innerHTML = `<header class="ws-thread-head"><div><b>${esc(threadConv.user?.name || conv.name || 'Client')}</b><small>${esc(threadConv.user?.email || conv.email || '')}${threadConv.user?.whatsapp ? ' - ' + esc(threadConv.user.whatsapp) : ''}</small></div>
        <div class="ws-card-actions">${conv.workspace_user_id ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-conv-client="${conv.workspace_user_id}">Open client</button>` : ''}<span class="ws-badge ${threadConv.status === 'open' ? 'ws-badge-ok' : 'ws-badge-muted'}">${esc(threadConv.status || 'open')}</span></div></header>
        <div class="ws-thread-messages" id="ws-thread-scroll">${messages.length ? messages.map((m) => `<div class="ws-admin-msg ${m.sender === 'owner' ? 'from-owner' : 'from-client'}"><div class="ws-admin-msg-meta"><b>${m.sender === 'owner' ? 'Nexatech' : 'Client'}</b><time>${esc(dateTime(m.created_at))}</time></div><p class="ws-preline">${esc(m.kind && m.kind !== 'text' ? '[' + m.kind + '] ' : '')}${esc(m.body || '')}</p></div>`).join('') : '<p class="ws-muted">No messages in this conversation yet.</p>'}</div>
        ${threadConv.status === 'open' ? `<form class="ws-reply-form" id="ws-admin-reply"><label class="ws-field"><span>Reply as Nexatech</span><textarea name="body" rows="3" maxlength="2000" placeholder="Type your reply..." required></textarea></label><div class="ws-form-foot"><span class="ws-save-status" id="ws-admin-reply-status" role="status"></span><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Send reply</button></div></form>` : '<div class="ws-inline-note">This conversation is closed. Replies are disabled.</div>'}`;
      const scroll = ctx.root.querySelector('#ws-thread-scroll'); if (scroll) scroll.scrollTop = scroll.scrollHeight;
      ctx.root.querySelector('[data-open-conv-client]')?.addEventListener('click', (e) => ctx.openClient(e.currentTarget.dataset.openConvClient));
      const replyForm = ctx.root.querySelector('#ws-admin-reply');
      replyForm?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const area = replyForm.querySelector('textarea');
        const body = String(area?.value || '').trim();
        if (!body) { ctx.notify('Type a message first.', true); return; }
        const button = replyForm.querySelector('button[type="submit"]');
        const status = replyForm.querySelector('#ws-admin-reply-status');
        setButtonLoading(button, true, 'Sending...'); if (status) status.textContent = 'Sending...';
        try {
          await ctx.mutate(`/api/workspace/admin/conversations/${conv.id}/messages`, { method: 'POST', body: { body, client_id: 'admin-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) } });
          await loadThread(conv);
        } catch (error) { if (status) status.textContent = ''; setButtonLoading(button, false); ctx.notify(error.message || 'Could not send the reply.', true); }
      });
    } catch (error) {
      if (!ctx.isCurrent()) return;
      threadEl.innerHTML = `<div class="ws-inline-note">${esc(error.message || 'Could not load this conversation.')}</div>`;
    }
  };
  const selectConversation = (id) => {
    activeConversationId = String(id);
    const conv = conversations.find((c) => String(c.id) === String(id));
    if (!conv) return;
    drawList();
    loadThread(conv);
  };
  drawList();
  const initial = activeConversationId ? conversations.find((c) => String(c.id) === String(activeConversationId)) : null;
  if (initial) selectConversation(initial.id); else threadEl.innerHTML = '<div class="ws-empty-copy"><b>Select a conversation</b><p>Choose a client conversation to read and reply.</p></div>';
  const searchForm = ctx.root.querySelector('#ws-conv-search');
  searchForm?.addEventListener('submit', (event) => { event.preventDefault(); messagesQuery = String(searchForm.querySelector('input')?.value || '').trim(); ctx.reload(); });
  ctx.root.querySelector('[data-clear-conv]')?.addEventListener('click', () => { messagesQuery = ''; ctx.reload(); });
  ctx.root.querySelector('[data-refresh-conv]')?.addEventListener('click', () => ctx.reload());
  return () => {};
}

function openPaymentDialog(ctx, { type = 'milestone', item, onDone = null } = {}) {
  if (!item || !item.id || !item.user_id) return;
  const isInvoice = type === 'invoice';
  document.getElementById('ws-payment-dialog')?.remove();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const dialog = document.createElement('dialog');
  dialog.id = 'ws-payment-dialog';
  dialog.className = 'ws-admin-dialog';
  dialog.setAttribute('aria-labelledby', 'ws-payment-dialog-title');
  dialog.innerHTML = `<form id="ws-payment-form" novalidate>
    <div class="ws-admin-dialog-head">
      <span class="ws-card-tag">${isInvoice ? 'Invoice payment' : 'Milestone payment'}</span>
      <h2 id="ws-payment-dialog-title">Mark ${isInvoice ? 'invoice' : 'milestone'} paid</h2>
      <p>${isInvoice ? 'This records the invoice as paid and updates the client balance.' : 'This updates the client balance and unlocks launch or handover when blocking payments are cleared.'}</p>
    </div>
    <div class="ws-admin-dialog-summary">
      <span>Client</span><b>${esc(item.client_name || 'Client')}</b>
      <span>${isInvoice ? 'Invoice' : 'Milestone'}</span><b>${esc(isInvoice ? `${item.number || ''}${item.description ? ' - ' + item.description : ''}` : (item.label || ''))}</b>
      <span>Amount</span><b class="amount">${esc(money(item.amount_cents || 0, item.currency || item.client_currency || 'USD'))}</b>
    </div>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Payment method *</span><input type="text" name="method" list="ws-payment-methods" maxlength="120" required value="${esc(item.payment_method || '')}" placeholder="Bank transfer, card, cash..."></label>
      <label class="ws-field"><span>Paid date</span><input type="date" name="paid_at" value="${esc(today)}"></label>
      <label class="ws-field ws-field-wide"><span>Internal note</span><textarea name="notes" rows="3" maxlength="2000" placeholder="Reference or note for this payment">${esc(isInvoice ? (item.notes || '') : '')}</textarea></label>
    </div>
    <datalist id="ws-payment-methods"><option value="Bank transfer"></option><option value="Card"></option><option value="Cash"></option><option value="Flutterwave"></option><option value="PayPal"></option><option value="Stripe"></option><option value="Wise"></option></datalist>
    <div class="ws-form-foot"><span class="ws-save-status" role="status"></span><div class="ws-card-actions"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-payment-cancel>Cancel</button><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Mark paid</button></div></div>
  </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector('#ws-payment-form');
  const close = () => { try { dialog.close(); } catch {} dialog.remove(); };
  dialog.querySelector('[data-payment-cancel]')?.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = formToObject(form);
    const method = String(raw.method || '').trim();
    if (!method) { ctx.notify('Enter the payment method.', true); return; }
    const paidAt = raw.paid_at || today;
    const btn = form.querySelector('button[type="submit"]');
    const status = form.querySelector('.ws-save-status');
    setButtonLoading(btn, true, 'Recording...');
    if (status) status.textContent = 'Recording payment...';
    try {
      if (isInvoice) {
        await ctx.mutate(`/api/workspace/admin/clients/${item.user_id}/invoices/${item.id}`, { method: 'PATCH', body: { status: 'paid', payment_method: method, paid_at: paidAt, notes: String(raw.notes || '') } });
      } else {
        await ctx.mutate(`/api/workspace/admin/clients/${item.user_id}/payments/${item.id}`, { method: 'PATCH', body: { action: 'mark_paid', method, paid_at: paidAt, notes: String(raw.notes || '').trim() } });
      }
      close();
      ctx.notify(isInvoice ? `Invoice ${item.number || ''} marked paid.` : 'Milestone marked paid.');
      if (typeof onDone === 'function') await onDone(); else ctx.reload();
    } catch (error) {
      if (status) status.textContent = '';
      setButtonLoading(btn, false);
      ctx.notify(error.message || 'Could not record this payment.', true);
    }
  });
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  form.querySelector('[name="method"]')?.focus();
}

let approvalsView = 'approvals';
let approvalStatusFilter = 'pending';
let approvalKindFilter = 'all';
let approvalQuery = '';
let reviewQueueGroup = 'all';

async function mountApprovals(ctx) {
  const qs = new URLSearchParams();
  if (approvalStatusFilter !== 'all') qs.set('status', approvalStatusFilter);
  if (approvalKindFilter !== 'all') qs.set('kind', approvalKindFilter);
  if (approvalQuery) qs.set('q', approvalQuery);
  const [approvals, review] = await Promise.all([
    ctx.api(`/api/workspace/admin/approvals${qs.toString() ? '?' + qs.toString() : ''}`),
    ctx.api('/api/workspace/admin/review-queues')
  ]);
  if (!ctx.isCurrent()) return () => {};
  const counts = approvals.counts || {};
  const queueCounts = review.counts || {};
  const queues = review.queues || {};
  ctx.setDots({ approvals: (Number(counts.pending) || 0) + (Number(queueCounts.total) || 0) });
  const items = approvals.items || [];
  const qContracts = queues.contracts || [];
  const qAccess = queues.store_access || [];
  const qHandover = queues.handover || [];
  const qMilestones = queues.payment_milestones || [];
  const qInvoices = queues.invoices || [];
  const qTickets = queues.tickets || [];
  const approvalTabs = [
    ['pending', 'Pending', counts.pending], ['changes_requested', 'Changes requested', counts.changes_requested],
    ['approved', 'Approved', counts.approved], ['rejected', 'Rejected', counts.rejected], ['all', 'All', counts.total]
  ];
  const kindOptions = [['all', 'All kinds'], ['product', 'Product'], ['design', 'Design'], ['niche', 'Niche'], ['document', 'Document']];
  const approvalContent = `
    <div class="ws-admin-toolbar">
      <form class="ws-admin-search" id="ws-approvals-search" role="search">
        <label class="sr-only" for="ws-approvals-q">Search approvals</label>
        <input id="ws-approvals-q" type="search" name="q" value="${esc(approvalQuery)}" placeholder="Search title, client, email or package...">
        <select id="ws-approval-kind" aria-label="Filter by approval kind">${options(kindOptions, approvalKindFilter)}</select>
        <button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Search</button>
        ${approvalQuery ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-clear-approval-search>Clear</button>' : ''}
      </form>
    </div>
    <div class="ws-admin-filter">
      ${approvalTabs.map(([value, label, count]) => `<button type="button" class="ws-btn ${approvalStatusFilter === value ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-approval-status-filter="${value}">${esc(label)} (${Number(count) || 0})</button>`).join('')}
    </div>
    ${items.length ? items.map((a) => `<form class="ws-card ws-form ws-admin-approval-form" data-approval-review="${a.id}" data-approval-user="${a.user_id}" novalidate>
      <div class="ws-card-head ws-card-head-flush">
        <div><span class="ws-card-tag">${esc(a.kind || 'item')} approval</span><h3>${esc(a.title)}</h3><p>${esc(a.client_name || 'Client')} &#183; ${esc(a.client_email || '')} &#183; ${esc(a.package_name || 'No package')}</p></div>
        <div class="ws-badge-row">${badge(a.status, APPROVAL_STATUS_LABELS[a.status] || statusText(a.status))}</div>
      </div>
      ${a.description ? `<p class="ws-preline">${esc(a.description)}</p>` : ''}
      <div class="ws-card-actions">
        <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-approval-client="${a.user_id}">Open client</button>
        ${a.preview_url ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(a.preview_url)}" target="_blank" rel="noopener">Preview</a>` : ''}
      </div>
      ${a.decided_at || a.client_comment ? `<div class="ws-inline-note"><b>Client decision:</b> ${a.decided_at ? esc(dateTime(a.decided_at)) : 'Recorded'}${a.client_comment ? ' - ' + esc(a.client_comment) : ''}</div>` : ''}
      ${safeMeta(a.meta)}
      <div class="ws-form-grid">
        <label class="ws-field"><span>Status</span><select name="status">${options(APPROVAL_STATUS_OPTIONS, a.status)}</select></label>
        <label class="ws-field ws-field-wide"><span>Note to client (admin response)</span><textarea name="admin_response" rows="2" maxlength="2000" placeholder="Optional note shown on the item">${esc(a.admin_response || '')}</textarea></label>
      </div>
      <div class="ws-form-foot"><span class="ws-save-status" data-approval-review-status role="status"></span><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Save decision</button>${a.status !== 'pending' || a.decided_at ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-approval-review-reset="${a.id}">Reopen for approval</button>` : ''}</div></div>
    </form>`).join('') : `<div class="ws-empty-card"><div class="ws-empty-copy"><b>No approval items match these filters</b><p>Try another status or clear the search.</p></div></div>`}
  `;

  const contractRows = qContracts.map((r) => `<tr>
    <td>${clientAccountCell(r.client_name, r.client_email)}</td>
    <td>${esc(r.package_name || 'Not set')}</td>
    <td><b>${esc(r.contract_title || 'Agreement not created')}</b></td>
    <td>${badge(r.contract_status, statusText(r.contract_status))}</td>
    <td>${esc(dateTime(r.updated_at))}</td>
    <td><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${r.user_id}" data-queue-tab="contract">Open contract</button></td>
  </tr>`);
  const accessRows = qAccess.map((r) => `<tr>
    <td>${clientAccountCell(r.client_name, r.client_email)}</td>
    <td><b>${esc(r.platform || 'Store access')}</b><br><small>${esc(r.store_url || 'No store URL')}${r.collaborator_email ? ' &#183; ' + esc(r.collaborator_email) : ''}</small></td>
    <td>${badge(r.status, statusText(r.status))}${r.admin_note ? `<br><small>${esc(r.admin_note)}</small>` : ''}</td>
    <td>${esc(dateTime(r.updated_at || r.requested_at))}</td>
    <td><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${r.user_id}" data-queue-tab="access">Open access</button></td>
  </tr>`);
  const handoverRows = qHandover.map((r) => {
    const total = Number(r.total_items) || 0;
    const pending = Number(r.pending_items) || 0;
    const done = Number(r.completed_items) || 0;
    const progress = total ? Math.round((done / total) * 100) : 0;
    return `<tr>
      <td>${clientAccountCell(r.client_name, r.client_email)}</td>
      <td>${esc(r.package_name || 'Not set')}</td>
      <td>${badge('pending', `${pending} open`)}<br><small>${done} completed</small></td>
      <td>${done}/${total} complete (${progress}%)</td>
      <td>${esc(dateTime(r.updated_at || r.project_updated_at))}</td>
      <td><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${r.user_id}" data-queue-tab="handover">Open handover</button></td>
    </tr>`;
  });
  const queueMilestoneRows = qMilestones.map((m) => `<tr>
    <td>${clientAccountCell(m.client_name, m.client_email)}<small>${esc(m.package_name || '')}</small></td>
    <td><b>${esc(m.label)}</b>${m.blocking ? '<br><span class="ws-badge ws-badge-warn">Blocks handover</span>' : ''}<br><small>${esc(m.description || '')}</small></td>
    <td><b>${esc(money(m.amount_cents || 0, m.currency || 'USD'))}</b></td>
    <td>${esc(m.due_date || '-')}</td>
    <td>${badge(m.status, paymentStatusLabel(m.status))}</td>
    <td><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-mark-paid-milestone="${m.id}">Mark paid</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${m.user_id}" data-queue-tab="billing">Open billing</button></div></td>
  </tr>`);
  const queueInvoiceRows = qInvoices.map((inv) => `<tr>
    <td>${clientAccountCell(inv.client_name, inv.client_email)}<small>${esc(inv.package_name || '')}</small></td>
    <td><b>${esc(inv.number)}</b><br><small>${esc(inv.description || '')}</small></td>
    <td><b>${esc(money(inv.amount_cents || 0, inv.currency || 'USD'))}</b></td>
    <td>${badge(inv.status, statusText(inv.status))}</td>
    <td>${esc(inv.due_date || '-')}</td>
    <td><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-mark-paid-invoice="${inv.id}">Mark paid</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${inv.user_id}" data-queue-tab="billing">Open billing</button></div></td>
  </tr>`);
  const queueTicketRows = qTickets.map((t) => `<tr>
    <td>${clientAccountCell(t.client_name, t.client_email)}</td>
    <td><b>#${t.id} ${esc(t.subject)}</b><br><small>${esc(t.category || 'general')}</small></td>
    <td>${badge(t.priority || 'normal', t.priority || 'normal')}</td>
    <td>${badge(t.status, statusText(t.status))}</td>
    <td>${esc(dateTime(t.updated_at || t.created_at))}</td>
    <td><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-queue-client="${t.user_id}" data-queue-tab="support">Open support</button></td>
  </tr>`);
  const queueGroups = [
    { key: 'contracts', label: 'Contracts', count: Number(queueCounts.contracts) || 0, title: 'Contracts awaiting signature', hint: 'Projects that require a signed agreement before work can start.', headers: ['Client', 'Package', 'Contract', 'Status', 'Updated', ''], rows: contractRows, empty: 'No contracts need attention.' },
    { key: 'store_access', label: 'Store access', count: Number(queueCounts.store_access) || 0, title: 'Store access requests', hint: 'Store access requests that are not verified yet.', headers: ['Client', 'Store', 'Status', 'Updated', ''], rows: accessRows, empty: 'No store access requests are open.' },
    { key: 'handover', label: 'Handover', count: Number(queueCounts.handover_projects) || 0, title: 'Handover items pending', hint: 'Projects with pending handover checklist items.', headers: ['Client', 'Package', 'Pending items', 'Progress', 'Updated', ''], rows: handoverRows, empty: 'No handover items are pending.' },
    { key: 'payment_milestones', label: 'Payment milestones', count: Number(queueCounts.payment_milestones) || 0, title: 'Payment milestones to confirm', hint: 'Unpaid milestones that are due or upcoming.', headers: ['Client', 'Milestone', 'Amount', 'Due', 'Status', ''], rows: queueMilestoneRows, empty: 'No payment milestones need attention.' },
    { key: 'invoices', label: 'Unpaid invoices', count: Number(queueCounts.unpaid_invoices) || 0, title: 'Unpaid invoices', hint: 'Draft and sent invoices that have not been paid.', headers: ['Client', 'Invoice', 'Amount', 'Status', 'Due', ''], rows: queueInvoiceRows, empty: 'No unpaid invoices.' },
    { key: 'tickets', label: 'Open tickets', count: Number(queueCounts.open_tickets) || 0, title: 'Open support tickets', hint: 'Support tickets that are not resolved or closed.', headers: ['Client', 'Ticket', 'Priority', 'Status', 'Updated', ''], rows: queueTicketRows, empty: 'No open support tickets.' }
  ];
  const renderQueueGroup = (group) => `<section class="ws-card ws-table-card">
    <div class="ws-card-head"><div><h2>${esc(group.title)}</h2><p>${esc(group.hint)}</p></div><span class="ws-badge">${group.count} item${group.count === 1 ? '' : 's'}</span></div>
    <div class="ws-table-wrap"><table class="ws-table"><thead><tr>${group.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${group.rows.length ? group.rows.join('') : `<tr><td colspan="${group.headers.length}" class="ws-table-empty">${esc(group.empty)}</td></tr>`}</tbody></table></div>
  </section>`;
  const selectedGroups = reviewQueueGroup === 'all' ? queueGroups : queueGroups.filter((g) => g.key === reviewQueueGroup);
  const queueContent = `
    <div class="ws-admin-filter">
      <button type="button" class="ws-btn ${reviewQueueGroup === 'all' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-review-group="all">All queues (${Number(queueCounts.total) || 0})</button>
      ${queueGroups.map((group) => `<button type="button" class="ws-btn ${reviewQueueGroup === group.key ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-review-group="${group.key}">${esc(group.label)} (${group.count})</button>`).join('')}
    </div>
    ${selectedGroups.map(renderQueueGroup).join('')}
  `;

  ctx.root.innerHTML = `
  <div class="ws-stats ws-stats-4">
    ${statCard('Pending approvals', Number(counts.pending) || 0, `${Number(counts.total) || 0} approval items total`)}
    ${statCard('Changes requested', Number(counts.changes_requested) || 0, 'Needs a client or admin follow-up')}
    ${statCard('Approved', Number(counts.approved) || 0, `${Number(counts.rejected) || 0} rejected`)}
    ${statCard('Review queues', Number(queueCounts.total) || 0, `${Number(queueCounts.payment_milestones) || 0} payment items / ${Number(queueCounts.unpaid_invoices) || 0} invoices`)}
  </div>
  <div class="ws-admin-toolbar">
    <div class="ws-admin-filter">
      <button type="button" class="ws-btn ${approvalsView === 'approvals' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-approvals-view="approvals">Client approvals (${Number(counts.pending) || 0} pending)</button>
      <button type="button" class="ws-btn ${approvalsView === 'queues' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-approvals-view="queues">Review queues (${Number(queueCounts.total) || 0})</button>
    </div>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-approvals>Refresh</button>
  </div>
  ${approvalsView === 'approvals' ? approvalContent : queueContent}`;

  ctx.root.querySelectorAll('[data-approvals-view]').forEach((btn) => btn.addEventListener('click', () => { approvalsView = btn.dataset.approvalsView; ctx.reload(); }));
  ctx.root.querySelector('[data-refresh-approvals]')?.addEventListener('click', () => ctx.reload());

  if (approvalsView === 'approvals') {
    const searchForm = ctx.root.querySelector('#ws-approvals-search');
    searchForm?.addEventListener('submit', (event) => { event.preventDefault(); approvalQuery = String(searchForm.querySelector('input[name="q"]')?.value || '').trim(); ctx.reload(); });
    ctx.root.querySelector('[data-clear-approval-search]')?.addEventListener('click', () => { approvalQuery = ''; ctx.reload(); });
    const kindSelect = ctx.root.querySelector('#ws-approval-kind');
    kindSelect?.addEventListener('change', () => { approvalKindFilter = kindSelect.value; ctx.reload(); });
    ctx.root.querySelectorAll('[data-approval-status-filter]').forEach((btn) => btn.addEventListener('click', () => { approvalStatusFilter = btn.dataset.approvalStatusFilter; ctx.reload(); }));
    ctx.root.querySelectorAll('[data-open-approval-client]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(btn.dataset.openApprovalClient, 'approvals')));
    ctx.root.querySelectorAll('[data-approval-review]').forEach((form) => {
      const id = form.dataset.approvalReview;
      const item = items.find((x) => String(x.id) === String(id));
      if (!item) return;
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const raw = formToObject(form);
        const btn = form.querySelector('button[type="submit"]');
        const status = form.querySelector('[data-approval-review-status]');
        setButtonLoading(btn, true, 'Saving...');
        if (status) status.textContent = 'Saving decision...';
        try {
          await ctx.mutate(`/api/workspace/admin/clients/${item.user_id}/approvals/${item.id}`, { method: 'PATCH', body: { status: raw.status, admin_response: raw.admin_response || '' } });
          ctx.notify('Approval item saved.');
          ctx.reload();
        } catch (error) {
          if (status) status.textContent = '';
          setButtonLoading(btn, false);
          ctx.notify(error.message || 'Could not save the approval item.', true);
        }
      });
      form.querySelector(`[data-approval-review-reset="${id}"]`)?.addEventListener('click', async (event) => {
        if (!confirmAction('Reopen this item for client approval? The previous client decision and comment will be cleared.')) return;
        const btn = event.currentTarget;
        setButtonLoading(btn, true, 'Reopening...');
        try {
          await ctx.mutate(`/api/workspace/admin/clients/${item.user_id}/approvals/${item.id}`, { method: 'PATCH', body: { reset: true } });
          ctx.notify('Approval item reopened for the client.');
          ctx.reload();
        } catch (error) {
          setButtonLoading(btn, false);
          ctx.notify(error.message || 'Could not reopen the approval item.', true);
        }
      });
    });
  } else {
    ctx.root.querySelectorAll('[data-review-group]').forEach((btn) => btn.addEventListener('click', () => { reviewQueueGroup = btn.dataset.reviewGroup; ctx.reload(); }));
    ctx.root.querySelectorAll('[data-queue-client]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(btn.dataset.queueClient, btn.dataset.queueTab)));
    ctx.root.querySelectorAll('[data-mark-paid-milestone]').forEach((btn) => btn.addEventListener('click', () => {
      const item = qMilestones.find((m) => String(m.id) === String(btn.dataset.markPaidMilestone));
      if (item) openPaymentDialog(ctx, { type: 'milestone', item, onDone: () => ctx.reload() });
    }));
    ctx.root.querySelectorAll('[data-mark-paid-invoice]').forEach((btn) => btn.addEventListener('click', () => {
      const item = qInvoices.find((inv) => String(inv.id) === String(btn.dataset.markPaidInvoice));
      if (item) openPaymentDialog(ctx, { type: 'invoice', item, onDone: () => ctx.reload() });
    }));
  }
  return () => {};
}

let paymentsTab = 'milestones';
let paymentsFilter = 'all';
let paymentsQuery = '';

async function mountPayments(ctx) {
  const data = await ctx.api('/api/workspace/admin/payments');
  if (!ctx.isCurrent()) return () => {};
  const summary = data.summary || {};
  const clients = data.clients || [];
  const milestones = data.milestones || [];
  const invoices = data.invoices || [];
  ctx.setDots({ payments: Number(summary.payments_due_count) || 0 });
  const needle = paymentsQuery.trim().toLowerCase();
  const matches = (...parts) => !needle || parts.some((part) => String(part || '').toLowerCase().includes(needle));
  const shownClients = clients.filter((c) => matches(c.name, c.email, c.package_name));
  const shownMilestones = milestones.filter((m) => matches(m.client_name, m.client_email, m.package_name, m.label, m.description, m.status));
  const shownInvoices = invoices.filter((inv) => matches(inv.client_name, inv.client_email, inv.package_name, inv.number, inv.description, inv.status));
  const milestoneCounts = { all: shownMilestones.length, due: shownMilestones.filter((m) => m.status === 'due').length, upcoming: shownMilestones.filter((m) => m.status === 'upcoming').length, paid: shownMilestones.filter((m) => m.status === 'paid').length, void: shownMilestones.filter((m) => m.status === 'void').length };
  const invoiceCounts = { all: shownInvoices.length, draft: shownInvoices.filter((i) => i.status === 'draft').length, sent: shownInvoices.filter((i) => i.status === 'sent').length, paid: shownInvoices.filter((i) => i.status === 'paid').length, void: shownInvoices.filter((i) => i.status === 'void').length };
  const clientCounts = { all: shownClients.length, balance: shownClients.filter((c) => Number(c.balance_cents) > 0).length, scheduled: shownClients.filter((c) => c.payment_scheduled).length, unscheduled: shownClients.filter((c) => !c.payment_scheduled).length };
  let filterDefs = [];
  let bodyHtml = '';
  if (paymentsTab === 'milestones') {
    filterDefs = [['all', 'All', milestoneCounts.all], ['due', 'Due', milestoneCounts.due], ['upcoming', 'Upcoming', milestoneCounts.upcoming], ['paid', 'Paid', milestoneCounts.paid], ['void', 'Void', milestoneCounts.void]];
    const rows = paymentsFilter === 'all' ? shownMilestones : shownMilestones.filter((m) => m.status === paymentsFilter);
    bodyHtml = `<section class="ws-card ws-table-card">
      <div class="ws-card-head"><div><h2>Payment milestones</h2><p>${rows.length} of ${milestones.length} milestone${milestones.length === 1 ? '' : 's'} shown. Marking a milestone paid updates the client balance and unlocks launch or handover when blocking payments are cleared.</p></div></div>
      <div class="ws-table-wrap"><table class="ws-table">
        <thead><tr><th scope="col">Client</th><th scope="col">Milestone</th><th scope="col">Amount</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col"></th></tr></thead>
        <tbody>${rows.length ? rows.map((m) => `<tr>
          <td>${clientAccountCell(m.client_name, m.client_email)}<small>${esc(m.package_name || '')}</small></td>
          <td><b>${esc(m.label)}</b>${m.blocking ? ' <span class="ws-badge ws-badge-warn">Blocks handover</span>' : ''}<br><small>${esc(m.description || '')}</small></td>
          <td><b>${esc(money(m.amount_cents || 0, m.currency || 'USD'))}</b><br><small>${Number(m.percent) || 0}%</small></td>
          <td>${esc(m.due_date || '-')}</td>
          <td>${badge(m.status, paymentStatusLabel(m.status))}${m.paid_at ? `<br><small>${esc(dateTime(m.paid_at))}${m.payment_method ? ' via ' + esc(m.payment_method) : ''}</small>` : ''}</td>
          <td><div class="ws-card-actions">
            ${!['paid', 'void'].includes(m.status) ? `<button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-mark-paid-milestone="${m.id}">Mark paid</button>` : ''}
            ${m.invoice_pdf_url ? `<a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(m.invoice_pdf_url)}" target="_blank" rel="noopener">Invoice</a>` : ''}
            <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-payment-client="${m.user_id}">Open billing</button>
          </div></td>
        </tr>`).join('') : `<tr><td colspan="6" class="ws-table-empty">No milestones match these filters.</td></tr>`}</tbody>
      </table></div>
    </section>`;
  } else if (paymentsTab === 'invoices') {
    filterDefs = [['all', 'All', invoiceCounts.all], ['draft', 'Draft', invoiceCounts.draft], ['sent', 'Sent', invoiceCounts.sent], ['paid', 'Paid', invoiceCounts.paid], ['void', 'Void', invoiceCounts.void]];
    const rows = paymentsFilter === 'all' ? shownInvoices : shownInvoices.filter((inv) => inv.status === paymentsFilter);
    bodyHtml = `<section class="ws-card ws-table-card">
      <div class="ws-card-head"><div><h2>Invoices</h2><p>${rows.length} of ${invoices.length} invoice${invoices.length === 1 ? '' : 's'} shown. Download PDFs, record payments and open the client billing tab to edit an invoice.</p></div></div>
      <div class="ws-table-wrap"><table class="ws-table">
        <thead><tr><th scope="col">Client</th><th scope="col">Invoice</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Due / paid</th><th scope="col"></th></tr></thead>
        <tbody>${rows.length ? rows.map((inv) => `<tr>
          <td>${clientAccountCell(inv.client_name, inv.client_email)}<small>${esc(inv.package_name || '')}</small></td>
          <td><b>${esc(inv.number)}</b><br><small>${esc(inv.description || '')}</small></td>
          <td><b>${esc(money(inv.amount_cents || 0, inv.currency || 'USD'))}</b></td>
          <td>${badge(inv.status, statusText(inv.status))}</td>
          <td>${esc(inv.due_date || '-')}${inv.paid_at ? `<br><small>Paid ${esc(dateTime(inv.paid_at))}${inv.payment_method ? ' via ' + esc(inv.payment_method) : ''}</small>` : ''}</td>
          <td><div class="ws-card-actions">
            ${!['paid', 'void'].includes(inv.status) ? `<button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-mark-paid-invoice="${inv.id}">Mark paid</button>` : ''}
            <a class="ws-btn ws-btn-ghost ws-btn-sm" href="${esc(inv.pdf_url)}" target="_blank" rel="noopener">PDF</a>
            <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-payment-client="${inv.user_id}">Open billing</button>
          </div></td>
        </tr>`).join('') : `<tr><td colspan="6" class="ws-table-empty">No invoices match these filters.</td></tr>`}</tbody>
      </table></div>
    </section>`;
  } else {
    filterDefs = [['all', 'All', clientCounts.all], ['balance', 'Balance due', clientCounts.balance], ['scheduled', 'Scheduled', clientCounts.scheduled], ['unscheduled', 'One-time', clientCounts.unscheduled]];
    let rows = shownClients;
    if (paymentsFilter === 'balance') rows = rows.filter((c) => Number(c.balance_cents) > 0);
    else if (paymentsFilter === 'scheduled') rows = rows.filter((c) => c.payment_scheduled);
    else if (paymentsFilter === 'unscheduled') rows = rows.filter((c) => !c.payment_scheduled);
    bodyHtml = `<section class="ws-card ws-table-card">
      <div class="ws-card-head"><div><h2>Client balances</h2><p>${rows.length} of ${clients.length} client${clients.length === 1 ? '' : 's'} shown. Open a client to create invoices, adjust schedules and update billing details.</p></div></div>
      <div class="ws-table-wrap"><table class="ws-table">
        <thead><tr><th scope="col">Client</th><th scope="col">Package</th><th scope="col">Total</th><th scope="col">Paid</th><th scope="col">Balance</th><th scope="col">Due now</th><th scope="col">Schedule</th><th scope="col"></th></tr></thead>
        <tbody>${rows.length ? rows.map((c) => `<tr>
          <td>${clientAccountCell(c.name, c.email)}</td>
          <td>${esc(c.package_name || 'Not set')}<br><small>${esc(c.currency || 'USD')}</small></td>
          <td><b>${esc(money(c.total_cents || 0, c.currency))}</b></td>
          <td>${esc(money(c.paid_cents || 0, c.currency))}</td>
          <td>${Number(c.balance_cents) > 0 ? `<span class="ws-badge ws-badge-warn">${esc(money(c.balance_cents || 0, c.currency))}</span>` : badge('paid', 'Paid')}</td>
          <td>${Number(c.payment_due_cents) > 0 ? `<b>${esc(money(c.payment_due_cents || 0, c.currency))}</b>${c.handover_blocked ? '<br><small>Handover blocked</small>' : ''}` : '-'}</td>
          <td>${c.payment_scheduled ? badge('active', 'Scheduled') : badge('draft', 'One-time')}${c.next_due ? `<br><small>Next: ${esc(c.next_due.label || '')}${c.next_due.due_date ? ' - ' + esc(c.next_due.due_date) : ''}</small>` : ''}</td>
          <td>${c.project_id ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-open-payment-client="${c.user_id}">Open billing</button>` : '<small>No project yet</small>'}</td>
        </tr>`).join('') : `<tr><td colspan="8" class="ws-table-empty">No clients match these filters.</td></tr>`}</tbody>
      </table></div>
    </section>`;
  }
  ctx.root.innerHTML = `
  <div class="ws-stats ws-stats-4">
    ${statCard('Contract value', money(summary.total_value_cents || 0, 'USD'), `${Number(summary.clients_with_balance) || 0} clients with a balance`)}
    ${statCard('Collected', money(summary.collected_cents || 0, 'USD'), `${Number(summary.paid_milestones) || 0} paid milestones / ${Number(summary.paid_invoices) || 0} paid invoices`)}
    ${statCard('Outstanding', money(summary.outstanding_cents || 0, 'USD'), `${Number(summary.scheduled_clients) || 0} clients on a payment schedule`)}
    ${statCard('Due now', money(summary.due_cents || 0, 'USD'), `${Number(summary.due_milestones) || 0} milestones due / ${Number(summary.sent_invoices) || 0} invoices sent`)}
  </div>
  <div class="ws-admin-toolbar">
    <form class="ws-admin-search" id="ws-payments-search" role="search">
      <label class="sr-only" for="ws-payments-q">Search payments</label>
      <input id="ws-payments-q" type="search" name="q" value="${esc(paymentsQuery)}" placeholder="Search client, package, milestone or invoice...">
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Search</button>
      ${paymentsQuery ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-clear-payments-search>Clear</button>' : ''}
    </form>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-payments>Refresh</button>
  </div>
  <div class="ws-admin-filter ws-admin-ticket-tabs">
    <button type="button" class="ws-btn ${paymentsTab === 'milestones' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-payments-tab="milestones">Milestones (${milestones.length})</button>
    <button type="button" class="ws-btn ${paymentsTab === 'invoices' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-payments-tab="invoices">Invoices (${invoices.length})</button>
    <button type="button" class="ws-btn ${paymentsTab === 'clients' ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-payments-tab="clients">Clients (${clients.length})</button>
  </div>
  <div class="ws-admin-filter">
    ${filterDefs.map(([value, label, count]) => `<button type="button" class="ws-btn ${paymentsFilter === value ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-payments-filter="${value}">${esc(label)} (${Number(count) || 0})</button>`).join('')}
  </div>
  ${bodyHtml}`;
  ctx.root.querySelectorAll('[data-payments-tab]').forEach((btn) => btn.addEventListener('click', () => { paymentsTab = btn.dataset.paymentsTab; paymentsFilter = 'all'; ctx.reload(); }));
  ctx.root.querySelectorAll('[data-payments-filter]').forEach((btn) => btn.addEventListener('click', () => { paymentsFilter = btn.dataset.paymentsFilter; ctx.reload(); }));
  const searchForm = ctx.root.querySelector('#ws-payments-search');
  searchForm?.addEventListener('submit', (event) => { event.preventDefault(); paymentsQuery = String(searchForm.querySelector('input[name="q"]')?.value || '').trim(); ctx.reload(); });
  ctx.root.querySelector('[data-clear-payments-search]')?.addEventListener('click', () => { paymentsQuery = ''; ctx.reload(); });
  ctx.root.querySelector('[data-refresh-payments]')?.addEventListener('click', () => ctx.reload());
  ctx.root.querySelectorAll('[data-open-payment-client]').forEach((btn) => btn.addEventListener('click', () => ctx.openClient(btn.dataset.openPaymentClient, 'billing')));
  ctx.root.querySelectorAll('[data-mark-paid-milestone]').forEach((btn) => btn.addEventListener('click', () => {
    const item = milestones.find((m) => String(m.id) === String(btn.dataset.markPaidMilestone));
    if (item) openPaymentDialog(ctx, { type: 'milestone', item, onDone: () => ctx.reload() });
  }));
  ctx.root.querySelectorAll('[data-mark-paid-invoice]').forEach((btn) => btn.addEventListener('click', () => {
    const item = invoices.find((inv) => String(inv.id) === String(btn.dataset.markPaidInvoice));
    if (item) openPaymentDialog(ctx, { type: 'invoice', item, onDone: () => ctx.reload() });
  }));
  return () => {};
}

let ticketStatus = 'all';
let ticketQuery = '';
let activeTicketId = null;

async function mountTickets(ctx) {
  const qs = new URLSearchParams();
  if (ticketStatus && ticketStatus !== 'all') qs.set('status', ticketStatus);
  if (ticketQuery) qs.set('q', ticketQuery);
  const data = await ctx.api(`/api/workspace/admin/tickets${qs.toString() ? '?' + qs.toString() : ''}`);
  if (!ctx.isCurrent()) return () => {};
  const tickets = data.tickets || [];
  ctx.setDots({ tickets: tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length });
  if (activeTicketId && !tickets.some((t) => String(t.id) === String(activeTicketId))) activeTicketId = null;
  const tabs = [['all', 'All'], ['open', 'Open'], ['in_progress', 'In progress'], ['waiting_client', 'Waiting client'], ['resolved', 'Resolved'], ['closed', 'Closed']];
  ctx.root.innerHTML = `
  <div class="ws-admin-toolbar">
    <form class="ws-admin-search" id="ws-ticket-search" role="search"><label class="sr-only" for="ws-ticket-q">Search tickets</label>
      <input id="ws-ticket-q" type="search" value="${esc(ticketQuery)}" placeholder="Search subject, client or email...">
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Search</button>
      ${ticketQuery ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-clear-ticket-search>Clear</button>' : ''}
    </form>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-tickets>Refresh</button>
  </div>
  <div class="ws-admin-filter ws-admin-ticket-tabs">${tabs.map(([value, label]) => `<button type="button" class="ws-btn ${ticketStatus === value ? 'ws-btn-primary' : 'ws-btn-ghost'} ws-btn-sm" data-ticket-status="${value}">${label}</button>`).join('')}</div>
  <div class="ws-admin-inbox">
    <aside class="ws-card ws-conv-panel"><div class="ws-conv-list" id="ws-ticket-list">${tickets.length ? tickets.map((t) => {
      const last = (t.replies || [])[t.replies.length - 1];
      return `<button type="button" class="ws-conv-item ${String(t.id) === String(activeTicketId) ? 'is-active' : ''}" data-ticket-id="${t.id}">
        <span class="ws-conv-top"><b>#${t.id} ${esc(t.subject)}</b>${t.priority === 'high' || t.priority === 'urgent' ? '<i class="ws-conv-unread">!</i>' : ''}</span>
        <small>${esc(t.client_name || '')} - ${esc(t.client_email || '')}</small>
        <span class="ws-conv-preview">${last ? esc(last.body || '').slice(0, 90) : 'No replies yet'}</span>
        <time>${esc(dateTime(t.updated_at))}</time>
        <span class="ws-badge-row">${badge(t.status, String(t.status || '').replace(/_/g, ' '))}${badge(t.category || 'general', t.category || 'general')}</span>
      </button>`;
    }).join('') : `<p class="ws-muted ws-conv-empty">${ticketStatus !== 'all' || ticketQuery ? 'No tickets match these filters.' : 'No support tickets yet.'}</p>`}</div></aside>
    <section class="ws-card ws-thread-panel" id="ws-admin-ticket-detail"></section>
  </div>`;
  const detail = ctx.root.querySelector('#ws-admin-ticket-detail');
  const drawDetail = () => {
    const t = tickets.find((x) => String(x.id) === String(activeTicketId));
    if (!t) { detail.innerHTML = '<div class="ws-empty-copy"><b>Select a ticket</b><p>Choose a support ticket to read the thread and reply.</p></div>'; return; }
    detail.innerHTML = `<header class="ws-thread-head"><div><b>#${t.id} ${esc(t.subject)}</b><small>${esc(t.client_name || '')} - ${esc(t.client_email || '')} - ${esc(dateTime(t.created_at))}</small></div><div class="ws-card-actions">${t.user_id ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" id="ws-ticket-open-client">Open client</button>` : ''}<span class="ws-badge">${esc(t.category || 'general')}</span></div></header>
      <div class="ws-thread-messages" id="ws-ticket-scroll">${(t.replies || []).length ? t.replies.map((r) => `<div class="ws-admin-msg ${r.author_role === 'admin' ? 'from-owner' : 'from-client'}"><div class="ws-admin-msg-meta"><b>${r.author_role === 'admin' ? 'Nexatech' : 'Client'}</b><time>${esc(dateTime(r.created_at))}</time></div><p class="ws-preline">${esc(r.body)}</p></div>`).join('') : '<p class="ws-muted">No replies yet.</p>'}</div>
      <form class="ws-admin-inline-form" id="ws-ticket-update"><span class="ws-card-tag">Ticket status</span>
        <div class="ws-form-grid"><label class="ws-field"><span>Status</span><select name="status">${options([['open', 'Open'], ['in_progress', 'In progress'], ['waiting_client', 'Waiting client'], ['resolved', 'Resolved'], ['closed', 'Closed']], t.status)}</select></label>
        <label class="ws-field"><span>Priority</span><select name="priority">${options([['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']], t.priority || 'normal')}</select></label></div>
        <div class="ws-card-actions"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="submit">Update ticket</button></div></form>
      <form class="ws-reply-form" id="ws-ticket-reply"><label class="ws-field"><span>Reply to client</span><textarea name="body" rows="3" maxlength="3000" placeholder="Write your reply..." required></textarea></label>
        <div class="ws-form-grid"><label class="ws-field"><span>Set status after reply</span><select name="status">${options([['waiting_client', 'Waiting for client'], ['in_progress', 'In progress'], ['open', 'Open'], ['resolved', 'Resolved'], ['closed', 'Closed']], 'waiting_client')}</select></label></div>
        <div class="ws-form-foot"><span class="ws-save-status" id="ws-ticket-reply-status" role="status"></span><button class="ws-btn ws-btn-primary ws-btn-sm" type="submit">Send reply</button></div></form>`;
    const scroll = ctx.root.querySelector('#ws-ticket-scroll'); if (scroll) scroll.scrollTop = scroll.scrollHeight;
    ctx.root.querySelector('#ws-ticket-open-client')?.addEventListener('click', () => ctx.openClient(t.user_id, 'overview'));
    const updateForm = ctx.root.querySelector('#ws-ticket-update');
    updateForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const b = formToObject(updateForm); const btn = updateForm.querySelector('button[type="submit"]'); setButtonLoading(btn, true, 'Updating...');
      try { await ctx.mutate(`/api/workspace/admin/tickets/${t.id}`, { method: 'PATCH', body: b }); ctx.notify('Ticket updated.'); ctx.reload(); }
      catch (error) { setButtonLoading(btn, false); ctx.notify(error.message || 'Could not update the ticket.', true); }
    });
    const replyForm = ctx.root.querySelector('#ws-ticket-reply');
    replyForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const b = formToObject(replyForm); if (!String(b.body || '').trim()) { ctx.notify('Write a reply before sending.', true); return; }
      const btn = replyForm.querySelector('button[type="submit"]'); const status = replyForm.querySelector('#ws-ticket-reply-status');
      setButtonLoading(btn, true, 'Sending...'); if (status) status.textContent = 'Sending...';
      try { await ctx.mutate(`/api/workspace/admin/tickets/${t.id}/replies`, { method: 'POST', body: b }); ctx.notify('Reply sent to the client.'); ctx.reload(); }
      catch (error) { if (status) status.textContent = ''; setButtonLoading(btn, false); ctx.notify(error.message || 'Could not send the reply.', true); }
    });
  };
  ctx.root.querySelectorAll('[data-ticket-id]').forEach((btn) => btn.addEventListener('click', () => {
    activeTicketId = btn.dataset.ticketId;
    ctx.root.querySelectorAll('[data-ticket-id]').forEach((b) => b.classList.toggle('is-active', b === btn));
    drawDetail();
  }));
  ctx.root.querySelectorAll('[data-ticket-status]').forEach((btn) => btn.addEventListener('click', () => { ticketStatus = btn.dataset.ticketStatus; ctx.reload(); }));
  const search = ctx.root.querySelector('#ws-ticket-search');
  search?.addEventListener('submit', (event) => { event.preventDefault(); ticketQuery = String(search.querySelector('input')?.value || '').trim(); ctx.reload(); });
  ctx.root.querySelector('[data-clear-ticket-search]')?.addEventListener('click', () => { ticketQuery = ''; ctx.reload(); });
  ctx.root.querySelector('[data-refresh-tickets]')?.addEventListener('click', () => ctx.reload());
  if (!activeTicketId && tickets.length) activeTicketId = String(tickets[0].id);
  if (activeTicketId) ctx.root.querySelectorAll('[data-ticket-id]').forEach((b) => b.classList.toggle('is-active', b.dataset.ticketId === String(activeTicketId)));
  drawDetail();
  return () => {};
}

let editingResourceId = null;

async function mountContent(ctx) {
  const data = await ctx.api('/api/workspace/admin/learn');
  if (!ctx.isCurrent()) return () => {};
  const resources = data.resources || [];
  const editing = resources.find((r) => String(r.id) === String(editingResourceId)) || null;
  if (editingResourceId && !editing) editingResourceId = null;
  const r = editing || { title: '', description: '', category: 'getting-started', kind: 'guide', url: '', content: '', sort_order: 0, published: true };
  ctx.root.innerHTML = `
  <form class="ws-card ws-form" id="ws-resource-form" novalidate>
    <div class="ws-card-head ws-card-head-flush"><div><span class="ws-card-tag">${editing ? 'Edit resource' : 'New resource'}</span><h3>${editing ? esc(r.title) : 'Add a training resource'}</h3></div>${editing ? `<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" id="ws-resource-cancel">Cancel edit</button>` : ''}</div>
    <p>Published resources unlock in every client's Learn tab after handover.</p>
    <div class="ws-form-grid">
      <label class="ws-field ws-field-wide"><span>Title *</span><input type="text" name="title" required maxlength="180" value="${esc(r.title || '')}" placeholder="e.g. How to process your first order"></label>
      <label class="ws-field"><span>Kind</span><select name="kind">${options([['guide', 'Guide'], ['video', 'Video'], ['checklist', 'Checklist'], ['link', 'Link']], r.kind || 'guide')}</select></label>
      <label class="ws-field"><span>Category</span><input type="text" name="category" maxlength="60" value="${esc(r.category || 'getting-started')}" placeholder="getting-started"></label>
      <label class="ws-field ws-field-wide"><span>Short description</span><input type="text" name="description" maxlength="600" value="${esc(r.description || '')}" placeholder="One line shown under the title"></label>
      <label class="ws-field ws-field-wide"><span>External URL <em>optional</em></span><input type="url" name="url" value="${esc(r.url || '')}" placeholder="https://... video or document link"></label>
      <label class="ws-field ws-field-wide"><span>Content <em>optional</em></span><textarea name="content" rows="5" maxlength="20000" placeholder="Written guide, checklist steps or notes...">${esc(r.content || '')}</textarea></label>
      <label class="ws-field"><span>Sort order</span><input type="number" name="sort_order" min="0" max="9999" value="${Number(r.sort_order) || 0}"></label>
      <label class="ws-check-field ws-admin-check"><input type="checkbox" name="published" ${r.published ? 'checked' : ''}><span>Published - visible to clients after handover</span></label>
    </div>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-resource-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">${editing ? 'Save changes' : 'Add resource'}</button></div>
  </form>
  <section class="ws-card ws-table-card">
    <div class="ws-card-head"><div><h2>Learn library</h2><p>${resources.length} resource${resources.length === 1 ? '' : 's'} - ${resources.filter((x) => x.published).length} published.</p></div><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-refresh-content>Refresh</button></div>
    <div class="ws-table-wrap"><table class="ws-table">
      <thead><tr><th scope="col">Resource</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Order</th><th scope="col">Updated</th><th scope="col"></th></tr></thead>
      <tbody>${resources.length ? resources.map((res) => `<tr>
        <td><b>${esc(res.title)}</b><br><small>${esc(res.description || res.category || '')}</small></td>
        <td><span class="ws-badge">${esc(res.kind)}</span> <small>${esc(res.category)}</small></td>
        <td>${res.published ? badge('completed', 'Published') : badge('draft', 'Draft')}</td>
        <td>${Number(res.sort_order) || 0}</td><td>${esc(dateTime(res.updated_at))}</td>
        <td><div class="ws-card-actions"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-edit-resource="${res.id}">Edit</button><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-delete-resource="${res.id}">Delete</button></div></td>
      </tr>`).join('') : '<tr><td colspan="6" class="ws-table-empty">No learning resources yet. Add the first guide above.</td></tr>'}</tbody>
    </table></div>
  </section>`;
  const form = ctx.root.querySelector('#ws-resource-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = formToObject(form);
    const body = { title: raw.title, description: raw.description, category: raw.category, kind: raw.kind, url: raw.url, content: raw.content, sort_order: Number(raw.sort_order) || 0, published: checked(form, 'published') };
    if (!String(body.title || '').trim()) { ctx.notify('Add a title for the resource.', true); return; }
    const btn = form.querySelector('button[type="submit"]'); const status = form.querySelector('#ws-resource-status');
    setButtonLoading(btn, true, 'Saving...'); if (status) status.textContent = 'Saving resource...';
    try {
      if (editing) await ctx.mutate(`/api/workspace/admin/learn/${editing.id}`, { method: 'PATCH', body });
      else await ctx.mutate('/api/workspace/admin/learn', { method: 'POST', body });
      editingResourceId = null; ctx.notify(editing ? 'Resource updated.' : 'Resource added.'); ctx.reload();
    } catch (error) { if (status) status.textContent = ''; setButtonLoading(btn, false); ctx.notify(error.message || 'Could not save the resource.', true); }
  });
  ctx.root.querySelector('#ws-resource-cancel')?.addEventListener('click', () => { editingResourceId = null; ctx.reload(); });
  ctx.root.querySelectorAll('[data-edit-resource]').forEach((btn) => btn.addEventListener('click', () => { editingResourceId = btn.dataset.editResource; ctx.reload().then(() => ctx.root.scrollIntoView({ behavior: 'smooth', block: 'start' })); }));
  ctx.root.querySelectorAll('[data-delete-resource]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirmAction('Delete this learning resource? Clients will no longer see it.')) return;
    try { await ctx.mutate(`/api/workspace/admin/learn/${btn.dataset.deleteResource}`, { method: 'DELETE', body: {} }); if (String(editingResourceId) === String(btn.dataset.deleteResource)) editingResourceId = null; ctx.notify('Resource deleted.'); ctx.reload(); }
    catch (error) { ctx.notify(error.message || 'Could not delete the resource.', true); }
  }));
  ctx.root.querySelector('[data-refresh-content]')?.addEventListener('click', () => ctx.reload());
  return () => {};
}

async function mountSettings(ctx) {
  const data = await ctx.api('/api/workspace/admin/settings');
  if (!ctx.isCurrent()) return () => {};
  const s = data.settings || {};
  ctx.root.innerHTML = `
  <form class="ws-card ws-form" id="ws-settings-form" novalidate>
    <span class="ws-card-tag">Support contact</span><h3>Client support details</h3>
    <p>Shown on the Support and Billing tabs and used for client replies.</p>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Support email *</span><input type="email" name="support_email" required value="${esc(s.support_email || '')}" placeholder="support@example.com"></label>
      <label class="ws-field"><span>WhatsApp number *</span><input type="tel" name="support_whatsapp" required value="${esc(s.support_whatsapp || '')}" placeholder="447411200927"><small>Digits with country code, no plus or spaces needed.</small></label>
      <label class="ws-field ws-field-wide"><span>Referral reward</span><input type="text" name="referral_reward" maxlength="240" value="${esc(s.referral_reward || '')}" placeholder="10% off your next project"></label>
    </div>
    <div class="ws-admin-divider"></div>
    <span class="ws-card-tag">Project defaults</span><h3>New project defaults</h3>
    <div class="ws-form-grid">
      <label class="ws-field"><span>Default support days</span><input type="number" name="default_support_days" min="0" max="3650" value="${esc(s.default_support_days || '30')}"></label>
      <label class="ws-field"><span>Default revision limit</span><input type="number" name="default_revision_limit" min="0" max="100" value="${esc(s.default_revision_limit || '2')}"></label>
    </div>
    <div class="ws-admin-divider"></div>
    <span class="ws-card-tag">Contract templates</span><h3>Default agreement wording</h3>
    <div class="ws-form-grid">
      <label class="ws-field ws-field-wide"><span>Scope of work</span><textarea name="contract_scope_template" rows="4" maxlength="12000">${esc(s.contract_scope_template || '')}</textarea></label>
      <label class="ws-field ws-field-wide"><span>Timeline</span><textarea name="contract_timeline_template" rows="4" maxlength="12000">${esc(s.contract_timeline_template || '')}</textarea></label>
      <label class="ws-field ws-field-wide"><span>Refund policy</span><textarea name="contract_refund_template" rows="4" maxlength="12000">${esc(s.contract_refund_template || '')}</textarea></label>
    </div>
    <div class="ws-form-foot"><span class="ws-save-status" id="ws-settings-status" role="status"></span><button class="ws-btn ws-btn-primary" type="submit">Save settings</button></div>
  </form>`;
  const form = ctx.root.querySelector('#ws-settings-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = formToObject(form);
    const btn = form.querySelector('button[type="submit"]'); const status = form.querySelector('#ws-settings-status');
    setButtonLoading(btn, true, 'Saving...'); if (status) status.textContent = 'Saving settings...';
    try {
      await ctx.mutate('/api/workspace/admin/settings', { method: 'PUT', body });
      if (status) status.textContent = 'Settings saved.';
      setButtonLoading(btn, false);
      ctx.notify('Workspace settings saved.');
    } catch (error) { if (status) status.textContent = ''; setButtonLoading(btn, false); ctx.notify(error.message || 'Could not save settings.', true); }
  });
  return () => {};
}

export async function mountAdminSection(section, ctx) {
  if (section === 'dashboard') return mountDashboard(ctx);
  if (section === 'clients') return mountClients(ctx);
  if (section === 'create') return mountCreate(ctx);
  if (section === 'messages') return mountMessages(ctx);
  if (section === 'approvals') return mountApprovals(ctx);
  if (section === 'payments' || section === 'billing') return mountPayments(ctx);
  if (section === 'tickets') return mountTickets(ctx);
  if (section === 'content') return mountContent(ctx);
  if (section === 'settings') return mountSettings(ctx);
  return () => {};
}
