import { $, api, loadBrand, setButtonLoading } from './workspace-common.js';

const form = $('#ws-admin-login-form');
const usernameInput = $('#ws-admin-login-username');
const passwordInput = $('#ws-admin-login-password');
const submit = $('#ws-admin-login-submit');
const alertBox = $('#ws-admin-login-alert');
const successBox = $('#ws-admin-login-success');
const params = new URLSearchParams(location.search);

function showAlert(message) {
  if (!alertBox) return;
  alertBox.textContent = message;
  alertBox.hidden = !message;
}

function safeNext(value) {
  const raw = String(value || '');
  if (!raw || raw.length > 500 || !raw.startsWith('/workspace/admin') || raw.startsWith('//') || raw.includes('\\') || /[\r\n]/.test(raw)) return '/workspace/admin';
  if (raw === '/workspace/admin/login' || raw.startsWith('/workspace/admin/login?') || raw.startsWith('/workspace/admin/login/')) return '/workspace/admin';
  return raw;
}

if (params.get('signed_out') === '1' && successBox) {
  successBox.textContent = 'You have been signed out.';
  successBox.hidden = false;
}

loadBrand().catch(() => {});

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showAlert('');
  const username = String(usernameInput?.value || '').trim();
  const password = String(passwordInput?.value || '');
  if (!username || !password) {
    showAlert('Enter your admin username and password.');
    (username ? passwordInput : usernameInput)?.focus();
    return;
  }
  setButtonLoading(submit, true, 'Signing in...');
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    if (data.token) {
      try { localStorage.setItem('nexatech_admin_token', data.token); } catch {}
      document.cookie = `token=${encodeURIComponent(data.token)}; path=/; SameSite=Lax`;
    }
    location.replace(safeNext(params.get('next')));
  } catch (error) {
    showAlert(error.message || 'Could not sign in. Please try again.');
    if (passwordInput) {
      passwordInput.value = '';
      passwordInput.focus();
    }
  } finally {
    setButtonLoading(submit, false);
  }
});
