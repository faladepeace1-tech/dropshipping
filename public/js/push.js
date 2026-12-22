import { setupNativePush, clearNativePush, isNativeApp } from './native-push.js';
import { csrfToken } from './workspace-common.js';

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
}

function setBanner(ui, { show, text, action = 'Enable', disabled = false }) {
  if (!ui.banner) return;
  ui.banner.classList.toggle('dm-hidden', !show);
  if (ui.bannerText && text) ui.bannerText.textContent = text;
  if (ui.bannerBtn) {
    ui.bannerBtn.textContent = action;
    ui.bannerBtn.disabled = disabled;
  }
}

function markButton(button, enabled) {
  if (!button) return;
  button.classList.remove('dm-hidden');
  button.classList.toggle('is-on', !!enabled);
  button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  button.title = enabled ? 'Message notifications are on' : 'Enable message notifications';
}

export async function clearDmPush(role = 'user') {
  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await subscription.unsubscribe();
    }
  } catch {}
  await clearNativePush(role);
}

export async function setupDmPush({
  role = 'user',
  button,
  banner,
  bannerText,
  bannerBtn,
  toast = () => {}
} = {}) {
  const ui = { banner, bannerText, bannerBtn };
  const endpoint = role === 'owner' ? '/api/dm/owner/push/subscribe' : '/api/dm/push/subscribe';
  const native = isNativeApp();
  const electron = !native && !!window.electronAPI?.notify;
  let registration = null;
  let publicKey = '';
  let enabled = false;

  function paint() {
    markButton(button, enabled);
    if (enabled) {
      setBanner(ui, { show: false });
      return;
    }
    const permission = native ? 'default' : (('Notification' in window) ? Notification.permission : 'unsupported');
    if (permission === 'denied') {
      setBanner(ui, {
        show: true,
        text: 'Notifications are blocked. Allow them in your device or browser settings, then reload.',
        action: 'Blocked',
        disabled: true
      });
    } else {
      setBanner(ui, {
        show: true,
        text: role === 'owner'
          ? 'Enable alerts so new client messages reach you instantly.'
          : 'Turn on notifications to hear back from Nexatech instantly.',
        action: 'Enable'
      });
    }
  }

  async function subscribeWeb() {
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }
    const headers = { 'Content-Type': 'application/json' };
    const csrf = csrfToken();
    if (csrf) headers['X-Workspace-CSRF'] = csrf;
    const res = await fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ subscription: subscription.toJSON() })
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data.error || 'Could not enable notifications.');
    enabled = true;
  }

  async function turnOn() {
    if (native) {
      enabled = await setupNativePush({ role, request: true, toast });
      if (!enabled) throw new Error('Notifications were not enabled.');
      return;
    }
    if (!pushSupported()) throw new Error('Notifications are not supported in this browser.');
    if (Notification.permission === 'denied') {
      throw new Error('Notifications are blocked in your browser settings.');
    }
    if (Notification.permission !== 'granted') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notifications were not enabled.');
    }
    await subscribeWeb();
  }

  async function handleTurnOn() {
    if (button) button.disabled = true;
    if (bannerBtn) bannerBtn.disabled = true;
    try {
      await turnOn();
      paint();
      toast('Message alerts are on.');
    } catch (e) {
      paint();
      toast(e.message || 'Could not enable notifications.');
    } finally {
      if (button) button.disabled = false;
      if (bannerBtn) bannerBtn.disabled = false;
    }
  }

  if (button) button.onclick = handleTurnOn;
  if (bannerBtn) bannerBtn.onclick = handleTurnOn;

  if (native) {
    enabled = await setupNativePush({ role, request: false, toast });
    paint();
    return { enabled, native: true, web: false };
  }

  if (electron) {
    enabled = true;
    markButton(button, true);
    setBanner(ui, { show: false });
    return { enabled: true, native: false, web: false, electron: true };
  }

  if (!pushSupported()) {
    if (button) button.classList.add('dm-hidden');
    setBanner(ui, { show: false });
    return { enabled: false, native: false, web: false };
  }

  try {
    registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  } catch {
    if (button) button.classList.add('dm-hidden');
    setBanner(ui, { show: false });
    return { enabled: false, native: false, web: false };
  }

  try {
    const res = await fetch('/api/dm/push/public-key', { credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok || !data.key) throw new Error(data.error || 'Notifications are not ready.');
    publicKey = data.key;
  } catch {
    if (button) button.classList.add('dm-hidden');
    setBanner(ui, { show: false });
    return { enabled: false, native: false, web: false };
  }

  markButton(button, false);
  paint();

  if (Notification.permission === 'granted') {
    try {
      await subscribeWeb();
      paint();
    } catch {}
  }

  return { enabled, native: false, web: true };
}
