import { esc } from './workspace-view-shared.js';

export { esc, money, dateTime, badge, fileToBase64, imageUrl } from './workspace-view-shared.js';

export function formToObject(form) {
  const out = {};
  for (const [key, value] of new FormData(form).entries()) out[key] = typeof value === 'string' ? value : value;
  return out;
}

export function checked(form, name) {
  return !!form.querySelector(`[name="${name}"]`)?.checked;
}

export function confirmAction(message) {
  return window.confirm(message);
}

export function options(values, selected) {
  return values.map((item) => {
    const value = Array.isArray(item) ? item[0] : item;
    const label = Array.isArray(item) ? item[1] : String(item).replace(/_/g, ' ');
    return `<option value="${String(value)}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${label}</option>`;
  }).join('');
}

export function safeMeta(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const rows = Object.entries(meta).filter(([, v]) => v != null && v !== '' && typeof v !== 'object');
  if (!rows.length) return '';
  return `<dl class="ws-details">${rows.map(([k, v]) => `<div><dt>${esc(String(k).replace(/_/g, ' '))}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl>`;
}
