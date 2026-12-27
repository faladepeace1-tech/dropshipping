export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function api(path, opts = {}) {
  const { headers: extraHeaders, ...rest } = opts;
  const headers = { Accept: 'application/json', ...(extraHeaders || {}) };
  if (rest.body !== undefined && !(rest.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...rest, headers });
  } catch {
    const error = new Error('Network error - check your connection and try again.');
    error.status = 0;
    throw error;
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const error = new Error(data.error || 'Something went wrong. Please try again.');
    error.status = res.status;
    error.code = data.code || '';
    error.data = data;
    throw error;
  }
  return data;
}

export function getCookie(name) {
  const target = encodeURIComponent(name) + '=';
  for (const part of String(document.cookie || '').split(';')) {
    const item = part.trim();
    if (item.startsWith(target)) {
      try { return decodeURIComponent(item.slice(target.length)); } catch { return ''; }
    }
  }
  return '';
}

export function csrfToken() {
  return getCookie('nx_ws_csrf');
}

export async function loadBrand() {
  try {
    const brand = await api('/api/brand');
    const name = String(brand.logo_text || brand.site_name || 'Nexatech').trim();
    $$('[data-ws-brand-name]').forEach((el) => { el.textContent = name; });
    const src = brand.logo_url || '/icons/icon-512.png';
    $$('[data-ws-logo]').forEach((img) => {
      const fallback = img.nextElementSibling;
      const hasFallback = fallback && fallback.matches('[data-ws-logo-fallback]');
      img.onload = () => { img.hidden = false; if (hasFallback) fallback.hidden = true; };
      img.onerror = () => { img.hidden = true; if (hasFallback) fallback.hidden = false; };
      img.src = src;
    });
    const icon = brand.favicon_url || brand.logo_url || '/icons/icon-512.png';
    const favicon = document.getElementById('ws-favicon');
    if (favicon) favicon.href = icon;
    return brand;
  } catch {
    return null;
  }
}

export function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function setButtonLoading(button, loading, loadingText = 'Working...') {
  if (!button) return;
  if (loading) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = true;
    button.textContent = loadingText;
  } else {
    button.disabled = false;
    if (button.dataset.label) button.textContent = button.dataset.label;
  }
}

export async function workspaceLogout() {
  try {
    await api('/api/workspace/logout', {
      method: 'POST',
      headers: { 'X-Workspace-CSRF': csrfToken() },
      body: '{}'
    });
  } catch {}
  location.replace('/workspace/login?signed_out=1');
}

export async function workspaceAdminLogout() {
  try {
    await api('/api/workspace/logout', {
      method: 'POST',
      headers: { 'X-Workspace-CSRF': csrfToken() },
      body: JSON.stringify({ scope: 'admin' })
    });
  } catch {}
  try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } catch {}
  try { localStorage.removeItem('nexatech_admin_token'); } catch {}
  location.replace('/workspace/admin/login?signed_out=1');
}
