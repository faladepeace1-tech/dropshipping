import { formatDate, escapeHtml } from './workspace-common.js';

export const esc = escapeHtml;

export function money(cents, currency = 'USD') {
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD' }).format(value);
  } catch { return '$' + value.toFixed(2); }
}

export function dateTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function badge(status, label) {
  const map = {
    completed: 'ok', paid: 'ok', approved: 'ok', verified: 'ok', signed: 'ok', resolved: 'ok', closed: 'ok',
    pending: 'warn', in_progress: 'info', sent: 'info', submitted: 'info', open: 'info', changes_requested: 'warn',
    action_required: 'warn', waiting_client: 'warn', blocked: 'danger', rejected: 'danger', draft: 'muted', void: 'muted',
    requested: 'muted', due: 'warn', upcoming: 'muted', not_created: 'muted', active: 'info', paused: 'muted', launched: 'ok',
    high: 'danger', urgent: 'danger', normal: 'info', low: 'muted'
  };
  const tone = map[String(status || '').toLowerCase()] || 'muted';
  const text = label || String(status || '').replace(/_/g, ' ');
  return `<span class="ws-badge ws-badge-${tone}">${esc(text)}</span>`;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, size: file.size, data_base64: String(reader.result || '').split(',').pop() });
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

export async function copyText(value) {
  const text = String(value || '');
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.appendChild(area); area.select(); const ok = document.execCommand('copy'); area.remove(); return ok;
    } catch { return false; }
  }
}

export function emptyCard(iconSvg, icon, title, text, action = '') {
  return `<div class="ws-empty-card"><span class="ws-empty-icon" aria-hidden="true">${iconSvg(icon, 26)}</span>
    <div class="ws-empty-copy"><b>${esc(title)}</b><p>${esc(text)}</p>${action}</div></div>`;
}

export function noticeHtml(text, tone = 'info') {
  return `<div class="ws-inline-note ws-inline-note-${tone}" role="status">${esc(text)}</div>`;
}

export function fullDate(value) {
  return value ? dateTime(value) : formatDate(value);
}

export function imageUrl(value) {
  const raw = String(value || '').trim();
  try {
    const url = new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
