const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('backsynckDesktop', {
  isElectron: true,
  platform: process.platform,
  notify: (title, body) => ipcRenderer.invoke('backsynck:notify', { title, body }),
  syncPreferences: (prefs) => ipcRenderer.invoke('backsynck:sync-desktop-prefs', prefs),
  selectFolder: () => ipcRenderer.invoke('backsynck:select-folder'),
  onTrayAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('backsynck:tray-action', listener);
    return () => ipcRenderer.removeListener('backsynck:tray-action', listener);
  },
});
