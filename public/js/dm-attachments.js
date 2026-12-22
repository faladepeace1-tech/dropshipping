import { csrfToken } from './workspace-common.js';

export const DM_ATTACHMENT_MAX_BYTES = 30 * 1024 * 1024;
export const DM_MESSAGES_PUBLIC_URL = 'https://nexatechds.com/';

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function absoluteUrl(url) {
  try { return new URL(url, window.location.origin).href; } catch { return url || ''; }
}

export function openExternalUrl(url, toast) {
  const target = absoluteUrl(url);
  if (!target) return;
  if (window.NexatechHost?.openExternal) {
    try { window.NexatechHost.openExternal(target); } catch {}
    return;
  }
  const opened = window.open(target, '_blank', 'noopener');
  if (!opened) {
    toast?.('No browser could be opened. Please install a browser and try again.');
  }
}

export function openMessagesInBrowser(toast) {
  openExternalUrl(DM_MESSAGES_PUBLIC_URL, toast);
}

export function attachmentFromMessage(msg) {
  const att = msg?.meta?.attachment;
  if (!att || !att.url) return null;
  return att;
}

function attachmentLabel(kind) {
  if (kind === 'image') return 'Photo';
  if (kind === 'video') return 'Video';
  return 'Document';
}

function closeViewer() {
  document.querySelector('.dm-attachment-viewer')?.remove();
  document.body.classList.remove('dm-viewer-open');
}

function openImageViewer(att, toast) {
  closeViewer();
  const overlay = document.createElement('div');
  overlay.className = 'dm-attachment-viewer';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', att.name || 'Attachment');
  const panel = document.createElement('div');
  panel.className = 'dm-attachment-viewer-panel';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'dm-attachment-viewer-close';
  close.setAttribute('aria-label', 'Close attachment');
  close.textContent = 'Close';
  const image = document.createElement('img');
  image.className = 'dm-attachment-viewer-image';
  image.alt = att.name || 'Attachment';
  image.src = absoluteUrl(att.url);
  const foot = document.createElement('div');
  foot.className = 'dm-attachment-viewer-foot';
  const name = document.createElement('span');
  name.textContent = att.name || 'Attachment';
  const download = document.createElement('button');
  download.type = 'button';
  download.className = 'dm-attachment-viewer-download';
  download.textContent = 'Download';
  download.addEventListener('click', () => downloadAttachment(att, toast));
  foot.append(name, download);
  panel.append(close, image, foot);
  overlay.appendChild(panel);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeViewer();
  });
  close.addEventListener('click', closeViewer);
  document.body.appendChild(overlay);
  document.body.classList.add('dm-viewer-open');
  const onKey = (event) => {
    if (event.key === 'Escape') {
      closeViewer();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
}

export async function downloadAttachment(att, toast) {
  if (!att?.url) return;
  if (window.NexatechHost?.openExternal && att.kind === 'document') {
    openExternalUrl(att.url, toast);
    return;
  }
  try {
    const res = await fetch(absoluteUrl(att.url), { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Could not download this file.');
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = att.name || 'attachment';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
  } catch (e) {
    if (window.NexatechHost?.openExternal) {
      openExternalUrl(att.url, toast);
      return;
    }
    toast?.(e.message || 'Could not download this file.');
  }
}

export function attachmentNode(msg, toast) {
  const att = attachmentFromMessage(msg);
  if (!att) return null;
  if (att.kind === 'image') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dm-attachment dm-attachment-image';
    button.setAttribute('aria-label', 'Open photo ' + (att.name || ''));
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.decoding = 'async';
    image.alt = att.name || 'Photo';
    image.src = absoluteUrl(att.url);
    image.addEventListener('error', () => {
      button.classList.add('dm-attachment-broken');
      image.remove();
      const fallback = document.createElement('span');
      fallback.className = 'dm-attachment-fallback';
      fallback.textContent = 'Photo could not be loaded. Tap to open.';
      button.appendChild(fallback);
    });
    const badge = document.createElement('span');
    badge.className = 'dm-attachment-badge';
    badge.textContent = 'Photo';
    button.append(image, badge);
    button.addEventListener('click', () => {
      if (button.classList.contains('dm-attachment-broken')) openExternalUrl(att.url, toast);
      else openImageViewer(att, toast);
    });
    return button;
  }
  if (att.kind === 'video') {
    const wrap = document.createElement('div');
    wrap.className = 'dm-attachment dm-attachment-video';
    const video = document.createElement('video');
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.src = absoluteUrl(att.url);
    const badge = document.createElement('span');
    badge.className = 'dm-attachment-badge';
    badge.textContent = 'Video';
    wrap.append(video, badge);
    return wrap;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dm-attachment dm-attachment-doc';
  const icon = document.createElement('span');
  icon.className = 'dm-attachment-icon';
  icon.textContent = 'FILE';
  const info = document.createElement('span');
  info.className = 'dm-attachment-info';
  const name = document.createElement('strong');
  name.textContent = att.name || 'Attachment';
  const detail = document.createElement('small');
  detail.textContent = attachmentLabel(att.kind) + ' - ' + formatBytes(att.size);
  info.append(name, detail);
  const action = document.createElement('span');
  action.className = 'dm-attachment-action';
  action.textContent = 'Open';
  button.append(icon, info, action);
  button.addEventListener('click', () => downloadAttachment(att, toast));
  return button;
}

export function locationNode(msg, toast) {
  const loc = msg?.meta?.location;
  if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) return null;
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  const wrap = document.createElement('div');
  wrap.className = 'dm-location';
  const pin = document.createElement('span');
  pin.className = 'dm-location-pin';
  pin.textContent = 'PIN';
  const info = document.createElement('span');
  info.className = 'dm-location-info';
  const title = document.createElement('strong');
  title.textContent = loc.label || 'Shared location';
  const coords = document.createElement('small');
  coords.textContent = lat.toFixed(5) + ', ' + lng.toFixed(5);
  info.append(title, coords);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'dm-location-open';
  open.textContent = 'Open in Maps';
  open.addEventListener('click', () => {
    openExternalUrl('https://www.google.com/maps?q=' + encodeURIComponent(lat + ',' + lng), toast);
  });
  wrap.append(pin, info, open);
  return wrap;
}

export async function uploadDmAttachment({ url, file, caption = '', clientId = '' }) {
  if (!file) throw new Error('Choose a file first.');
  if (file.size > DM_ATTACHMENT_MAX_BYTES) throw new Error('That file is too large. The maximum is 30MB.');
  const form = new FormData();
  form.append('file', file, file.name || 'attachment');
  if (caption) form.append('body', caption);
  if (clientId) form.append('client_id', clientId);
  const headers = {};
  const csrf = csrfToken();
  if (csrf) headers['X-Workspace-CSRF'] = csrf;
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'Could not upload that file.');
    error.status = res.status;
    throw error;
  }
  return data;
}

function locationError(error) {
  if (!error) return 'Could not read your location.';
  if (error.code === 1) return 'Location permission was blocked. Allow location access and try again.';
  if (error.code === 2) return 'Your location is unavailable right now. Move somewhere with a better signal and try again.';
  if (error.code === 3) return 'Getting your location took too long. Please try again.';
  return 'Could not read your location.';
}

export async function shareDmLocation({ url, label = '', clientId = '' }) {
  if (!navigator.geolocation) throw new Error('This device does not support location sharing.');
  const position = await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, (error) => reject(new Error(locationError(error))), {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 60000
    });
  });
  const headers = { 'Content-Type': 'application/json' };
  const csrf = csrfToken();
  if (csrf) headers['X-Workspace-CSRF'] = csrf;
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy,
      label,
      client_id: clientId
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'Could not share your location.');
    error.status = res.status;
    throw error;
  }
  return data;
}
