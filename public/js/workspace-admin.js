import { $, api, loadBrand, formatDate, escapeHtml, setButtonLoading, workspaceLogout } from './workspace-common.js';

const els = {
  alert: $('#ws-admin-alert'),
  content: $('#ws-admin-content'),
  refresh: $('#ws-admin-refresh'),
  logout: $('#ws-admin-logout'),
  usersBody: $('#ws-users-body'),
  stats: {
    total: $('#ws-stat-total'),
    verified: $('#ws-stat-verified'),
    unverified: $('#ws-stat-unverified'),
    admins: $('#ws-stat-admins'),
    recent: $('#ws-stat-recent')
  }
};

function showAlert(message) {
  if (!els.alert) return;
  els.alert.textContent = message;
  els.alert.hidden = false;
}

function hideAlert() {
  if (!els.alert) return;
  els.alert.textContent = '';
  els.alert.hidden = true;
}

function renderStats(stats = {}) {
  if (els.stats.total) els.stats.total.textContent = String(Number(stats.total_users) || 0);
  if (els.stats.verified) els.stats.verified.textContent = String(Number(stats.verified_users) || 0);
  if (els.stats.unverified) els.stats.unverified.textContent = String(Number(stats.unverified_users) || 0);
  if (els.stats.admins) els.stats.admins.textContent = String(Number(stats.admin_users) || 0);
  if (els.stats.recent) els.stats.recent.textContent = String(Number(stats.new_users_7d) || 0);
}

function renderUsers(users = []) {
  if (!els.usersBody) return;
  if (!users.length) {
    els.usersBody.innerHTML = '<tr><td colspan="5" class="ws-table-empty">No Workspace accounts yet.</td></tr>';
    return;
  }
  els.usersBody.innerHTML = users.map((user) => {
    const name = escapeHtml(user.name || 'Unnamed');
    const email = escapeHtml(user.email || '');
    const initial = escapeHtml((String(user.name || user.email || 'N').trim()[0] || 'N').toUpperCase());
    const isAdmin = user.role === 'admin';
    const verified = user.email_verified
      ? '<span class="ws-badge ws-badge-ok">Verified</span>'
      : '<span class="ws-badge ws-badge-warn">Pending</span>';
    const google = user.google_linked ? '<span class="ws-badge ws-badge-muted">Google</span>' : '';
    return `<tr>
      <td><div class="ws-account-cell"><span class="ws-avatar">${initial}</span><div><b>${name}</b><small>${email}</small></div></div></td>
      <td><span class="ws-badge ${isAdmin ? 'ws-badge-admin' : ''}">${isAdmin ? 'Admin' : 'Client'}</span></td>
      <td><div class="ws-badge-row">${verified}${google}</div></td>
      <td>${escapeHtml(formatDate(user.created_at))}</td>
      <td>${escapeHtml(formatDate(user.last_login))}</td>
    </tr>`;
  }).join('');
}

async function loadOverview() {
  hideAlert();
  setButtonLoading(els.refresh, true, 'Refreshing...');
  try {
    const data = await api('/api/workspace/admin/overview');
    renderStats(data.stats || {});
    renderUsers(Array.isArray(data.users) ? data.users : []);
  } catch (error) {
    if (error.status === 401) {
      location.replace('/workspace/login?error=session');
      return;
    }
    if (error.status === 403) {
      if (els.content) els.content.hidden = true;
      showAlert('Admin access only. Your account does not have permission to view Workspace accounts.');
      return;
    }
    showAlert(error.message || 'Could not load Workspace accounts.');
  } finally {
    setButtonLoading(els.refresh, false);
  }
}

function init() {
  loadBrand();
  els.refresh?.addEventListener('click', loadOverview);
  els.logout?.addEventListener('click', async () => {
    els.logout.disabled = true;
    await workspaceLogout();
  });
  loadOverview();
}

init();
