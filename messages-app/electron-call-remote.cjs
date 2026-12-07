const fs = require('fs');
const path = require('path');

const SOURCE_FILE = path.join(__dirname, 'electron-call-remote-inject.js');

function install(win) {
  if (!win || win.__nexatechCallRemoteInstalled) return;
  win.__nexatechCallRemoteInstalled = true;
  let source = '';
  try {
    source = fs.readFileSync(SOURCE_FILE, 'utf8');
  } catch (error) {
    console.error('remote access UI source missing:', error.message);
    return;
  }
  const inject = () => {
    if (win.isDestroyed()) return;
    win.webContents.executeJavaScript(source, true).catch((error) => {
      console.error('remote access UI injection failed:', error.message);
    });
  };
  win.webContents.on('dom-ready', inject);
  win.webContents.on('did-finish-load', inject);
}

module.exports = { install };
