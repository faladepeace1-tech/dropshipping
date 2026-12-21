import { $, api, loadBrand, formatDate, workspaceLogout } from './workspace-common.js';

const els = {
  alert: $('#ws-page-alert'),
  initial: $('#ws-user-initial'),
  userName: $('#ws-user-name'),
  userEmail: $('#ws-user-email'),
  welcomeName: $('#ws-welcome-name'),
  detailName: $('#ws-detail-name'),
  detailEmail: $('#ws-detail-email'),
  detailVerified: $('#ws-detail-verified'),
  detailMethod: $('#ws-detail-method'),
  detailRole: $('#ws-detail-role'),
  detailJoined: $('#ws-detail-joined'),
  adminLink: $('#ws-admin-link'),
  logoutBtn: $('#ws-logout-btn'),
  signoutBtn: $('#ws-signout-btn')
};

function showError(message) {
  if (!els.alert) return;
  els.alert.textContent = message;
  els.alert.hidden = false;
}

function renderUser(user) {
  const name = String(user.name || '').trim() || 'Client';
  const firstName = name.split(/\s+/)[0] || 'there';
  const initial = (name[0] || 'N').toUpperCase();
  const isAdmin = user.role === 'admin';
  if (els.initial) els.initial.textContent = initial;
  if (els.userName) els.userName.textContent = name;
  if (els.userEmail) els.userEmail.textContent = user.email || '';
  if (els.welcomeName) els.welcomeName.textContent = firstName;
  if (els.detailName) els.detailName.textContent = name;
  if (els.detailEmail) els.detailEmail.textContent = user.email || '-';
  if (els.detailVerified) els.detailVerified.textContent = user.email_verified ? 'Verified' : 'Pending';
  if (els.detailMethod) els.detailMethod.textContent = user.google_linked ? 'Google' : 'Email and password';
  if (els.detailRole) els.detailRole.textContent = isAdmin ? 'Admin' : 'Client';
  if (els.detailJoined) els.detailJoined.textContent = formatDate(user.created_at);
  if (els.adminLink) els.adminLink.hidden = !isAdmin;
}

function bindLogout() {
  const run = async (button) => {
    if (button) button.disabled = true;
    await workspaceLogout();
  };
  els.logoutBtn?.addEventListener('click', () => run(els.logoutBtn));
  els.signoutBtn?.addEventListener('click', () => run(els.signoutBtn));
}

async function init() {
  loadBrand();
  bindLogout();
  try {
    const data = await api('/api/workspace/me');
    renderUser(data.user || {});
  } catch (error) {
    if (error.status === 401) {
      location.replace('/workspace/login?error=session');
      return;
    }
    showError(error.message || 'Could not load your Workspace account.');
  }
}

init();
