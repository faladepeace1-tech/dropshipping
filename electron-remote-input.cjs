const { app, desktopCapturer, screen, session, shell, systemPreferences } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_EVENTS_PER_SECOND = 500;
const configuredSessions = new WeakSet();
const helperState = {
  process: null,
  ready: false,
  enabled: false,
  starting: null,
  tokens: MAX_EVENTS_PER_SECOND,
  refilledAt: Date.now()
};

function resourcesRoot() {
  return app.getAppPath();
}

function helperPath(relative) {
  return path.join(resourcesRoot(), 'remote-input', relative);
}

function consumeToken() {
  const now = Date.now();
  const elapsed = now - helperState.refilledAt;
  if (elapsed > 0) {
    helperState.tokens = Math.min(MAX_EVENTS_PER_SECOND, helperState.tokens + (elapsed / 1000) * MAX_EVENTS_PER_SECOND);
    helperState.refilledAt = now;
  }
  if (helperState.tokens < 1) return false;
  helperState.tokens -= 1;
  return true;
}

function stopHelper() {
  helperState.enabled = false;
  helperState.ready = false;
  const child = helperState.process;
  helperState.process = null;
  if (child) {
    try { child.stdin.write('quit\n'); } catch {}
    try { child.kill(); } catch {}
  }
}

function startWindowsHelper() {
  return new Promise((resolve, reject) => {
    if (helperState.process && helperState.ready) return resolve(true);
    const script = helperPath('windows-helper.ps1');
    if (!fs.existsSync(script)) return reject(new Error('Remote input helper is missing. Reinstall Nexatech.'));
    let settled = false;
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    helperState.process = child;
    helperState.ready = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('Remote input helper did not start.'));
    }, 15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('READY') && !settled) {
        settled = true;
        clearTimeout(timer);
        helperState.ready = true;
        resolve(true);
      }
    });
    child.stderr.on('data', (chunk) => {
      const text = String(chunk || '').trim();
      if (text) console.error('remote input helper:', text.slice(0, 500));
    });
    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    child.on('exit', () => {
      helperState.process = null;
      helperState.ready = false;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Remote input helper stopped.'));
      }
    });
  });
}

function startMacHelper() {
  return new Promise((resolve, reject) => {
    if (helperState.process && helperState.ready) return resolve(true);
    const binary = helperPath('macos/nexatech-remote-input');
    if (!fs.existsSync(binary)) {
      return reject(new Error('The macOS remote input helper is not bundled. Build the app on macOS first.'));
    }
    let settled = false;
    const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    helperState.process = child;
    helperState.ready = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('Remote input helper did not start.'));
    }, 15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('READY') && !settled) {
        settled = true;
        clearTimeout(timer);
        helperState.ready = true;
        resolve(true);
      }
    });
    child.stderr.on('data', (chunk) => {
      const text = String(chunk || '').trim();
      if (text) console.error('remote input helper:', text.slice(0, 500));
    });
    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    child.on('exit', () => {
      helperState.process = null;
      helperState.ready = false;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Remote input helper stopped.'));
      }
    });
  });
}

function startHelper() {
  if (helperState.starting) return helperState.starting;
  const task = (process.platform === 'win32' ? startWindowsHelper() : process.platform === 'darwin' ? startMacHelper() : Promise.reject(new Error('Remote control is only supported on Windows and macOS.')))
    .finally(() => { helperState.starting = null; });
  helperState.starting = task;
  return task;
}

function supported() {
  return process.platform === 'win32' || process.platform === 'darwin';
}

function permissions() {
  if (process.platform === 'darwin') {
    let accessibility = false;
    let screenCapture = 'unknown';
    try { accessibility = systemPreferences.isTrustedAccessibilityClient(false); } catch {}
    try { screenCapture = systemPreferences.getMediaAccessStatus('screen'); } catch {}
    return { platform: 'darwin', accessibility, screenCapture, supported: true };
  }
  return { platform: process.platform, accessibility: true, screenCapture: 'granted', supported: supported() };
}

function openPermissions() {
  if (process.platform === 'darwin') {
    try { shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'); } catch {}
  }
  return true;
}

function normalizeEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '');
  if (type === 'move') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { type, x, y };
  }
  if (type === 'down' || type === 'up') {
    const button = Number(raw.button);
    if (![0, 1, 2].includes(button)) return null;
    return { type, button };
  }
  if (type === 'wheel') {
    const delta = Number(raw.delta);
    if (!Number.isFinite(delta)) return null;
    return { type, delta: Math.max(-1200, Math.min(1200, Math.round(delta))) };
  }
  if (type === 'key') {
    const action = raw.action === 'up' ? 'up' : 'down';
    const vk = Number(raw.vk);
    if (!Number.isInteger(vk) || vk < 1 || vk > 255) return null;
    return { type, action, vk };
  }
  if (type === 'char') {
    const text = String(raw.text || '');
    const codePoint = text.codePointAt(0);
    if (!Number.isInteger(codePoint) || codePoint < 1 || codePoint > 0x10FFFF) return null;
    return { type, codePoint };
  }
  return null;
}

function toLine(event) {
  if (event.type === 'move') return `m ${event.x.toFixed(5)} ${event.y.toFixed(5)}`;
  if (event.type === 'down') return `d ${event.button}`;
  if (event.type === 'up') return `u ${event.button}`;
  if (event.type === 'wheel') return `w ${event.delta}`;
  if (event.type === 'key') return `k ${event.action === 'up' ? 'u' : 'd'} ${event.vk}`;
  if (event.type === 'char') return `c ${event.codePoint}`;
  return '';
}

function inject(raw) {
  if (!helperState.enabled || !helperState.ready || !helperState.process) return false;
  const event = normalizeEvent(raw);
  if (!event || !consumeToken()) return false;
  const line = toLine(event);
  if (!line) return false;
  try {
    helperState.process.stdin.write(line + '\n');
    return true;
  } catch {
    return false;
  }
}

async function setEnabled(value) {
  const enabled = !!value;
  if (!enabled) {
    helperState.enabled = false;
    return { ok: true, enabled: false, supported: supported() };
  }
  if (!supported()) return { ok: false, enabled: false, supported: false, error: 'Remote control is only supported on Windows and macOS.' };
  if (process.platform === 'darwin') {
    const status = permissions();
    if (!status.accessibility) {
      try { systemPreferences.isTrustedAccessibilityClient(true); } catch {}
      return { ok: false, enabled: false, supported: true, error: 'Allow Accessibility access for Nexatech, then try again.', permissions: status };
    }
  }
  try {
    await startHelper();
    helperState.enabled = true;
    return { ok: true, enabled: true, supported: true, permissions: permissions() };
  } catch (error) {
    return { ok: false, enabled: false, supported: true, error: error.message || 'Could not start remote input.' };
  }
}

function warmup() {
  if (!supported()) return;
  startHelper().catch((error) => console.error('remote input warmup:', error.message));
}

function screenInfo() {
  const display = screen.getPrimaryDisplay();
  return {
    id: display.id,
    width: display.size.width,
    height: display.size.height,
    scaleFactor: display.scaleFactor,
    rotation: display.rotation
  };
}

function installDisplayCapture(targetSession) {
  const mediaSession = targetSession || session.defaultSession;
  if (!mediaSession || configuredSessions.has(mediaSession)) return;
  configuredSessions.add(mediaSession);
  mediaSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const primary = screen.getPrimaryDisplay();
      const source = sources.find((item) => String(item.display_id) === String(primary.id)) || sources[0];
      if (!source) return callback({});
      callback({ video: source });
    } catch {
      callback({});
    }
  }, { useSystemPicker: false });

  const allowedOrigins = new Set();
  try { allowedOrigins.add(new URL(process.env.INBOX_URL || process.env.MESSAGES_URL || '').origin); } catch {}
  try { allowedOrigins.add(new URL('https://dropshipping-qef3.onrender.com').origin); } catch {}
  if (process.env.NODE_ENV === 'development') {
    try { allowedOrigins.add(new URL('http://localhost:3000').origin); } catch {}
  }
  const allow = (wc, permission) => {
    try {
      const url = new URL(wc.getURL());
      if (!allowedOrigins.has(url.origin) && url.protocol !== 'file:') return false;
    } catch { return false; }
    return [
      'media', 'audioCapture', 'videoCapture', 'display-capture', 'notifications',
      'clipboard-read', 'clipboard-sanitized-write', 'pointerLock'
    ].includes(permission);
  };
  mediaSession.setPermissionRequestHandler((wc, permission, callback) => callback(allow(wc, permission)));
  mediaSession.setPermissionCheckHandler((wc, permission) => allow(wc, permission));
}

function registerIpc(ipcMain, getWindow) {
  ipcMain.handle('remote-control-available', () => ({ supported: supported(), platform: process.platform, permissions: permissions() }));
  ipcMain.handle('remote-control-enable', async (event, value) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents) return { ok: false, enabled: false, error: 'Remote control is unavailable.' };
    return setEnabled(value);
  });
  ipcMain.on('remote-input-inject', (event, payload) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents) return;
    inject(payload);
  });
  ipcMain.on('remote-input-disable', (event) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents) return;
    setEnabled(false);
  });
  ipcMain.handle('remote-control-screen-info', () => screenInfo());
  ipcMain.handle('remote-control-permissions', () => permissions());
  ipcMain.handle('remote-control-open-permissions', () => openPermissions());
}

app.on('before-quit', stopHelper);

module.exports = {
  installDisplayCapture,
  registerIpc,
  stopHelper,
  warmup,
  supported,
  permissions
};
