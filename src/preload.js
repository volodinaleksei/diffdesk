const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFile: () => ipcRenderer.invoke('file:open'),
  saveFile: (filePath, text, saveAs) => ipcRenderer.invoke('file:save', { filePath, text, saveAs }),
});
