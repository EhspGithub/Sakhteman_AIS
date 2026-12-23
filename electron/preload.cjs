const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hesabDesktop', {
  loadDatabase: () => ipcRenderer.invoke('hesab:load-db'),
  saveDatabase: (data) => ipcRenderer.invoke('hesab:save-db', data),
  saveEmergencySnapshot: (data) => ipcRenderer.invoke('hesab:save-emergency', data),
  getAppInfo: () => ipcRenderer.invoke('hesab:get-app-info'),
  checkForUpdates: () => ipcRenderer.invoke('hesab:check-updates'),
  downloadAndInstallUpdate: (payload) =>
    ipcRenderer.invoke('hesab:download-and-install-update', payload),
  openExternalUrl: (url) => ipcRenderer.invoke('hesab:open-external', url),
  onUpdateProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('hesab:update-progress', listener);
    return () => ipcRenderer.removeListener('hesab:update-progress', listener);
  },
});
