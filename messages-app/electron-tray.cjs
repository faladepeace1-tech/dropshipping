const { Notification, Tray, Menu, nativeImage } = require('electron');

let tray = null;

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

function installTray(app, { title, appUrl, getWindow, iconPath, reload }) {
  if (tray) return tray;
  const appName = title || app.getName();
  const trayIcon = createIcon(app, iconPath);
  tray = new Tray(trayIcon);
  tray.setToolTip(appName);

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

  const buildMenu = () => Menu.buildFromTemplate([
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
  ]);

  tray.setContextMenu(buildMenu());
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  app.on('before-quit', () => { app.isQuitting = true; });
  return tray;
}

module.exports = { installTray, showNotification, safeTarget };
