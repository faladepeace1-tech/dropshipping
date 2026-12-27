import { $, api, csrfToken, loadBrand, workspaceAdminLogout } from './workspace-common.js';
import { SECTION_META, mountAdminSection } from './workspace-admin-sections.js';
import { mountClientDetail } from './workspace-admin-client.js';

const els = {
  alert: $('#ws-admin-alert'),
  content: $('#ws-admin-content'),
  title: $('#ws-admin-title'),
  subtitle: $('#ws-admin-subtitle'),
  eyebrow: $('#ws-admin-eyebrow'),
  logout: $('#ws-admin-logout'),
  nav: $('#ws-admin-nav'),
  main: $('#ws-admin-main'),
  msgDot: $('#ws-admin-msg-dot'),
  ticketDot: $('#ws-admin-ticket-dot'),
  approvalDot: $('#ws-admin-approval-dot'),
  paymentDot: $('#ws-admin-payment-dot')
};

const state = {
  token: 0,
  cleanup: null,
  route: { section: 'dashboard', userId: null, tab: null },
  dots: { messages: 0, tickets: 0, approvals: 0, payments: 0 },
  alertTimer: null
};

const SECTION_ALIASES = { billing: 'payments' };

function canonicalSection(section) {
  const key = String(section || '').trim();
  return SECTION_ALIASES[key] || key;
}

function adminLoginUrl() {
  const next = encodeURIComponent(location.pathname + location.search + location.hash);
  return `/workspace/admin/login?next=${next}`;
}

function showAlert(message, type = 'error') {
  if (!els.alert) return;
  clearTimeout(state.alertTimer);
  const tone = type === 'success' ? 'success' : 'error';
  els.alert.className = `ws-alert ws-alert-${tone}`;
  els.alert.setAttribute('role', tone === 'success' ? 'status' : 'alert');
  els.alert.textContent = message;
  els.alert.hidden = false;
  state.alertTimer = setTimeout(() => hideAlert(), tone === 'success' ? 4500 : 9000);
}

function hideAlert() {
  clearTimeout(state.alertTimer);
  if (!els.alert) return;
  els.alert.textContent = '';
  els.alert.hidden = true;
}

function routeHash(section, userId = null, tab = null) {
  if (section === 'client' && userId) return `#client/${encodeURIComponent(userId)}${tab ? '/' + encodeURIComponent(tab) : ''}`;
  return `#${section}`;
}

function parseRoute() {
  const raw = String(location.hash || '').replace(/^#/, '').trim();
  const parts = raw.split('/').filter(Boolean);
  if (parts[0] === 'client' && parts[1]) {
    return { section: 'client', userId: decodeURIComponent(parts[1]), tab: parts[2] ? decodeURIComponent(parts[2]) : 'overview' };
  }
  const requested = canonicalSection(parts[0]);
  const section = requested && SECTION_META[requested] && requested !== 'client' ? requested : 'dashboard';
  return { section, userId: null, tab: null };
}

function navigate(section) {
  const canonical = canonicalSection(section);
  const target = SECTION_META[canonical] ? canonical : 'dashboard';
  hideAlert();
  closeDrawer();
  const hash = routeHash(target === 'client' ? 'clients' : target);
  if (location.hash === hash) loadRoute();
  else location.hash = hash;
}

function openClient(userId, tab = 'overview') {
  if (!userId) return;
  hideAlert();
  closeDrawer();
  const hash = routeHash('client', userId, tab);
  if (location.hash === hash) loadRoute();
  else location.hash = hash;
}

function closeDrawer() {}

function setDots(next = {}) {
  state.dots = { ...state.dots, ...next };
  const apply = (el, value, label) => {
    if (!el) return;
    const n = Number(value) || 0;
    el.hidden = n <= 0;
    el.textContent = n > 99 ? '99+' : String(Math.max(0, n));
    if (el.parentElement) el.parentElement.setAttribute('aria-label', label ? `${label}, ${n} unread` : '');
  };
  apply(els.msgDot, state.dots.messages, 'Messages');
  apply(els.ticketDot, state.dots.tickets, 'Support tickets');
  apply(els.approvalDot, state.dots.approvals, 'Approvals and reviews');
  apply(els.paymentDot, state.dots.payments, 'Payments needing attention');
}

function updateChrome(route) {
  const meta = SECTION_META[route.section] || SECTION_META.dashboard;
  if (els.title) els.title.textContent = meta.title;
  if (els.subtitle) els.subtitle.textContent = meta.subtitle;
  if (els.eyebrow) els.eyebrow.textContent = route.section === 'client' ? 'Client workspace' : route.section === 'create' ? 'Clients' : 'Workspace admin';
  document.title = `${route.section === 'client' ? 'Client workspace' : meta.label} - Workspace Admin - Nexatech`;
  const navSection = route.section === 'client' || route.section === 'create' ? 'clients' : route.section;
  els.nav?.querySelectorAll('[data-admin-section]').forEach((btn) => {
    const active = btn.dataset.adminSection === navSection;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
  });
}

async function wsMutate(path, { method = 'POST', body = {} } = {}) {
  try {
    return await api(path, { method, headers: { 'X-Workspace-CSRF': csrfToken() }, body: JSON.stringify(body) });
  } catch (error) {
    if (error.status === 401) location.replace(adminLoginUrl());
    throw error;
  }
}

function renderFatal(error, section) {
  if (error.status === 401) {
    location.replace(adminLoginUrl());
    return;
  }
  if (error.status === 403) {
    showAlert('Admin access only. Sign in with your main admin account or an approved Workspace admin account.');
    if (els.content) {
      els.content.innerHTML = `<div class="ws-empty-card"><span class="ws-empty-icon" aria-hidden="true">!</span><div class="ws-empty-copy"><b>Admin access required</b><p>Sign in with your main admin username and password, or use a Client Workspace account listed in ADMIN_EMAILS.</p><div class="ws-card-actions"><a class="ws-btn ws-btn-primary ws-btn-sm" href="${adminLoginUrl()}">Admin sign in</a><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go-clients>Back to clients</button></div></div></div>`;
    }
    return;
  }
  showAlert(error.message || 'Could not load this Workspace admin section.');
  const retry = section === 'client' ? '<button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-admin-go-clients>Back to clients</button>' : '';
  if (els.content) {
    els.content.innerHTML = `<div class="ws-empty-card"><span class="ws-empty-icon" aria-hidden="true">!</span><div class="ws-empty-copy"><b>We could not load this section</b><p>Refresh or try again shortly.</p><div class="ws-card-actions"><button class="ws-btn ws-btn-primary ws-btn-sm" type="button" id="ws-admin-retry">Try again</button>${retry}</div></div></div>`;
  }
}

async function loadRoute({ silent = false } = {}) {
  const token = ++state.token;
  const route = parseRoute();
  state.route = route;
  if (route.section === 'payments' && String(location.hash || '').toLowerCase() === '#billing') {
    history.replaceState(null, '', `${location.pathname}${location.search}#payments`);
  }
  if (typeof state.cleanup === 'function') {
    try { state.cleanup(); } catch {}
    state.cleanup = null;
  }
  updateChrome(route);
  if (!silent && els.content) els.content.innerHTML = '<div class="ws-view-loading">Loading...</div>';
  const ctx = {
    root: els.content,
    api: (path) => api(path),
    mutate: wsMutate,
    notify: showAlert,
    reload: () => loadRoute({ silent: true }),
    isCurrent: () => token === state.token,
    navigate,
    openClient,
    setDots
  };
  try {
    const cleanup = route.section === 'client'
      ? await mountClientDetail(route.userId, route.tab, ctx)
      : await mountAdminSection(route.section, ctx);
    if (token !== state.token) { if (typeof cleanup === 'function') cleanup(); return; }
    state.cleanup = cleanup || null;
  } catch (error) {
    if (token !== state.token) return;
    renderFatal(error, route.section);
  }
}

function bind() {
  els.nav?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-admin-section]');
    if (!btn) return;
    hideAlert();
    navigate(btn.dataset.adminSection);
  });

  els.content?.addEventListener('click', (event) => {
    if (event.target.closest('#ws-admin-retry')) { hideAlert(); loadRoute(); }
    if (event.target.closest('[data-admin-go-clients]')) navigate('clients');
  });

  els.logout?.addEventListener('click', async () => {
    if (els.logout) els.logout.disabled = true;
    await workspaceAdminLogout();
  });

  window.addEventListener('hashchange', () => loadRoute());
}

function init() {
  loadBrand().catch(() => {});
  const params = new URLSearchParams(location.search);
  if (!location.hash) {
    const qSection = canonicalSection(params.get('section'));
    const qUser = params.get('userId');
    let hash = '#dashboard';
    if (qSection === 'client' && qUser) hash = routeHash('client', qUser, params.get('tab') || 'overview');
    else if (qSection && SECTION_META[qSection] && qSection !== 'client') hash = `#${qSection}`;
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  }
  bind();
  setDots({});
  loadRoute();
}

init();
