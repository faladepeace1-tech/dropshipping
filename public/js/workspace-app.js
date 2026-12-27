import { $, $$, api, csrfToken, loadBrand, formatDate, escapeHtml, workspaceLogout } from './workspace-common.js';
import { renderWorkspaceView, mountWorkspaceView } from './workspace-views.js';

const VIEWS = [
  {
    id: 'home',
    label: 'Home',
    icon: 'overview',
    description: 'Your next step, build progress, payment summary and latest project updates in one place.'
  },
  {
    id: 'build',
    label: 'Build',
    icon: 'progress',
    description: 'Five clear build stages with your brief, approvals, store access and launch checklist inline.',
    badge: 'approvals'
  },
  {
    id: 'payments',
    label: 'Payments',
    icon: 'billing',
    description: 'Review your plan total, milestone schedule, balance, invoices and receipts.',
    badge: 'payments'
  },
  {
    id: 'messages',
    label: 'Messages',
    icon: 'messages',
    description: 'Your full-screen private chat with the Nexatech team, including attachments, calls and timestamps.',
    badge: 'messages',
    href: '/workspace/messages'
  },
  {
    id: 'more',
    label: 'More',
    icon: 'more',
    description: 'Files, contract, support, training, referrals and account settings.'
  }
];

const SUBVIEWS = [
  { id: 'more-files', label: 'Files', icon: 'files', description: 'Access files from Nexatech and share your own logos, brand notes and documents.' },
  { id: 'more-contract', label: 'Contract', icon: 'contract', description: 'Read the scope, timeline and refund policy, then accept and sign your agreement.' },
  { id: 'more-support', label: 'Support', icon: 'support', description: 'See your remaining support days and open or track support tickets.' },
  { id: 'more-learn', label: 'Learn', icon: 'learn', description: 'Watch walkthroughs, learn how to process your first order and follow the ad playbook.' },
  { id: 'more-refer', label: 'Refer & Review', icon: 'refer', description: 'Share your referral link and, after handover, leave a testimonial and portfolio permission.' }
];

const VIEW_MAP = new Map([...VIEWS, ...SUBVIEWS].map((view) => [view.id, view]));
const ACCOUNT_VIEW = { id: 'account', label: 'Account settings', icon: 'account', description: 'Your Workspace account details and current sign-in method.' };
const LEGACY_VIEWS = {
  overview: { view: 'home' },
  progress: { view: 'build' },
  onboarding: { view: 'build', focus: 'ws-brief' },
  approvals: { view: 'build', focus: 'ws-approvals' },
  timeline: { view: 'build', focus: 'ws-activity' },
  'store-access': { view: 'build', focus: 'ws-store-access' },
  handover: { view: 'build', focus: 'ws-handover' },
  billing: { view: 'payments' },
  files: { view: 'more-files' },
  contract: { view: 'more-contract' },
  support: { view: 'more-support' },
  learn: { view: 'more-learn' },
  refer: { view: 'more-refer' },
  'refer-review': { view: 'more-refer' },
  account: { view: 'account' },
  'more-account': { view: 'account' }
};
const SIDEBAR_PREF = 'ws_sidebar_collapsed';

const ICONS = {
  overview: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  progress: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  onboarding: '<path d="M9 5h11v16H4V5h5"/><path d="M9 3h6v4H9z"/><path d="M8 12h8M8 16h6"/>',
  approvals: '<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
  messages: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l2-2.2a8.4 8.4 0 1 1 16-7.3Z"/>',
  files: '<path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  timeline: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  billing: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19"/><path d="M7 15h4"/>',
  contract: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 12h7M9 16h4"/>',
  store: '<path d="M3 9 5 4h14l2 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/>',
  handover: '<path d="m21 8-9-5-9 5 9 5 9-5Z"/><path d="m3 8 9 5 9-5"/><path d="M3 8v8l9 5 9-5V8"/><path d="m9 15 2 2 4-4"/>',
  support: '<path d="M4 13a8 8 0 0 1 16 0"/><path d="M4 13v4a2 2 0 0 0 2 2h2v-6H6a2 2 0 0 0-2 2Z"/><path d="M20 13v4a2 2 0 0 1-2 2h-2v-6h2a2 2 0 0 1 2 2Z"/><path d="M12 21h4"/>',
  learn: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v18h4.5a2.5 2.5 0 0 0 2.5-2.5v-13Z"/>',
  refer: '<circle cx="8" cy="8" r="3"/><path d="M2.5 20a5.5 5.5 0 0 1 11 0"/><path d="M16 8h6M19 5v6"/><circle cx="17" cy="16" r="3"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'
};

function iconSvg(name, size = 20) {
  const body = ICONS[name] || ICONS.overview;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const els = {
  sidebar: $('#ws-sidebar'),
  nav: $('#ws-side-nav'),
  backdrop: $('#ws-side-backdrop'),
  menuBtn: $('#ws-menu-btn'),
  collapseBtn: $('#ws-sidebar-toggle'),
  title: $('#ws-page-title'),
  content: $('#ws-content'),
  host: $('#ws-view-host'),
  alert: $('#ws-page-alert'),
  initial: $('#ws-user-initial'),
  avatar: $('#ws-user-avatar'),
  userName: $('#ws-user-name'),
  userEmail: $('#ws-user-email'),
  userRole: $('#ws-user-role'),
  adminLink: $('#ws-admin-link'),
  logoutBtn: $('#ws-logout-btn'),
  notifyBtn: $('#ws-notify-btn'),
  notifyDot: $('#ws-notify-dot'),
  notifyPanel: $('#ws-notify-panel'),
  notifyClose: $('#ws-notify-close'),
  notifyEmpty: $('#ws-notify-empty'),
  notifyList: $('#ws-notify-list'),
  whatsapp: $('#ws-whatsapp-btn')
};

const state = {
  user: null,
  badges: { messages: 0, approvals: 0, payments: 0 },
  view: 'home',
  data: null,
  viewToken: 0,
  cleanupView: null,
  alertTimer: null,
  drawerOpen: false,
  notifyOpen: false,
  pendingFocus: ''
};

const mobileQuery = window.matchMedia('(max-width: 960px)');

function resolveView(value) {
  const id = String(value || '').replace(/^#/, '').trim();
  if (id === 'account' || id === 'more-account') return { view: 'account', focus: '' };
  if (id === 'more' || SUBVIEWS.some((sub) => sub.id === id)) return { view: id, focus: '' };
  if (VIEWS.some((view) => view.id === id)) return { view: id, focus: '' };
  if (LEGACY_VIEWS[id]) return { ...LEGACY_VIEWS[id] };
  return { view: 'home', focus: '' };
}

function normalizeView(value) {
  return resolveView(value).view;
}

function currentHashView() {
  return resolveView(location.hash || 'home').view;
}

function showAlert(message, type = 'error') {
  if (!els.alert) return;
  clearTimeout(state.alertTimer);
  const tone = type === 'success' ? 'success' : 'error';
  els.alert.className = `ws-alert ws-alert-${tone}`;
  els.alert.setAttribute('role', tone === 'success' ? 'status' : 'alert');
  els.alert.textContent = message;
  els.alert.hidden = false;
  state.alertTimer = setTimeout(() => hideAlert(), tone === 'success' ? 4500 : 8000);
}

function hideAlert() {
  clearTimeout(state.alertTimer);
  if (!els.alert) return;
  els.alert.textContent = '';
  els.alert.hidden = true;
}

function renderNav() {
  if (!els.nav) return;
  const links = VIEWS.map((view) => {
    const badge = view.badge
      ? `<span class="ws-side-badge ws-side-badge-${view.badge}" id="ws-badge-${view.badge}" hidden></span>`
      : '';
    const href = view.href || `#${view.id}`;
    const viewAttr = view.href ? '' : ` data-ws-view="${view.id}"`;
    return `<a class="ws-side-link" href="${href}"${viewAttr} title="${escapeHtml(view.label)}">
      <span class="ws-side-icon" aria-hidden="true">${iconSvg(view.icon)}</span>
      <span class="ws-side-text">${escapeHtml(view.label)}</span>
      ${badge}
    </a>`;
  }).join('');
  els.nav.innerHTML = `<span class="ws-side-label">Client Workspace</span>${links}`;
}

function setBadge(id, count) {
  const el = document.getElementById(id);
  if (!el) return;
  const value = Math.max(0, Number(count) || 0);
  el.hidden = value <= 0;
  el.textContent = value > 99 ? '99+' : String(value);
}

function renderBadges() {
  const messages = Math.max(0, Number(state.badges.messages) || 0);
  const approvals = Math.max(0, Number(state.badges.approvals) || 0);
  const payments = Math.max(0, Number(state.badges.payments) || 0);
  setBadge('ws-badge-messages', messages);
  setBadge('ws-badge-approvals', approvals);
  setBadge('ws-badge-payments', payments);
  setBadge('ws-tab-badge-messages', messages);
  setBadge('ws-tab-badge-approvals', approvals);
  setBadge('ws-tab-badge-payments', payments);

  const entries = [];
  if (payments > 0) {
    entries.push({
      view: 'payments',
      label: 'Payment due now',
      detail: 'A project milestone is ready to pay online.'
    });
  }
  if (approvals > 0) {
    entries.push({
      view: 'build',
      label: `${approvals} item${approvals === 1 ? '' : 's'} waiting for approval`,
      detail: 'Open Build to review products, designs or your project brief.'
    });
  }
  if (messages > 0) {
    entries.push({
      href: '/workspace/messages',
      label: `${messages} unread message${messages === 1 ? '' : 's'}`,
      detail: 'Open Messages to read the latest from Nexatech.'
    });
  }
  const total = messages + approvals + payments;
  if (els.notifyDot) els.notifyDot.hidden = total <= 0;
  if (els.notifyBtn) els.notifyBtn.setAttribute('aria-label', total > 0 ? `Notifications, ${total} unread` : 'Notifications');
  if (els.notifyEmpty) els.notifyEmpty.hidden = entries.length > 0;
  if (els.notifyList) {
    els.notifyList.innerHTML = entries.map((entry) => {
      const href = entry.href || `#${entry.view}`;
      const viewAttr = entry.href ? '' : ` data-ws-view="${entry.view}"`;
      return `<a class="ws-notify-item" href="${href}"${viewAttr}>
      <b>${escapeHtml(entry.label)}</b>
      <small>${escapeHtml(entry.detail)}</small>
    </a>`;
    }).join('');
  }
}

function safeAvatarUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function renderUser() {
  const user = state.user || {};
  const name = String(user.name || '').trim() || 'Client';
  const email = String(user.email || '');
  const initial = (name[0] || 'N').toUpperCase();
  const isAdmin = user.role === 'admin';
  const avatarUrl = safeAvatarUrl(user.avatar_url);
  if (els.initial) {
    els.initial.textContent = initial;
    els.initial.hidden = !!avatarUrl;
  }
  if (els.avatar) {
    els.avatar.hidden = !avatarUrl;
    if (avatarUrl) els.avatar.src = avatarUrl;
    else els.avatar.removeAttribute('src');
  }
  if (els.userName) els.userName.textContent = name;
  if (els.userEmail) els.userEmail.textContent = email;
  if (els.userRole) {
    els.userRole.textContent = isAdmin ? 'Admin' : 'Client';
    els.userRole.hidden = false;
    els.userRole.classList.toggle('is-admin', isAdmin);
  }
  if (els.adminLink) els.adminLink.hidden = !isAdmin;
}

function renderAccount() {
  const user = state.user || {};
  const name = String(user.name || '').trim() || 'Client';
  const email = String(user.email || '');
  const verified = user.email_verified ? '<span class="ws-badge ws-badge-ok">Verified</span>' : '<span class="ws-badge ws-badge-warn">Pending</span>';
  const method = user.google_linked ? 'Google' : 'Email and password';
  const role = user.role === 'admin' ? 'Admin' : 'Client';
  return `<div class="ws-view-head">
    <span class="ws-eyebrow">Your account</span>
    <h2>Account settings</h2>
    <p>Your Workspace account details and current sign-in method.</p>
  </div>
  <div class="ws-account-grid">
    <section class="ws-card">
      <span class="ws-card-tag">Account &amp; security</span>
      <h3>${escapeHtml(name)}</h3>
      <dl class="ws-details">
        <div><dt>Name</dt><dd>${escapeHtml(name)}</dd></div>
        <div><dt>Email</dt><dd>${escapeHtml(email || '-')}</dd></div>
        <div><dt>Email status</dt><dd>${verified}</dd></div>
        <div><dt>Sign-in method</dt><dd>${escapeHtml(method)}</dd></div>
        <div><dt>Role</dt><dd><span class="ws-badge ${user.role === 'admin' ? 'ws-badge-admin' : ''}">${escapeHtml(role)}</span></dd></div>
        <div><dt>Member since</dt><dd>${escapeHtml(formatDate(user.created_at))}</dd></div>
      </dl>
    </section>
    <section class="ws-card ws-card-accent">
      <span class="ws-card-tag">Need help?</span>
      <h3>Talk to Nexatech</h3>
      <p>Use the WhatsApp support button or Messages once your Workspace thread is connected. Never share your account passwords.</p>
      <div class="ws-card-actions">
        <a class="ws-btn ws-btn-primary" href="${escapeHtml(els.whatsapp?.href || 'https://wa.me/447411200927')}" target="_blank" rel="noopener">WhatsApp support</a>
        <a class="ws-btn ws-btn-ghost" href="/">Back to website</a>
      </div>
    </section>
  </div>`;
}

function refreshBadges() {
  if (!state.user) return Promise.resolve();
  return api('/api/workspace/me').then((data) => {
    state.badges = {
      messages: Number(data?.badges?.messages) || 0,
      approvals: Number(data?.badges?.approvals) || 0,
      payments: state.badges.payments || 0
    };
    renderBadges();
  }).catch(() => {});
}

async function wsMutate(path, { method = 'POST', body = {} } = {}) {
  try {
    return await api(path, { method, headers: { 'X-Workspace-CSRF': csrfToken() }, body: JSON.stringify(body) });
  } catch (error) {
    if (error.status === 401) {
      const next = encodeURIComponent(location.pathname + location.search + location.hash);
      location.replace(`/workspace/login?next=${next}`);
    }
    throw error;
  }
}

function renderViewError(view, message) {
  return `<div class="ws-view-head"><span class="ws-eyebrow">Client Workspace</span><h2>${escapeHtml(view.label)}</h2></div>
  <div class="ws-empty-card"><span class="ws-empty-icon" aria-hidden="true">${iconSvg('lock', 26)}</span>
  <div class="ws-empty-copy"><b>We could not load this section</b><p>${escapeHtml(message || 'Refresh the page or try again shortly.')}</p>
  <button class="ws-btn ws-btn-primary ws-btn-sm" type="button" data-ws-retry>Try again</button></div></div>`;
}

function reloadCurrentView() {
  return Promise.resolve(renderView(state.view)).then(() => refreshBadges());
}

function applyPendingFocus() {
  const id = state.pendingFocus;
  state.pendingFocus = '';
  if (!id) return;
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function renderView(viewId) {
  const token = ++state.viewToken;
  if (typeof state.cleanupView === 'function') {
    try { state.cleanupView(); } catch {}
    state.cleanupView = null;
  }
  if (!els.host) return Promise.resolve();
  if (viewId === 'account') {
    if (!state.user) {
      els.host.innerHTML = '<div class="ws-view-loading">Loading your account...</div>';
      return Promise.resolve();
    }
    els.host.innerHTML = renderAccount();
    return Promise.resolve();
  }
  const view = VIEW_MAP.get(viewId) || VIEW_MAP.get('home');
  if (!state.data) els.host.innerHTML = '<div class="ws-view-loading">Loading your Workspace...</div>';
  return api('/api/workspace/data').then((data) => {
    if (token !== state.viewToken) return;
    state.data = data;
    state.badges.payments = data?.summary?.payment_due ? 1 : 0;
    renderBadges();
    const ctx = {
      data, user: state.user || {}, meta: view, iconSvg, root: els.host,
      notify: (message, isError = false) => showAlert(message, isError ? 'error' : 'success'),
      mutate: wsMutate,
      reload: reloadCurrentView
    };
    els.host.innerHTML = renderWorkspaceView(viewId, ctx);
    state.cleanupView = mountWorkspaceView(viewId, ctx) || null;
    applyPendingFocus();
  }).catch((error) => {
    if (token !== state.viewToken) return;
    if (error.status === 401) {
      const next = encodeURIComponent(location.pathname + location.search + location.hash);
      location.replace(`/workspace/login?next=${next}`);
      return;
    }
    showAlert(error.message || 'Could not load your Workspace project.');
    els.host.innerHTML = renderViewError(view, error.message);
  });
}

function closeNotifications(restoreFocus = false) {
  if (!state.notifyOpen) return;
  state.notifyOpen = false;
  if (els.notifyPanel) els.notifyPanel.hidden = true;
  if (els.notifyBtn) els.notifyBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) els.notifyBtn?.focus();
}

function openNotifications() {
  if (!els.notifyPanel) return;
  state.notifyOpen = true;
  els.notifyPanel.hidden = false;
  els.notifyBtn?.setAttribute('aria-expanded', 'true');
  const target = els.notifyList?.querySelector('a') || els.notifyClose;
  setTimeout(() => target?.focus(), 20);
}

function closeDrawer({ restoreFocus = true } = {}) {
  if (!state.drawerOpen) return;
  state.drawerOpen = false;
  document.body.classList.remove('ws-drawer-open');
  if (els.backdrop) els.backdrop.hidden = true;
  if (els.menuBtn) {
    els.menuBtn.setAttribute('aria-expanded', 'false');
    els.menuBtn.setAttribute('aria-label', 'Open navigation menu');
  }
  if (els.sidebar) {
    els.sidebar.removeAttribute('role');
    els.sidebar.removeAttribute('aria-modal');
    els.sidebar.removeAttribute('inert');
  }
  if (restoreFocus) els.menuBtn?.focus();
}

function openDrawer() {
  if (!mobileQuery.matches || !els.sidebar) return;
  state.drawerOpen = true;
  closeNotifications();
  document.body.classList.add('ws-drawer-open');
  if (els.backdrop) els.backdrop.hidden = false;
  if (els.menuBtn) {
    els.menuBtn.setAttribute('aria-expanded', 'true');
    els.menuBtn.setAttribute('aria-label', 'Close navigation menu');
  }
  els.sidebar.setAttribute('role', 'dialog');
  els.sidebar.setAttribute('aria-modal', 'true');
  const first = els.sidebar.querySelector('.ws-side-link');
  setTimeout(() => first?.focus(), 30);
}

function toggleDrawer() {
  if (state.drawerOpen) closeDrawer();
  else openDrawer();
}

function applyCollapsed(collapsed, persist = true) {
  document.body.classList.toggle('ws-sidebar-collapsed', !!collapsed);
  if (els.collapseBtn) {
    els.collapseBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    els.collapseBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    els.collapseBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  }
  if (persist) {
    try { localStorage.setItem(SIDEBAR_PREF, collapsed ? '1' : '0'); } catch {}
  }
}

function setView(value, { moveFocus = false, focus = '' } = {}) {
  const resolved = resolveView(value);
  const viewId = resolved.view;
  if (viewId === 'messages') {
    location.replace('/workspace/messages');
    return;
  }
  state.view = viewId;
  state.pendingFocus = focus || resolved.focus || '';
  hideAlert();
  if (location.hash && location.hash !== `#${viewId}`) {
    try { history.replaceState(null, '', `#${viewId}`); } catch {}
  }
  const meta = viewId === 'account' ? ACCOUNT_VIEW : (VIEW_MAP.get(viewId) || VIEW_MAP.get('home'));
  if (els.title) els.title.textContent = meta.label;
  document.title = `${meta.label} - Workspace - Nexatech`;

  const activeGroup = viewId === 'account' || String(viewId).startsWith('more-') ? 'more' : viewId;
  $$('[data-ws-view]').forEach((link) => {
    const inNav = link.closest('.ws-side-nav') || link.closest('.ws-bottom-tabs');
    const isAccount = link.id === 'ws-account-link';
    if (!inNav && !isAccount) return;
    let active = false;
    if (isAccount) active = viewId === 'account';
    else {
      const target = normalizeView(link.dataset.wsView);
      const targetGroup = target === 'account' || String(target).startsWith('more-') ? 'more' : target;
      active = targetGroup === activeGroup;
    }
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  renderView(viewId);
  if (moveFocus) {
    closeDrawer({ restoreFocus: false });
    requestAnimationFrame(() => els.content?.focus({ preventScroll: true }));
  }
}

function applyBrand(brand) {
  if (!brand || !els.whatsapp) return;
  const number = String(brand.whatsapp_number || '447411200927').replace(/\D/g, '') || '447411200927';
  const text = encodeURIComponent('Hi Nexatech, I need support with my Workspace.');
  els.whatsapp.href = `https://wa.me/${number}?text=${text}`;
}

function bind() {
  renderNav();
  let focusAfterHashChange = false;
  let pendingHashFocus = '';

  document.addEventListener('click', (event) => {
    const retry = event.target.closest('[data-ws-retry]');
    if (retry) {
      event.preventDefault();
      hideAlert();
      renderView(state.view);
      return;
    }
    const jump = event.target.closest('[data-ws-jump]');
    if (jump) {
      event.preventDefault();
      const target = document.getElementById(jump.dataset.wsJump);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const link = event.target.closest('a[data-ws-view]');
    if (link) {
      event.preventDefault();
      if (link.dataset.wsView === 'messages') {
        closeNotifications();
        if (link.closest('.ws-sidebar')) closeDrawer({ restoreFocus: false });
        location.href = '/workspace/messages';
        return;
      }
      const resolved = resolveView(link.dataset.wsView);
      const viewId = resolved.view;
      const focus = link.dataset.wsFocus || resolved.focus || '';
      closeNotifications();
      if (link.closest('.ws-sidebar')) closeDrawer({ restoreFocus: false });
      if (currentHashView() === viewId) setView(viewId, { moveFocus: true, focus });
      else {
        focusAfterHashChange = true;
        pendingHashFocus = focus;
        location.hash = viewId;
      }
      return;
    }
    if (state.notifyOpen && !event.target.closest('.ws-notify-wrap')) closeNotifications();
  });

  window.addEventListener('hashchange', () => {
    closeNotifications();
    const resolved = resolveView(location.hash || 'home');
    if (resolved.view === 'messages') {
      location.replace('/workspace/messages');
      return;
    }
    setView(resolved.view, { moveFocus: focusAfterHashChange, focus: pendingHashFocus || resolved.focus });
    pendingHashFocus = '';
    focusAfterHashChange = false;
  });

  els.menuBtn?.addEventListener('click', toggleDrawer);
  els.backdrop?.addEventListener('click', () => closeDrawer());
  els.collapseBtn?.addEventListener('click', () => {
    applyCollapsed(!document.body.classList.contains('ws-sidebar-collapsed'));
  });

  els.notifyBtn?.addEventListener('click', () => {
    if (state.notifyOpen) closeNotifications(true);
    else openNotifications();
  });
  els.notifyClose?.addEventListener('click', () => closeNotifications(true));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.notifyOpen) {
        closeNotifications(true);
        return;
      }
      if (state.drawerOpen) {
        closeDrawer();
        return;
      }
    }
    if (event.key === 'Tab' && state.drawerOpen && mobileQuery.matches) {
      const focusable = $$('a[href], button:not([disabled])', els.sidebar).filter((el) => !el.hidden && el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.user) refreshBadges();
  });

  mobileQuery.addEventListener?.('change', (event) => {
    if (!event.matches) closeDrawer({ restoreFocus: false });
    else closeNotifications();
  });

  els.logoutBtn?.addEventListener('click', async () => {
    if (els.logoutBtn) els.logoutBtn.disabled = true;
    await workspaceLogout();
  });
}

async function init() {
  if (resolveView(location.hash || 'home').view === 'messages') {
    location.replace('/workspace/messages');
    return;
  }
  bind();
  let storedCollapsed = false;
  try { storedCollapsed = localStorage.getItem(SIDEBAR_PREF) === '1'; } catch {}
  applyCollapsed(storedCollapsed, false);

  loadBrand().then(applyBrand).catch(() => {});

  if (location.hash) setView(location.hash);
  else setView('home');

  try {
    const data = await api('/api/workspace/me');
    state.user = data.user || {};
    state.badges = {
      messages: Number(data?.badges?.messages) || 0,
      approvals: Number(data?.badges?.approvals) || 0
    };
    renderUser();
    renderBadges();
    renderView(state.view);
  } catch (error) {
    if (error.status === 401) {
      const next = encodeURIComponent(location.pathname + location.search + location.hash);
      location.replace(`/workspace/login?next=${next}`);
      return;
    }
    showAlert(error.message || 'Could not load your Workspace account.');
    if (els.host) {
      els.host.innerHTML = `<div class="ws-empty-card"><span class="ws-empty-icon" aria-hidden="true">${iconSvg('lock', 26)}</span><div class="ws-empty-copy"><b>Workspace unavailable</b><p>Refresh the page or try again shortly.</p></div></div>`;
    }
  }
}

init();
