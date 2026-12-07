const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  remoteRole: 'message',
  getVersion: () => ipcRenderer.invoke('get-app-version'),
  getPlatform: () => ipcRenderer.invoke('get-platform'),
  remoteControl: {
    available: () => ipcRenderer.invoke('remote-control-available'),
    enable: (value) => ipcRenderer.invoke('remote-control-enable', !!value),
    disable: () => ipcRenderer.send('remote-input-disable'),
    inject: (payload) => ipcRenderer.send('remote-input-inject', payload),
    screenInfo: () => ipcRenderer.invoke('remote-control-screen-info'),
    permissions: () => ipcRenderer.invoke('remote-control-permissions'),
    openPermissions: () => ipcRenderer.invoke('remote-control-open-permissions'),
    hostActive: (value) => ipcRenderer.send('remote-control-host-active', !!value),
    clipboardState: (value) => ipcRenderer.send('remote-control-clipboard-state', !!value),
    onHostStop: (callback) => ipcRenderer.on('remote-control-host-stop', callback),
    offHostStop: (callback) => ipcRenderer.off('remote-control-host-stop', callback),
    onHostSendFile: (callback) => ipcRenderer.on('remote-control-host-send-file', callback),
    offHostSendFile: (callback) => ipcRenderer.off('remote-control-host-send-file', callback),
    onHostClipboardSet: (callback) => ipcRenderer.on('remote-control-host-clipboard-set', callback),
    offHostClipboardSet: (callback) => ipcRenderer.off('remote-control-host-clipboard-set', callback)
  },
  attachment: {
    pick: (kind) => ipcRenderer.invoke('attachment-pick', kind === 'document' ? 'document' : 'media')
  },
  pickAttachment: (kind) => ipcRenderer.invoke('attachment-pick', kind === 'document' ? 'document' : 'media'),
  remoteClipboard: {
    read: () => ipcRenderer.invoke('remote-clipboard-read'),
    writeText: (text) => ipcRenderer.invoke('remote-clipboard-write-text', text)
  },
  remoteTransfer: {
    pickFile: () => ipcRenderer.invoke('remote-transfer-pick-file'),
    beginClipboardImage: (hash) => ipcRenderer.invoke('remote-transfer-begin-clipboard-image', hash),
    readChunk: (token, offset, length) => ipcRenderer.invoke('remote-transfer-read-chunk', token, offset, length),
    close: (token) => ipcRenderer.invoke('remote-transfer-close', token),
    beginReceive: (payload) => ipcRenderer.invoke('remote-transfer-begin-receive', payload),
    writeChunk: (token, data) => ipcRenderer.invoke('remote-transfer-write-chunk', token, data),
    finishReceive: (token) => ipcRenderer.invoke('remote-transfer-finish-receive', token),
    cancelReceive: (token) => ipcRenderer.invoke('remote-transfer-cancel-receive', token),
    openFolder: () => ipcRenderer.invoke('remote-transfer-open-folder'),
    cleanup: () => ipcRenderer.invoke('remote-transfer-cleanup')
  },
  notify: (payload) => ipcRenderer.invoke('native-notify', payload || {}),
  checkNotifications: () => ipcRenderer.invoke('check-notifications'),
  setStartOnLogin: (value) => ipcRenderer.invoke('set-start-on-login', !!value),
  getStartOnLogin: () => ipcRenderer.invoke('get-start-on-login'),
  onNewMessage: (callback) => ipcRenderer.on('new-message', callback),
  offNewMessage: (callback) => ipcRenderer.off('new-message', callback),
  onCheckNotifications: (callback) => ipcRenderer.on('check-notifications', callback),
  offCheckNotifications: (callback) => ipcRenderer.off('check-notifications', callback)
});
