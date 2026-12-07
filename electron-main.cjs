const { app, BrowserWindow, ipcMain, Menu, Notification, powerSaveBlocker, shell } = require('electron');
const path = require('path');
const { installTray, refreshTray, showNotification } = require('./electron-tray.cjs');
const remoteInput = require('./electron-remote-input.cjs');
const callRemote = require('./electron-call-remote.cjs');
const attachment = require('./electron-attachment.cjs');
const transfer = require('./electron-remote-transfer.cjs');

const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
const startHidden = process.argv.includes('--hidden');
const PRODUCTION_URL = process.env.INBOX_URL || 'https://dropshipping-qef3.onrender.com/inbox';
const DEV_URL = 'http://localhost:3000/inbox';

let mainWindow;
let currentUrl = isDev ? DEV_URL : PRODUCTION_URL;
let iconPath = '';
let remoteHostActive = false;
let remoteClipboardEnabled = true;
let remotePowerBlocker = null;

function isMainSender(event) {
  return !!(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function notifyRemote(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body, icon: iconPath || undefined }).show();
    }
  } catch {}
}

function setRemoteHostActive(value) {
  const active = !!value;
  if (remoteHostActive === active) {
    refreshTray();
    return;
  }
  remoteHostActive = active;
  const win = mainWindow;
  if (active) {
    remoteClipboardEnabled = true;
    if (win && !win.isDestroyed()) {
      try { win.setSkipTaskbar(true); } catch {}
      if (!win.isMinimized()) {
        try { win.minimize(); } catch {}
      }
    }
    if (remotePowerBlocker === null) {
      try { remotePowerBlocker = powerSaveBlocker.start('prevent-display-sleep'); } catch {}
    }
    notifyRemote('Remote access active', 'Someone is controlling this device. Stop it from the Nexatech tray menu.');
  } else {
    if (remotePowerBlocker !== null) {
      try { powerSaveBlocker.stop(remotePowerBlocker); } catch {}
      remotePowerBlocker = null;
    }
    if (win && !win.isDestroyed()) {
      try { win.setSkipTaskbar(false); } catch {}
      if (win.isMinimized()) {
        try { win.restore(); } catch {}
      }
      try { win.show(); win.focus(); } catch {}
    }
  }
  refreshTray();
}

function showWindow() {
  if (!mainWindow) return createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  const appPath = app.getAppPath();
  iconPath = path.join(appPath, 'public', 'icons', 'icon-512.png');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Nexatech Inbox',
    icon: iconPath,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: !isDev,
      partition: 'persist:nexatech-inbox',
      backgroundThrottling: false,
      preload: path.join(appPath, 'electron-preload.cjs')
    },
    show: false
  });
  callRemote.install(mainWindow);
  attachment.install(mainWindow);
  remoteInput.installDisplayCapture(mainWindow.webContents.session);

  const reveal = () => {
    if (startHidden || !mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) mainWindow.show();
  };

  currentUrl = isDev ? DEV_URL : PRODUCTION_URL;
  mainWindow.loadURL(currentUrl).catch((error) => {
    console.error('Failed to load', currentUrl, error);
    reveal();
  });

  mainWindow.once('ready-to-show', () => {
    reveal();
    if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame) return;
    console.error('Page failed to load', code, description, url);
    reveal();
  });
  setTimeout(reveal, 6000);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (app.isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
  });

  mainWindow.webContents.on('render-process-gone', () => {
    remoteInput.stopHelper();
    setRemoteHostActive(false);
  });

  mainWindow.on('closed', () => {
    setRemoteHostActive(false);
    mainWindow = null;
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] }
  ]));
}

app.whenReady().then(() => {
  const hasLock = app.requestSingleInstanceLock();
  if (!hasLock) {
    app.quit();
    return;
  }

  app.on('second-instance', showWindow);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
  app.on('before-quit', () => {
    app.isQuitting = true;
    remoteInput.stopHelper();
    if (remotePowerBlocker !== null) {
      try { powerSaveBlocker.stop(remotePowerBlocker); } catch {}
      remotePowerBlocker = null;
    }
  });

  remoteInput.registerIpc(ipcMain, () => mainWindow);
  remoteInput.warmup();
  transfer.registerIpc(ipcMain, { getWindow: () => mainWindow });

  ipcMain.on('remote-control-host-active', (event, value) => {
    if (!isMainSender(event)) return;
    setRemoteHostActive(value);
  });
  ipcMain.on('remote-control-clipboard-state', (event, value) => {
    if (!isMainSender(event)) return;
    remoteClipboardEnabled = !!value;
    refreshTray();
  });

  createWindow();

  installTray(app, {
    title: 'Nexatech Inbox',
    appUrl: () => currentUrl,
    getWindow: () => mainWindow,
    iconPath,
    getRemoteState: () => ({ active: remoteHostActive, clipboardEnabled: remoteClipboardEnabled }),
    onStopRemote: () => mainWindow?.webContents.send('remote-control-host-stop'),
    onSendFile: () => mainWindow?.webContents.send('remote-control-host-send-file'),
    onToggleClipboard: () => {
      remoteClipboardEnabled = !remoteClipboardEnabled;
      refreshTray();
      mainWindow?.webContents.send('remote-control-host-clipboard-set', remoteClipboardEnabled);
    },
    onOpenReceived: () => shell.openPath(transfer.receiveDirectory())
  });
});

app.on('window-all-closed', () => {});

ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.handle('get-platform', () => process.platform);
ipcMain.handle('native-notify', (_event, payload = {}) => {
  showNotification(app, currentUrl, () => mainWindow, iconPath, payload);
  mainWindow?.webContents.send('new-message', payload);
  return true;
});
ipcMain.handle('set-start-on-login', (_event, value) => {
  app.setLoginItemSettings({ openAtLogin: !!value, args: value ? ['--hidden'] : [] });
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle('get-start-on-login', () => app.getLoginItemSettings().openAtLogin);
ipcMain.handle('check-notifications', () => {
  mainWindow?.webContents.reload();
  mainWindow?.webContents.send('check-notifications', {});
  return true;
});
