const { Notification, Tray, Menu, nativeImage } = require('electron');

let tray = null;
let trayContext = null;

function createIcon(app, iconPath, size = 16) {
  const image = nativeImage.createFromPath(iconPath || '');
  if (image.isEmpty()) return nativeImage.createEmpty();
  return image.resize({ width: size, height: size });
}

function safeTarget(appUrl, target) {
  try {
    const base = new URL(appUrl);
    const next = new URL(target || appUrl, base);
    if (next.origin !== base.origin) return base.href;
    return next.href;
  } catch {
    return appUrl;
  }
}

function showNotification(app, appUrl, getWindow, iconPath, options = {}) {
  if (!Notification.isSupported()) return null;
  const title = String(options.title || 'Nexatech').slice(0, 120);
  const body = String(options.body || '').slice(0, 500);
  const target = safeTarget(appUrl, options.url || appUrl);
  const notification = new Notification({
    title,
    body,
    icon: iconPath || undefined,
    silent: !!options.silent,
    urgency: options.urgency || 'normal'
  });
  notification.on('click', () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (target && target !== appUrl) win.loadURL(target).catch(() => {});
  });
  notification.show();
  return notification;
}

function installTray(app, options) {
  if (tray) return tray;
  const { title, appUrl, getWindow, iconPath, reload } = options;
  const appName = title || app.getName();
  const trayIcon = createIcon(app, iconPath);
  tray = new Tray(trayIcon);
  tray.setToolTip(appName);
  trayContext = { ...options, appName, trayIcon };

  const showWindow = () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  const reloadWindow = () => {
    const win = getWindow();
    if (!win) return;
    if (reload) reload();
    else win.webContents.reload();
    showWindow();
  };

  const buildMenu = () => {
    const ctx = trayContext || options;
    const remote = typeof ctx.getRemoteState === 'function' ? ctx.getRemoteState() : null;
    const template = [];
    if (remote && remote.active) {
      template.push(
        { label: 'Remote access active', enabled: false },
        { label: 'Stop remote access', click: () => { if (ctx.onStopRemote) ctx.onStopRemote(); } }
      );
      if (typeof ctx.onSendFile === 'function') {
        template.push({ label: 'Send file to controller…', click: () => ctx.onSendFile() });
      }
      if (typeof ctx.onToggleClipboard === 'function') {
        template.push({
          label: 'Share clipboard',
          type: 'checkbox',
          checked: remote.clipboardEnabled !== false,
          click: () => ctx.onToggleClipboard()
        });
      }
      if (typeof ctx.onOpenReceived === 'function') {
        template.push({ label: 'Open received files', click: () => ctx.onOpenReceived() });
      }
      template.push({ type: 'separator' });
    }
    template.push(
      { label: 'Open ' + appName, click: showWindow },
      { label: 'Reload', click: reloadWindow },
      { label: 'Check for notifications', click: () => { reloadWindow(); showNotification(app, appUrl(), getWindow, iconPath, { title: appName, body: 'Checking for new messages…', silent: true }); } },
      { type: 'separator' },
      {
        label: 'Start on login',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (menuItem) => {
          app.setLoginItemSettings({ openAtLogin: menuItem.checked, args: menuItem.checked ? ['--hidden'] : [] });
        }
      },
      { type: 'separator' },
      { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
    );
    return Menu.buildFromTemplate(template);
  };

  tray.setContextMenu(buildMenu());
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  app.on('before-quit', () => { app.isQuitting = true; });
  tray.__nexatechBuildMenu = buildMenu;
  return tray;
}

function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  if (typeof tray.__nexatechBuildMenu !== 'function') return;
  try {
    tray.setContextMenu(tray.__nexatechBuildMenu());
  } catch {}
}

function setTrayTooltip(text) {
  if (!tray || tray.isDestroyed()) return;
  try { tray.setToolTip(String(text || '')); } catch {}
}

function showTrayBalloon(title, content) {
  if (!tray || tray.isDestroyed()) return false;
  try {
    if (typeof tray.displayBalloon !== 'function') return false;
    tray.displayBalloon({
      title: String(title || 'Nexatech').slice(0, 64),
      content: String(content || '').slice(0, 256),
      iconType: 'info'
    });
    return true;
  } catch {
    return false;
  }
}

module.exports = { installTray, showNotification, safeTarget, refreshTray, setTrayTooltip, showTrayBalloon };
