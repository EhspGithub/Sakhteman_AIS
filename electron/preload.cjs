const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hesabDesktop', {
  loadDatabase: () => ipcRenderer.invoke('hesab:load-db'),
  saveDatabase: (data) => ipcRenderer.invoke('hesab:save-db', data),
  saveEmergencySnapshot: (data) => ipcRenderer.invoke('hesab:save-emergency', data),
});
