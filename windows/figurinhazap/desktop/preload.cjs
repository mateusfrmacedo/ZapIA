const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('figurinha', {
  state: () => ipcRenderer.invoke('bot:state'),
  start: settings => ipcRenderer.invoke('bot:start', settings),
  stop: () => ipcRenderer.invoke('bot:stop'),
  newQR: () => ipcRenderer.invoke('bot:new-qr'),
  logs: () => ipcRenderer.invoke('bot:logs'),
  onUpdate: listener => {
    const handler = (_, state) => listener(state);
    ipcRenderer.on('bot:update', handler);
    return () => ipcRenderer.removeListener('bot:update', handler);
  },
});
