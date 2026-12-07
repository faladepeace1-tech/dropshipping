const TOKEN_PREFIX = 'dm_fcm_token_';
let listenersBound = false;

export function isNativeApp() {
  const cap = window.Capacitor;
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === 'function') return !!cap.isNativePlatform();
    if (typeof cap.getPlatform === 'function') return cap.getPlatform() === 'android' || cap.getPlatform() === 'ios';
  } catch {}
  return false;
}

function pushPlugin() {
  try {
    return window.Capacitor?.Plugins?.PushNotifications || null;
  } catch {
    return null;
  }
}

function authToken(role) {
  try {
    return localStorage.getItem(role === 'owner' ? 'dm_owner_session_token' : 'dm_session_token') || '';
  } catch {
    return '';
  }
}

function deviceEndpoint(role) {
  return role === 'owner' ? '/api/dm/owner/push/device' : '/api/dm/push/device';
}

function currentPlatform() {
  try {
    const platform = window.Capacitor?.getPlatform?.();
    return platform === 'ios' ? 'ios' : 'android';
  } catch {
    return 'android';
  }
}

async function saveDeviceToken(role, token) {
  if (!token) return false;
  try { localStorage.setItem(TOKEN_PREFIX + role, token); } catch {}
  const auth = authToken(role);
  try {
    const res = await fetch(deviceEndpoint(role), {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: 'Bearer ' + auth } : {})
      },
      body: JSON.stringify({ token, platform: currentPlatform(), user_agent: navigator.userAgent })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function setupNativePush({ role = 'user', request = false, toast = () => {} } = {}) {
  const plugin = pushPlugin();
  if (!plugin) return false;

  if (!listenersBound) {
    listenersBound = true;
    try {
      await plugin.addListener('registration', async (token) => {
        if (!token || !token.value) return;
        const boundRole = localStorage.getItem('dm_fcm_role') || 'user';
        const saved = await saveDeviceToken(boundRole, String(token.value));
        window.dispatchEvent(new CustomEvent('dm:native-token', {
          detail: { role: boundRole, saved, token: String(token.value) }
        }));
      });
      await plugin.addListener('registrationError', (err) => {
        window.dispatchEvent(new CustomEvent('dm:native-push-error', { detail: err }));
      });
      await plugin.addListener('pushNotificationReceived', (notification) => {
        const title = String(notification?.title || 'Nexatech');
        const body = String(notification?.body || '');
        toast(body ? title + ': ' + body : title);
        window.dispatchEvent(new CustomEvent('dm:native-push', { detail: notification || {} }));
      });
      await plugin.addListener('pushNotificationActionPerformed', (action) => {
        const data = action?.notification?.data || {};
        window.dispatchEvent(new CustomEvent('dm:native-push-open', { detail: data }));
        const target = String(data.url || '');
        if (!target) return;
        try {
          const next = new URL(target, location.origin);
          if (next.origin !== location.origin) return;
          if (next.pathname + next.search === location.pathname + location.search) return;
          location.assign(next.pathname + next.search + next.hash);
        } catch {}
      });
    } catch {}
  }

  try { localStorage.setItem('dm_fcm_role', role); } catch {}

  try {
    const current = await plugin.checkPermissions();
    if (current.receive !== 'granted') {
      if (!request) return false;
      const asked = await plugin.requestPermissions();
      if (asked.receive !== 'granted') return false;
    }
    if (typeof plugin.createChannel === 'function') {
      try {
        await plugin.createChannel({
          id: 'dm_messages',
          name: 'Messages',
          description: 'New client messages, offers and order updates',
          importance: 5,
          visibility: 1,
          sound: 'default',
          vibration: true
        });
      } catch {}
    }
    await plugin.register();
    return true;
  } catch {
    return false;
  }
}

export async function clearNativePush(role = 'user') {
  const plugin = pushPlugin();
  if (!plugin) return;

  let token = '';
  try {
    token = localStorage.getItem(TOKEN_PREFIX + role) || '';
    localStorage.removeItem(TOKEN_PREFIX + role);
  } catch {}

  const auth = authToken(role);
  try {
    await fetch(deviceEndpoint(role), {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: 'Bearer ' + auth } : {})
      },
      body: JSON.stringify(token ? { token } : {})
    });
  } catch {}

  try {
    await plugin.removeAllListeners();
    listenersBound = false;
  } catch {}
}

export async function nativePushStatus(role = 'user') {
  const plugin = pushPlugin();
  if (!plugin) return { native: false, permission: 'unsupported', token: '' };
  let permission = 'default';
  try {
    const current = await plugin.checkPermissions();
    permission = current.receive || 'default';
  } catch {}
  let token = '';
  try { token = localStorage.getItem(TOKEN_PREFIX + role) || ''; } catch {}
  return { native: true, permission, token };
}
