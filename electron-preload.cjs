const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getVersion: () => ipcRenderer.invoke('get-app-version'),
  getPlatform: () => ipcRenderer.invoke('get-platform'),
  onNewMessage: (callback) => ipcRenderer.on('new-message', callback),
  offNewMessage: (callback) => ipcRenderer.off('new-message', callback)
});