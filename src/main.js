// DiffDesk — главный процесс Electron
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const fs = require('fs/promises');
const path = require('path');

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 МБ

// Пути, которые пользователь выбрал в диалогах этого окна. Прямая запись без
// диалога разрешена только для них — рендерер не может записать куда угодно.
const userChosenPaths = new WeakMap(); // webContents -> Set<string>
function chosenSetFor(webContents) {
  let s = userChosenPaths.get(webContents);
  if (!s) { s = new Set(); userChosenPaths.set(webContents, s); }
  return s;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    title: 'DiffDesk — сравнение текста',
    autoHideMenuBar: true,
    // фон окна в цвет приложения (--bg из style.css): без этого при старте
    // до загрузки/раскрытия CSS видна белая вспышка
    backgroundColor: '#1e1f24',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // изоляция renderer-процесса от OS: preload работает в sandbox и
      // имеет доступ только к require('electron') (contextBridge/ipcRenderer)
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Страховка от перехода/открытия сторонних страниц из окна приложения
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  // Dirty-guard: при закрытии окна с несохранёнными правками — подтверждение
  // (isDirty в renderer.js сравнивает панели с последним сохранённым
  // состоянием). Чистое состояние закрывается сразу. В режиме харнесса
  // (DIFFDESK_SHOT без DIFFDESK_CLOSEGUARD) guard отключён: сценарии
  // завершаются app.quit(), и никто не нажмёт модальный диалог.
  let closeConfirmed = false;
  win.on('close', (e) => {
    if (closeConfirmed || (process.env.DIFFDESK_SHOT && !process.env.DIFFDESK_CLOSEGUARD)) return;
    e.preventDefault();
    win.webContents.executeJavaScript('typeof isDirty === "function" ? !!isDirty() : false')
      .then((dirty) => {
        if (win.isDestroyed()) return;
        if (!dirty) { closeConfirmed = true; win.close(); return; }
        const choice = dialog.showMessageBoxSync(win, {
          type: 'warning',
          title: 'DiffDesk',
          message: 'Есть несохранённые изменения',
          detail: 'Закрыть приложение? Несохранённый текст панелей будет потерян.',
          buttons: ['Всё равно закрыть', 'Отмена'],
          defaultId: 1,   // безопасный выбор по умолчанию (Enter = Отмена)
          cancelId: 1,
        });
        if (choice === 0) { closeConfirmed = true; win.close(); }
      })
      .catch(() => { if (!win.isDestroyed()) win.destroy(); });
  });

  // Тестовый харнесс (скриншот + сценарии по env-флагам DIFFDESK_*).
  // Подключается ТОЛЬКО при DIFFDESK_SHOT=1; в собранном приложении
  // (build.files = src/**) каталога tests/ нет — код недостижим.
  if (process.env.DIFFDESK_SHOT) {
    require('../tests/harness.js').attach(win);
  }

  win.webContents.on('console-message', (e, a, b) => {
    // Electron >=32: (event, {level, message}); раньше: (event, level, message)
    const details = typeof a === 'object' ? a : { level: a, message: b };
    const lvl = details.level;
    const isErr = lvl >= 3 || lvl === 'error';
    if (isErr) console.log('RENDERER_ERROR:', details.message);
  });
}

// AppUserModelID: на Windows уведомления, быстрые действия и группировка
// в панели задач работают по этому логическому имени, а не по exe.
// Имя совпадает с build.appId в package.json (electron-builder).
app.setAppUserModelId('ru.mage.diffdesk');

// Single instance: повторный запуск приложения не открывает второе окно.
// Если lock не получен — процесс тихо завершается; если получен — при
// 'second-instance' существующее окно восстанавливается и получает фокус.
const gotLock = app.requestSingleInstanceLock();
if (gotLock) {
  app.on('second-instance', () => {
    const wins = BrowserWindow.getAllWindows();
    if (wins.length === 0) return;
    const win = wins[wins.length - 1];
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
} else {
  app.quit();
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// Контекстное меню панелей: рендерер вызывает при right-click внутри панели,
// передавая { side, editable, hasSelection }. Пункты — кастомные действия через
// IPC (role'ы Electron схватили бы обе панели/весь документ, вместо нужной одной).
// Вызов возможен только после правого клика внутри наших панелей — намеренное
// упрощение вместо переноса всей разметки меню в main.
ipcMain.handle('ui:context-menu', async (event, opts) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const o = opts || {};
  if (o.side !== 'left' && o.side !== 'right') return; // только из наших панелей
  const sender = event.sender;
  const item = (label, action, enabled) => ({
    label, enabled: enabled !== false,
    click: () => sender.send('menu:' + action, o.side),
  });
  const canEdit = !!o.editable;
  const template = [
    item('Отменить', 'undo', canEdit),
    item('Повторить', 'redo', canEdit),
    { type: 'separator' },
    item('Вырезать', 'cut', canEdit && o.hasSelection),
    item('Копировать', 'copy'), // без выделения — копируется вся панель
    item('Вставить', 'paste'),
    item('Выделить всё', 'select-all'),
    { type: 'separator' },
    item('Открыть файл в эту панель…', 'open'),
    item('Сохранить…', 'save'),
    item('Сохранить как…', 'save-as'),
    { type: 'separator' },
    item('Очистить эту панель', 'clear'),
  ];
  Menu.buildFromTemplate(template).popup({ window: win });
});

// --- Файловые операции через IPC ( renderer без прямого доступа к fs ) ---
ipcMain.handle('file:open', async (event, defaultPath) => {
  // рендерер доверенный, но некорректный payload приводит к неочевидным
  // ошибкам в main (showOpenDialog/showSaveDialog с defaultPath-объектом,
  // fs.writeFile с не-строкой) — проверяем типы на входе, reject с понятной
  // ошибкой. preload/openFile() аргумент не передаёт — undefined допустим.
  if (defaultPath !== undefined && defaultPath !== null && typeof defaultPath !== 'string') {
    throw new Error('file:open: defaultPath must be a string or null');
  }
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    defaultPath: defaultPath || undefined,
    properties: ['openFile'],
    filters: [
      { name: 'Текстовые файлы', extensions: ['txt', 'md', 'json', 'yaml', 'yml', 'xml', 'html', 'css', 'js', 'ts', 'py', 'sh', 'ini', 'conf', 'log', 'csv'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const filePath = r.filePaths[0];
  // ограничение проверяем ДО чтения файла в память
  const st = await fs.stat(filePath);
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_SIZE) throw new Error('Файл больше 10 МБ');
  const buf = await fs.readFile(filePath);
  chosenSetFor(event.sender).add(path.resolve(filePath));
  return { path: filePath, text: buf.toString('utf8') };
});

ipcMain.handle('file:save', async (event, payload) => {
  // рендерер доверенный, но некорректный payload приводит к неочевидным
  // ошибкам в main (showSaveDialog с defaultPath-объектом, fs.writeFile с
  // не-строкой) — проверяем типы на входе, reject с понятной ошибкой.
  // preload/saveFile() шлёт { filePath, text, saveAs }; filePath — null,
  // когда в панели нет файла (saveAs тогда всегда true).
  const { filePath, text, saveAs } = payload || {};
  if (filePath !== null && typeof filePath !== 'string') {
    throw new Error('file:save: filePath must be a string or null');
  }
  if (typeof text !== 'string') throw new Error('file:save: text must be a string');
  if (typeof saveAs !== 'boolean') throw new Error('file:save: saveAs must be a boolean');
  const chosen = chosenSetFor(event.sender);
  const target0 = filePath ? path.resolve(filePath) : null;
  // без диалога пишем только в путь, уже выбранный пользователем в этом окне
  if (!target0 || saveAs || !chosen.has(target0)) {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      defaultPath: filePath || 'untitled.txt',
      filters: [{ name: 'Текстовые файлы', extensions: ['txt'] }, { name: 'Все файлы', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const target = path.resolve(r.filePath);
    chosen.add(target);
    await fs.writeFile(target, text, 'utf8');
    return target;
  }
  await fs.writeFile(target0, text, 'utf8');
  return target0;
});
