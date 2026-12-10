// DiffDesk — главный процесс Electron
const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme } = require('electron');
const fs = require('fs/promises');
const fsSync = require('fs');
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

// Читает файл для панели (стат + лимит 10 МБ + учёт в chosenSetFor).
// Общий для file:open (после диалога) и CLI-открытия (из аргументов запуска).
async function readFileForPanel(webContents, filePath) {
  const st = await fs.stat(filePath);
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_SIZE) throw new Error('Файл больше 10 МБ: ' + filePath);
  const buf = await fs.readFile(filePath);
  chosenSetFor(webContents).add(path.resolve(filePath));
  return { path: filePath, text: buf.toString('utf8') };
}

// Файлы из командной строки: среди аргументов ищем существующие файлы
// (опции вида -x пропускаем). argv[0] — бинарник, срез с 1.
async function cliFileArgs(argv) {
  const out = [];
  for (const a of argv.slice(1)) {
    if (!a || a.startsWith('-')) continue;
    try { if ((await fs.stat(a)).isFile()) out.push(a); } catch { /* не файл */ }
  }
  return out;
}

// Готовит до 2 файлов (левая/правая панель) и передаёт рендереру.
// kind='restore' — восстановление сессии (каналы files:restore), иначе
// (по умолчанию) CLI-открытие (каналы files:cli-open).
async function sendCliFiles(win, fileArgs, kind) {
  const ok = kind === 'restore' ? 'files:restore' : 'files:cli-open';
  const errCh = kind === 'restore' ? 'files:restore-error' : 'files:cli-open-error';
  const files = [];
  for (const p of fileArgs.slice(0, 2)) {
    try { const f = await readFileForPanel(win.webContents, p); if (f) files.push(f); }
    catch (err) { if (!win.isDestroyed()) win.webContents.send(errCh, err.message); }
  }
  if (files.length && !win.isDestroyed()) win.webContents.send(ok, files);
}

// Пути открытых файлов между запусками (JSON в userData).
const sessionFilePath = () => path.join(app.getPath('userData'), 'diffdesk-session.json');

function loadSession() {
  try {
    const j = JSON.parse(fsSync.readFileSync(sessionFilePath(), 'utf8'));
    return { left: typeof j.left === 'string' ? j.left : null, right: typeof j.right === 'string' ? j.right : null };
  } catch { return null; }
}

// Персистентность: renderer шлёт пути при изменении, main держит JSON в
// userData (синхронно — сессия мала, а асинхронная запись в момент выхода
// могла не успеть).
ipcMain.handle('session:save', (_event, s) => {
  try {
    const left = s && typeof s.left === 'string' ? s.left : null;
    const right = s && typeof s.right === 'string' ? s.right : null;
    fsSync.writeFileSync(sessionFilePath(), JSON.stringify({ left, right }, null, 2));
    return true;
  } catch (err) { console.log('session:save:', err.message); return false; }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    title: 'DiffDesk — сравнение текста',
    autoHideMenuBar: true,
    // фон окна в цвет приложения (--bg из style.css, светлая/тёмная по системной
    // теме): без этого при старте до загрузки/раскрытия CSS видна белая вспышка
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1f24' : '#f2f3f6',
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

  // При старте: файлы из командной строки (diffdesk файлA файлB) имеют
  // приоритет; иначе — восстановление сессии (пути из предыдущего запуска).
  // Оба случая читаются после загрузки страницы (loadTextInto в renderer.js).
  win.webContents.once('did-finish-load', async () => {
    try {
      const args = await cliFileArgs(process.argv);
      if (args.length) { await sendCliFiles(win, args); return; }
      const sess = loadSession();
      if (sess && (sess.left || sess.right)) {
        await sendCliFiles(win, [sess.left, sess.right].filter(Boolean), 'restore');
      }
    } catch (err) { console.log('CLI-открытие:', err.message); }
  });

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
  app.on('second-instance', (event, argv) => {
    const wins = BrowserWindow.getAllWindows();
    if (wins.length === 0) return;
    const win = wins[wins.length - 1];
    if (win.isMinimized()) win.restore();
    win.focus();
    // повторный запуск с файлами — передаём их в существующее окно
    cliFileArgs(argv).then((args) => { if (args.length) sendCliFiles(win, args); });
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
  return readFileForPanel(event.sender, r.filePaths[0]);
});

ipcMain.handle('file:save', async (event, payload) => {
  // рендерер доверенный, но некорректный payload приводит к неочевидным
  // ошибкам в main (showSaveDialog с defaultPath-объектом, fs.writeFile с
  // не-строкой) — проверяем типы на входе, reject с понятной ошибкой.
  // preload/saveFile() шлёт { filePath, text, saveAs, defaultName? };
  // filePath — null, когда в панели нет файла (saveAs тогда всегда true).
  // defaultName — опциональное имя по умолчанию для диалога (экспорт HTML:
  // имя левого файла + _diff.html), старым вызовом не передаётся.
  const { filePath, text, saveAs, defaultName } = payload || {};
  if (filePath !== null && typeof filePath !== 'string') {
    throw new Error('file:save: filePath must be a string or null');
  }
  if (typeof text !== 'string') throw new Error('file:save: text must be a string');
  if (typeof saveAs !== 'boolean') throw new Error('file:save: saveAs must be a boolean');
  if (defaultName !== undefined && defaultName !== null && typeof defaultName !== 'string') {
    throw new Error('file:save: defaultName must be a string or null');
  }
  const chosen = chosenSetFor(event.sender);
  const target0 = filePath ? path.resolve(filePath) : null;
  // без диалога пишем только в путь, уже выбранный пользователем в этом окне
  if (!target0 || saveAs || !chosen.has(target0)) {
    const name = filePath || defaultName || 'untitled.txt';
    // имя оканчивается .html — предлагаем HTML-фильтр (экспорт diff)
    const filters = /\.html$/i.test(name)
      ? [{ name: 'HTML-файлы', extensions: ['html'] }, { name: 'Все файлы', extensions: ['*'] }]
      : [{ name: 'Текстовые файлы', extensions: ['txt'] }, { name: 'Все файлы', extensions: ['*'] }];
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      defaultPath: name,
      filters,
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
