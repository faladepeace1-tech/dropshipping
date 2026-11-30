const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const { installTray, showNotification } = require('./electron-tray.cjs');

const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
const startHidden = process.argv.includes('--hidden');
const PRODUCTION_URL = process.env.INBOX_URL || 'https://dropshipping-qef3.onrender.com/inbox';
const DEV_URL = 'http://localhost:3000/inbox';

let mainWindow;
let currentUrl = isDev ? DEV_URL : PRODUCTION_URL;
let iconPath = '';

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
      preload: path.join(appPath, 'electron-preload.cjs')
    },
    show: false
  });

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

  mainWindow.on('closed', () => {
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
  app.on('before-quit', () => { app.isQuitting = true; });

  createWindow();

  installTray(app, {
    title: 'Nexatech Inbox',
    appUrl: () => currentUrl,
    getWindow: () => mainWindow,
    iconPath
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
