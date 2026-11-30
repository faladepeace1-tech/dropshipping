const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  notify: (payload) => ipcRenderer.invoke('native-notify', payload || {}),
  checkNotifications: () => ipcRenderer.invoke('check-notifications'),
  setStartOnLogin: (value) => ipcRenderer.invoke('set-start-on-login', !!value),
  getStartOnLogin: () => ipcRenderer.invoke('get-start-on-login'),
  onNewMessage: (callback) => ipcRenderer.on('new-message', callback),
  offNewMessage: (callback) => ipcRenderer.off('new-message', callback),
  onCheckNotifications: (callback) => ipcRenderer.on('check-notifications', callback),
  offCheckNotifications: (callback) => ipcRenderer.off('check-notifications', callback)
});
