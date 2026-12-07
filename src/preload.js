const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFile: () => ipcRenderer.invoke('file:open'),
  saveFile: (filePath, text, saveAs, defaultName) => ipcRenderer.invoke('file:save', { filePath, text, saveAs, defaultName }),
  showContextMenu: (opts) => ipcRenderer.invoke('ui:context-menu', opts),
  // подписка на действия контекстного меню из main: cb(action, side)
  onMenuAction: (cb) => {
    ['undo', 'redo', 'cut', 'copy', 'paste', 'select-all',
     'open', 'save', 'save-as', 'clear'].forEach((a) =>
      ipcRenderer.on('menu:' + a, (_e, side) => cb(a, side)));
  },
  // Файлы из командной строки: main читает их (стат/10 МБ) и шлёт [{path, text}];
  // рендерер грузит в панели через loadTextInto (см. renderer.js).
  onCliFiles: (cb) => ipcRenderer.on('files:cli-open', (_e, files) => cb(files)),
  onCliFilesError: (cb) => ipcRenderer.on('files:cli-open-error', (_e, msg) => cb(msg)),
  // Персистентность: renderer шлёт пути при изменении, main держит JSON в userData.
  saveSession: (s) => ipcRenderer.invoke('session:save', s),
  // Восстановление сессии при старте (main читает userData без CLI-файлов).
  onRestoreFiles: (cb) => ipcRenderer.on('files:restore', (_e, files) => cb(files)),
  onRestoreFilesError: (cb) => ipcRenderer.on('files:restore-error', (_e, msg) => cb(msg)),
});
