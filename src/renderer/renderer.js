'use strict';
// ============ DiffDesk renderer ============
// Diff-движок: LCS по строкам + пословный/посимвольный под-дифф изменённых строк.
// Две панели: слева "Оригинал", справа "Изменённый". Отличия можно применять
// в обе стороны кнопками прямо внутри подсветки.

const $ = (id) => document.getElementById(id);

const L = { input: $('left-input'),  view: $('left-view'),  gutter: $('left-gutter'),  path: $('left-path') };
const Rt = { input: $('right-input'), view: $('right-view'), gutter: $('right-gutter'), path: $('right-path') };
const sideEls = { left: L, right: Rt };
// единый вид: один поток строк вместо двух панелей (renderUnified)
const U = { view: $('unified-view'), gutter: $('unified-gutter') };

// Заголовок панели обрезает длинный путь эллипсисом (.file-label): полный
// путь дублируется в title — тултип при наведении показывает его целиком
function setPathLabel(el, text) {
  el.textContent = text;
  el.title = text;
}

const state = {
  left:  { lines: [], savedLines: [], dirty: false },
  right: { lines: [], savedLines: [], dirty: false },
  // savedLines — снимок панели на момент последней загрузки/сохранения
  // (dirty-guard при закрытии: sideDirty/isDirty ниже)
  files: { left: null, right: null },   // { path, dirty, eol, bom } — стиль исходного файла
  blocks: [],      // [{ id, lFrom,lCount, rFrom,rCount }, ...] — координаты в lines[]
  cur: -1,
  diffType: 'word',
  autoLineMode: false, // true — движок сам переключился на построчное (см. doRefresh)
  ignoreCase: false,
  ignoreSpace: false,
  ignoreTrailingWhitespace: false,
  wordWrap: true,    // true = перенос длинных строк; false = ползунок (чекбокс «перенос»)
  hideUnchanged: false, // true — сворачивать прогоны ≥ COLLAPSE_THRESHOLD одинаковых строк в маркер (collapseRows)
  layout: 'split',   // 'split' — две панели; 'unified' — единый поток (renderUnified)
};

// ---------- сборка представления (движок — в engine.js) ----------
// esc определён в engine.js (общая область скриптов рендерера)

function engineOpts() {
  return { diffType: state.diffType, ignoreCase: state.ignoreCase, ignoreSpace: state.ignoreSpace, ignoreTrailingWhitespace: state.ignoreTrailingWhitespace };
}

function computeView() {
  const res = window.DiffEngine.computeView(state.left.lines, state.right.lines, engineOpts());
  state.blocks = res.blocks;
  return res.rows;
}

// ---------- сворачивание одинаковых участков (renderer-уровень; engine.js не трогаем) ----------
// Прогон = последовательность eq-строк (blockId===null) в rows. Прогоны длиной ≥
// COLLAPSE_THRESHOLD сворачиваются в ОДНУ строку-маркер { collapse: { count, key } };
// ключ секции = номер левой строки (l.n, 1-based) первой eq-строки прогона.
// Строки блоков и короткие прогоны не сворачиваются; state.blocks/счётчик отличий/
// миникарта от свёртки не зависят (тики строятся по blocks, scrollToBlock ищет
// [data-block] — они всегда отрисованы). Инвариант join БЕЗ '\n' сохранён во всех
// потоках: маркер — обычный span в тех же массивах lHtml/rHtml/html.
// При непустом поисковом запросе (searchQ) свёртка ИГНОРИРУЕТСЯ: попадание поиска
// не должно теряться в свёрнутом прогоне (полный рендер; см. refreshSearchView).
// searchQ объявлен ниже через let: collapseRows вызывается только из событий и из
// async doRefresh — после полного выполнения скрипта, TDZ исключён.
// expandedSections — ключи прогонов, развёрнутых кликом по маркеру; сбрасываются
// при смене содержимого (doRefresh) и при выключении тумблера.
const COLLAPSE_THRESHOLD = 4;   // минимум одинаковых строк в прогоне для свёртки (≥2)
const expandedSections = new Set();
let lastRawRows = null;         // rows последней computeView (без свёртки) — перерендер после разворота

function collapseRows(rows) {
  if (!state.hideUnchanged || searchQ) return rows;
  const out = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].blockId !== null) { out.push(rows[i]); i++; continue; }
    let j = i;
    while (j < rows.length && rows[j].blockId === null) j++;
    const len = j - i;
    const key = rows[i].l ? rows[i].l.n : rows[i].r.n;
    if (len >= COLLAPSE_THRESHOLD && !expandedSections.has(key)) {
      out.push({ collapse: { count: len, key }, blockId: null, l: null, r: null });
    } else {
      for (let k = i; k < j; k++) out.push(rows[k]);
    }
    i = j;
  }
  return out;
}

function collapseMarkerHtml(c) {
  const word = pluralRu(c.count, 'одинаковая строка', 'одинаковые строки', 'одинаковых строк');
  return `<span class="line collapse-marker" data-collapse="${c.key}" title="Клик — развернуть прогон (${c.count} ${word})">⋯ ${c.count} ${word} ⋯</span>`;
}

// Разворот свёрнутого прогона: состояние expanded + перерендер из кэшированных
// rows (без пересчёта диффа): прогон разворачивается, маркер исчезает
function expandCollapse(key) {
  expandedSections.add(key);
  if (!lastRawRows) return;
  const view = collapseRows(lastRawRows);
  if (state.layout === 'unified') renderUnified(view);
  else renderWith(view);
}

// ---------- рендер ----------
// Общий путь отрисовки diff-слоя: кэш сырых rows (для expandCollapse), свёртка
// прогонов и диспатч по раскладке (split и unified потребляют один массив rows)
function paintRows(rows) {
  lastRawRows = rows;
  const view = collapseRows(rows);
  if (state.layout === 'unified') { renderUnified(view); return; }
  renderWith(view);
}
function render() {
  paintRows(computeView());
}

function renderWith(rows) {
  // СОХРАНЯЕМ позицию прокрутки: innerHTML ниже сбрасывает scrollTop у view
  // и gutter (содержимое на кадр пустое -> браузер клампит в 0). Без
  // этого пользователь, листавший файл в момент пересчёта (загрузка второго
  // файла, дебаунс после blur), «улетает» на начало, а нумерация мигает.
  const keepL = L.view.scrollTop, keepR = Rt.view.scrollTop;
  const lHtml = [], rHtml = [];
  const curBlockId = (state.cur >= 0 && state.blocks[state.cur]) ? state.blocks[state.cur].id : null;

  rows.forEach((row, idx) => {
    if (row.collapse) {
      // ОДИНАКОВЫЙ маркер в обеих колонках: строки выровнены по индексу, клик
      // в любой из них разворачивает один и тот же прогон (общий key)
      const m = collapseMarkerHtml(row.collapse);
      lHtml.push(m);
      rHtml.push(m);
      return;
    }
    const curCls = row.blockId !== null && row.blockId === curBlockId ? ' current' : '';
    const bAttr = row.blockId !== null ? ` data-block="${row.blockId}"` : '';
    const block = row.blockId !== null ? state.blocks[row.blockId] : null;
    const badge = block ? moveBadgeHtml(block) : '';
    // Двухслойная подсветка: тон строки — фон всей изменённой строки
    // (line-del/line-ins/line-mv, стили в style.css); чипы .del/.ins/.mv
    // внутри — более насыщенный слой. Перемещённые блоки (movedTo/movedFrom)
    // — mv на обеих сторонах, как relabel движка
    const moved = !!(block && (block.movedTo || block.movedFrom));
    const toneL = block ? (moved ? ' line-mv' : ' line-del') : '';
    const toneR = block ? (moved ? ' line-mv' : ' line-ins') : '';
    // левая панель
    if (row.l) {
      let h = row.l.html;
      if (idxFirstRowOfBlock(rows, idx)) h += applyButtonsHtml(row.blockId);
      // «moved from» — на своей строке
      if (idxFirstRowOfBlock(rows, idx) && block && block.movedFrom) h += badge;
      lHtml.push(`<span class="line${toneL}${curCls}"${bAttr}>${h}</span>`);
    } else {
      // слева заглушка у блока-вставки, пришедшей из перемещения — badge «moved from»
      const isInsMove = block && block.movedFrom && idxFirstRowOfBlock(rows, idx);
      lHtml.push(`<span class="line ph${isInsMove ? ' has-badge' : ''}${curCls}"${bAttr}>` +
        (isInsMove ? badge : '&nbsp;') + `</span>`);
    }
    // правая панель
    if (row.r) {
      let h = row.r.html;
      if (idxFirstRowOfBlock(rows, idx)) h += applyButtonsHtml(row.blockId);
      if (idxFirstRowOfBlock(rows, idx) && block && block.movedFrom) h += badge;
      rHtml.push(`<span class="line${toneR}${curCls}"${bAttr}>${h}</span>`);
    } else {
      // заглушка справа: подпись «Text moved ... to line N» — как у diffchecker,
      // поверх пустой строки удалённого блока (у del-блока справа пустота)
      const isDelMove = block && block.movedTo && idxFirstRowOfBlock(rows, idx);
      rHtml.push(`<span class="line ph${isDelMove ? ' has-badge' : ''}${curCls}"${bAttr}>` +
        (isDelMove ? badge : '&nbsp;') + `</span>`);
    }
  });

  // join БЕЗ '\n': .line — display:block, а голые переводы между ними в
  // white-space:pre-wrap рождают фантомные пустые строки, из-за чего
  // scrollHeight diffview больше реальной суммы строк и синхронизация
  // scrollTop с gutter/textarea разъезжается (текст «накладывается»)
  L.view.innerHTML = lHtml.join('');
  Rt.view.innerHTML = rHtml.join('');
  updateGutterLayout(rows);

  updateCounter();
  renderMinimap();
  syncHeights();
  markSearchLines();
  // восстановить позицию ПОСЛЕ перетирания (браузер клампит к новой длине контента)
  if (keepL) syncScroll(keepL);
  else if (keepR) syncScroll(keepR);
  else syncScroll(L.view.scrollTop || Rt.view.scrollTop);
}

// ---------- единый вид (unified): один поток строк ----------
// Тот же rows/blocks, что и у раздельного вида (движок не трогаем):
// совпавшая строка (blockId===null) — ОДНА строка потока с парной
// нумерацией «старый | новый» и контентом row.l; строки блока расходятся
// на del-строку (левый номер, тон line-del/line-mv) и ins-строку (правый
// номер, тон line-ins/line-mv) — удалённые и вставленные в одном столбце,
// как у diffchecker: изменение = красная строка над зелёной. apply-кнопки
// и бейдж перемещения — на ПЕРВОЙ строке потока блока (приоритет del-
// строки; у чистой вставки первая — ins). data-l/data-r — нулевые индексы
// строк оригинала/изменённого текста для поиска (markSearchUnified).
// Инвариант как в renderWith: join БЕЗ '\n' — .line display:block, голые
// переводы рождают фантомные пустые строки и разъезжают скролл.
function renderUnified(rows) {
  const keepU = U.view.scrollTop;   // innerHTML сбрасывает scrollTop — сохранить
  const curBlockId = (state.cur >= 0 && state.blocks[state.cur]) ? state.blocks[state.cur].id : null;
  const html = [];
  rows.forEach((row, idx) => {
    if (row.collapse) { html.push(collapseMarkerHtml(row.collapse)); return; }
    const curCls = row.blockId !== null && row.blockId === curBlockId ? ' current' : '';
    const bAttr = row.blockId !== null ? ` data-block="${row.blockId}"` : '';
    const block = row.blockId !== null ? state.blocks[row.blockId] : null;
    if (row.blockId === null) {
      // совпавшая строка: парная нумерация (обе ячейки gutter), контент — row.l
      const attrs = (row.l ? ` data-l="${row.l.n - 1}"` : '') + (row.r ? ` data-r="${row.r.n - 1}"` : '');
      const content = row.l ? row.l.html : (row.r ? row.r.html : '&nbsp;');
      html.push(`<span class="line${curCls}"${bAttr}${attrs}>${content}</span>`);
      return;
    }
    const moved = !!(block && (block.movedTo || block.movedFrom));
    const first = idxFirstRowOfBlock(rows, idx);
    const head = first ? applyButtonsHtml(row.blockId) + moveBadgeHtml(block) : '';
    if (row.l) {
      const tone = moved ? ' line-mv' : ' line-del';
      html.push(`<span class="line${tone}${curCls}"${bAttr} data-l="${row.l.n - 1}">${row.l.html}${head}</span>`);
    }
    if (row.r) {
      const tone = moved ? ' line-mv' : ' line-ins';
      // кнопки/бейдж — на первой строке блока; если она парная (del+ins),
      // они уже на del-строке — на ins-строке не дублируем
      const tail = (first && !row.l) ? head : '';
      html.push(`<span class="line${tone}${curCls}"${bAttr} data-r="${row.r.n - 1}">${row.r.html}${tail}</span>`);
    }
  });
  U.view.innerHTML = html.join('');
  updateUnifiedGutter(rows);
  updateCounter();
  renderMinimap();
  markSearchLines();
  // вернуть позицию ПОСЛЕ перетирания (браузер клампит к новой длине)
  U.view.scrollTop = keepU;
  U.gutter.scrollTop = U.view.scrollTop;
}

// Нумерация единого потока: парные ячейки «старый | новый» по РЕАЛЬНОЙ
// высоте строк — та же living-measure логика, что в updateGutterLayout
// (одиночный forced reflow: все offsetHeight-чтения до записи innerHTML).
// eq-строка получает оба номера, del-строка — левый, ins-строка — правый;
// перенесённая строка добавляет пустые ячейки под свои визуальные строки.
function updateUnifiedGutter(rows) {
  const lh = parseFloat(getComputedStyle(U.view).lineHeight) || LINE_H;
  const cells = U.view.children;
  const g = [];
  let ci = 0;   // индекс ячейки == индекс строки потока
  const cell = (oldN, newN) =>
    '<div class="gut-cell"><span class="u-old">' + (oldN || '') + '</span>' +
    '<span class="u-new">' + (newN || '') + '</span></div>';
  const push = (oldN, newN) => {
    const el = cells[ci++];
    const n = el ? Math.max(1, Math.round(el.offsetHeight / lh)) : 1;
    g.push(cell(oldN, newN));
    for (let k = 1; k < n; k++) g.push('<div class="gut-cell"></div>');
  };
  rows.forEach((row) => {
    if (row.blockId === null) { push(row.l ? row.l.n : '', row.r ? row.r.n : ''); return; }
    if (row.l) push(row.l.n, '');
    if (row.r) push('', row.r.n);
  });
  U.gutter.innerHTML = g.join('');
}

// ---------- миникарта изменений ----------
// Узкая полоса у правого края области сравнения (как у diffchecker): ДВЕ
// колонки тиков — левая = оригинал, правая = изменённый. На каждый блок
// state.blocks — тик позицией по доле строк документа (top = from/maxLines,
// где maxLines = max(строк слева, справа)), высотой ∝ числу строк блока
// (минимум 2px). Цвет — семантический из палитры: moved (movedTo/movedFrom) —
// mv на обеих колонках, чистое удаление — del в левой, чистое добавление —
// ins в правой, смешанный блок — дуплекс del+ins. Тики строятся через
// createElement + CSSOM (CSP style-src 'self' не пропускает style-атрибуты
// в разметке); клик по тику — переход к блоку через gotoBlock.
function renderMinimap() {
  const mm = $('minimap');
  const colL = $('mm-left'), colR = $('mm-right');
  colL.innerHTML = '';
  colR.innerHTML = '';
  const blocks = state.blocks;
  if (!blocks.length) { mm.hidden = true; return; }
  mm.hidden = false;
  const maxLines = Math.max(state.left.lines.length, state.right.lines.length, 1);
  const tick = (col, from, count, cls, blockId) => {
    const el = document.createElement('div');
    el.className = `mm-tick ${cls}`;
    el.dataset.block = String(blockId);
    el.style.top = `${(from / maxLines) * 100}%`;
    el.style.height = `max(2px, ${(count / maxLines) * 100}%)`;
    col.appendChild(el);
  };
  blocks.forEach((b) => {
    const moved = !!(b.movedTo || b.movedFrom);
    if (b.lCount > 0) tick(colL, b.lFrom, b.lCount, moved ? 'mm-tick-mv' : 'mm-tick-del', b.id);
    if (b.rCount > 0) tick(colR, b.rFrom, b.rCount, moved ? 'mm-tick-mv' : 'mm-tick-ins', b.id);
  });
}

// Номера строк в gutter должны совпадать с РЕАЛЬНОЙ раскладкой diff-слоя:
// длинная строка, перенесённая на N визуальных, занимает и N строк нумерации
// (число — на первой, ниже — пустые). Иначе scrollHeight gutter меньше
// scrollHeight diffview, синхронизация scrollTop уезжает и нумерация
// накладывается на текст. Измеряем сразу после innerHTML — forced reflow
// одиночный (все чтения до записи).
const LINE_H = 19.5; // 13px * 1.5 — как в style.css (.diffview/.gutter)
function updateGutterLayout(rows) {
  const lh = parseFloat(getComputedStyle(L.view).lineHeight) || LINE_H;
  const build = (viewEl, sideOfRow) => {
    const cells = viewEl.children;
    const g = [];
    rows.forEach((row, i) => {
      const el = cells[i];
      const n = el ? Math.max(1, Math.round(el.offsetHeight / lh)) : 1;
      const s = sideOfRow(row);
      g.push('<div class="gut-cell">' + (s || '') + '</div>');
      for (let k = 1; k < n; k++) g.push('<div class="gut-cell"></div>');
    });
    return g.join('');
  };
  L.gutter.innerHTML = build(L.view, (r) => (r.l ? r.l.n : ''));
  Rt.gutter.innerHTML = build(Rt.view, (r) => (r.r ? r.r.n : ''));
}

function idxFirstRowOfBlock(rows, idx) {
  const row = rows[idx];
  if (row.blockId === null) return false;
  return idx === 0 || rows[idx - 1].blockId !== row.blockId;
}

// Семантика стрелок: стрелка = КУДА перемещается содержимое.
//  [⇒] левое → правое: принять левый вариант блока в правый текст
//  [⇐] правое → левое: принять правый вариант блока в левый текст
function applyButtonsHtml(blockId) {
  return `<button type="button" class="apply-btn" data-act="to-left" data-block="${blockId}" title="← Принять правое в левое (Alt+←)" aria-label="Принять правое в левое">⇐</button>` +
         `<button type="button" class="apply-btn" data-act="to-right" data-block="${blockId}" title="→ Принять левое в правое (Alt+→)" aria-label="Принять левое в правое">⇒</button>`;
}

// подпись перемещённого блока (как у diffchecker): куда/откуда перемещён и % сходства
function moveBadgeHtml(block) {
  if (block.movedTo) {
    const target = state.blocks[block.movedTo.blockId];
    const line = target ? target.rFrom + 1 : '?';
    return `<span class="move-badge" data-goto="${block.movedTo.blockId}" title="Показать, куда перемещено">Перемещён с изменениями в строку ${line} (${Math.round(block.movedTo.sim * 1000) / 10}% сходства)</span>`;
  }
  if (block.movedFrom) {
    const src = state.blocks[block.movedFrom.blockId];
    const line = src ? src.lFrom + 1 : '?';
    return `<span class="move-badge" data-goto="${block.movedFrom.blockId}" title="Показать, откуда перемещено">Перемещён сюда с изменениями из строки ${line} (${Math.round(block.movedFrom.sim * 1000) / 10}% сходства)</span>`;
  }
  return '';
}

// ---------- синхронный скролл всех слоёв обеих панелей ----------
// Слои-скролли: в edit-режиме скроллится .edit-wrap (textarea растянута на
// всю высоту), в diff-режиме — diffview; textarea и gutter — ведомые.
// Любой реальный скролл тянет за собой ВСЕ слои обеих панелей. Раньше
// wrap-скролл синхронизировал только свою колонку номеров: после клика по
// панели (edit-режим) панели листались независимо, а gutter левой панели
// оставался на позиции скрытого diffview («пропала нумерация»).
//
// syncScroll НЕ вызывает scroll-хэндлеры (у textarea/gutter их нет), но
// присваивания scrollTop невидимому неактивному слою клампятся в 0, и браузер
// асинхронно шлёт scroll-эхо на 1-2 кадра позже синхронного флага — поэтому
// подавление держим «по времени», а не булевым флагом.
// Источник истины о позиции — lastScrollY: браузер делает NATIVE сбросы
// scrollTop (caret-scroll при фокусе textarea игнорирует preventScroll,
// clamping при innerHTML/смене слоя), и такие сбросы не проходят через наш
// код. Поэтому позицию держим в JS и переодеклариваем все слои на следующем
// кадре после любого mode-switch/ререндера (reassertScroll).
let lastScrollY = 0;
let suppressScrollUntil = 0;   // окно подавления scroll-эха от наших записей
function applyScrollPos(y) {
  const af = document.activeElement;
  for (const els of [L, Rt]) {
    const wrap = els.input.closest('.edit-wrap');
    if (Math.abs(wrap.scrollTop - y) > 1) wrap.scrollTop = y;
    if (Math.abs(els.view.scrollTop - y) > 1) els.view.scrollTop = y;
    if (Math.abs(els.gutter.scrollTop - y) > 1) els.gutter.scrollTop = y;
    if (af !== els.input) els.input.scrollTop = 0;
  }
  // реальная (клампытая) позиция: берём max — короткая панель не тянет все вверх
  let clamped = -1;
  for (const els of [L, Rt]) {
    const wrap = els.input.closest('.edit-wrap');
    const real = wrap.classList.contains('diffmode') ? els.view.scrollTop : wrap.scrollTop;
    if (real > clamped) clamped = real;
  }
  return clamped < 0 ? y : clamped;
}
function syncScroll(y) {
  const now = performance.now();
  if (now < suppressScrollUntil && Math.abs(y - lastScrollY) <= 2) return; // эхо
  lastScrollY = y;
  suppressScrollUntil = now + 80;
  const clamped = applyScrollPos(y);
  if (clamped !== y) syncScroll(clamped);  // подтянуть всех к доступному пределу
}
let lastWheelT = 0;   // момент последнего wheel: признак пользовательского скролла
let revealGuardUntil = 0; // скролл-гвард: момент, до которого гасим автодокрутку
// (механика и полное описание — в блоке «reveal-guard» ниже)
window.addEventListener('wheel', (e) => {
  lastWheelT = performance.now();
  revealGuardUntil = 0;   // пользователь взял скролл в свои руки
  // wheel ПО КОЛОНКЕ НОМЕРОВ: gutter больше не скроллируется сам (overflow
  // hidden), иначе номера уезжают от текста и «пропадают». Прокручиваем
  // активный скроллер своей панели через общую синхронизацию.
  const gut = e.target.closest && e.target.closest('.gutter');
  if (gut) {
    e.preventDefault();
    // колонка номеров единого потока: скроллим сам unified-diffview
    if (gut === U.gutter) {
      const dyU = e.deltaY * (e.deltaMode === 1 ? LINE_H : e.deltaMode === 2 ? U.view.clientHeight : 1);
      U.view.scrollTop += dyU;   // scroll-слушатель U.view синхронизирует gutter
      return;
    }
    const els = gut === L.gutter ? L : Rt;
    const wrap = els.input.closest('.edit-wrap');
    const scroller = wrap.classList.contains('diffmode') ? els.view : wrap;
    const lh = LINE_H;
    const dy = e.deltaY * (e.deltaMode === 1 ? lh : e.deltaMode === 2 ? scroller.clientHeight : 1);
    syncScroll(scroller.scrollTop + dy);
  }
}, { capture: true, passive: false });
// reveal-guard: клик по diffview -> focus textarea с кареткой в начале файла
// заставляет браузер асинхронно ДОКРУТИТЬ обёртку к каретке (reveal-native,
// preventScroll игнорируется) — панель «улетает» наверх, колесо после клика
// ничего не листает. Guard включается ТОЛЬКО на этом пути (клик-в-панель),
// гаснет при первом wheel (пользовательский скролл) или mousedown (захват
// скроллбара). Программные скроллы вне этого пути guard не трогает.
function guardRevealScroll(y) {
  const now = performance.now();
  if (now >= revealGuardUntil || now - lastWheelT <= 250) return false;
  if (Math.abs(y - lastScrollY) <= 2) return false;   // эхо — пусть гасит suppressScrollUntil
  applyScrollPos(lastScrollY);                        // вернуть позиции
  return true;
}
document.addEventListener('mousedown', () => { revealGuardUntil = 0; }, true);
// браузер переклампит/докручивает слои АСИНХРОННО (после layout) — вернуть
// позиции из lastScrollY. Одиночный кадр НЕ спасает: нативный caret-scroll
// textarea происходит в scroll-фазе_render_цикла, после rAF- и таймер-колбэков
// нашего кадра. Тикать в render-цикле через animate+onframe (fire в idle) —
// каждый кадр возвращаем позиции, пока браузер не устнёт их сбрасывать.
let reassertTimer = null;
function reassertScroll(durationMs = 500) {
  clearTimeout(reassertTimer);
  const t0 = performance.now();
  const tick = () => {
    if (performance.now() - t0 > durationMs) return;
    suppressScrollUntil = performance.now() + 80;
    lastScrollY = applyScrollPos(lastScrollY);
    reassertTimer = setTimeout(tick, 16);
  };
  tick();
}
function syncHeights() {
  // скролл diffview синхронизируется с gutter; автовысота textarea — в edit-режиме
  autoGrow(L.input); autoGrow(Rt.input);
  updateLayerWidths();
  syncGutters();
}

// ---------- горизонтальный режим: перенос строк vs ползунок ----------
// state.wordWrap=true (чекбокс «перенос», по умолчанию): длинные строки
// переносятся — горизонтального ползунка нет ни в edit, ни в diff-режиме
// (.edit-wrap/.diffview держат overflow-x:hidden: при overflow-y:auto
// браузер по спецификации сам делал overflow-x:auto, и фантомное
// переполнение — устаревшая инлайн-ширина слоя diffview, резерв
// вертикального скроллбара — рисовало ползунок даже при ПУСТОМ тексте).
// wordWrap=false: класс .hnowrap — строки не переносятся; в edit-режиме
// ползунком скроллит обёртка (textarea растягиваем width по scrollWidth),
// в diff-режиме — сам diffview (.line width:max-content для фона строк).
// Номера строк (gutter) прилипают слева (sticky).
function updateWordWrap() {
  for (const els of [L, Rt]) {
    const wrap = els.input.closest('.edit-wrap');
    wrap.classList.toggle('hnowrap', !state.wordWrap);
    // инлайн-ширины из режима «без переноса» (textarea по scrollWidth,
    // фоновый слой по clientWidth) при возврате к переносу становятся
    // фантомным переполнением — снять; edit-слой пересчитает renderEditMarks
    els.input.style.width = '';
    els.view.style.width = '';
  }
  // единый поток: тот же горизонтальный режим, что у панелей
  $('unified-wrap').classList.toggle('hnowrap', !state.wordWrap);
  // перераскладка та же, что на resize: переносы/число визуальных строк изменились
  lastScrollX = 0;
  if (anyEditing()) renderPlain(); else render();
}
// edit-режим без переноса: растянуть textarea по самой длинной строке
// (white-space:pre -> scrollWidth не зависит от текущей ширины элемента).
// Diff-режим не трогаем — там ширину дают CSS (.line width:max-content).
function updateLayerWidths() {
  for (const els of [L, Rt]) {
    const wrap = els.input.closest('.edit-wrap');
    if (!state.wordWrap && !wrap.classList.contains('diffmode')) {
      // сбросить прежнюю ширину перед измерением: scrollWidth при
      // выставленном широком width не даёт увидеть РЕАЛЬНУЮ длину
      // строк после удаления текста (ползунок не shrink-ился бы)
      els.input.style.width = '';
      els.input.style.width = (els.input.scrollWidth + 2) + 'px';
    } else {
      els.input.style.width = '';
    }
  }
}
// синхронный ГОРИЗОНТАЛЬНЫЙ скролл обеих панелей (режим без переноса):
// comparison view — чтобы длинные строки слева и справа оставались
// выровнены. Схема та же, что у вертикали: время-окно подавления эха.
let lastScrollX = 0;
function applyScrollX(x) {
  for (const els of [L, Rt]) {
    const wrap = els.input.closest('.edit-wrap');
    const sc = wrap.classList.contains('diffmode') ? els.view : wrap;
    if (Math.abs(sc.scrollLeft - x) > 1) sc.scrollLeft = x;
  }
}
function syncScrollX(x) {
  const now = performance.now();
  if (now < suppressScrollUntil && Math.abs(x - lastScrollX) <= 2) return;
  lastScrollX = x;
  suppressScrollUntil = now + 80;
  applyScrollX(x);
}
function autoGrow(ta) {
  // в diff-режиме textarea скрыта (height:0 по CSS); инлайн-высота из
  // autoGrow перебивала это правило и раздувала .edit-wrap — прокрутка
  // считалась по невидимой textarea и «прыгала» при перерисовке
  const wrap = ta.closest('.edit-wrap');
  if (wrap.classList.contains('diffmode')) { ta.style.height = '0px'; return; }
  ta.style.height = 'auto';
  ta.style.height = Math.max(ta.scrollHeight, wrap.clientHeight) + 'px';
}
function syncGutters() {
  // колонка номеров ведёт себя по активному скроллу панели (view в diff,
  // wrap в edit) — слои синхронны через syncScroll, берём view
  L.gutter.scrollTop = L.view.scrollTop;
  Rt.gutter.scrollTop = Rt.view.scrollTop;
}
// скролл актиВНОГО слоя (wrap в edit-режиме, view в diff-режиме) — общая
// синхронизация. События от неактивного слоя игнорируем: при clamping
// (overflow:hidden выключает скролл у слоя) браузер шлёт асинхронный
// scroll с 0 ПОСЛЕ переключения режима — он растаскивал бы все панели наверх.
document.querySelectorAll('.edit-wrap').forEach((wrap) => {
  wrap.addEventListener('scroll', () => {
    if (wrap.classList.contains('diffmode')) return;   // неактивный слой: clamping-артефакт
    if (wrap.scrollLeft > 0 || lastScrollX !== 0) syncScrollX(wrap.scrollLeft);
    if (guardRevealScroll(wrap.scrollTop)) return;
    syncScroll(wrap.scrollTop);
  });
});
[['left', L], ['right', Rt]].forEach(([, els]) => {
  els.view.addEventListener('scroll', () => {
    if (!els.view.closest('.edit-wrap').classList.contains('diffmode')) return;
    if (els.view.scrollLeft > 0 || lastScrollX !== 0) syncScrollX(els.view.scrollLeft);
    if (guardRevealScroll(els.view.scrollTop)) return;
    syncScroll(els.view.scrollTop);
  });
});
// единый поток: колонка номеров — ведомая, как у split-панелей (скроллится
// сам unified-diffview; wrap всегда в diffmode, его scroll-слушатель выше — no-op)
U.view.addEventListener('scroll', () => {
  U.gutter.scrollTop = U.view.scrollTop;
});

// ---------- переключение режимов редактирование/дифф ----------
function setMode(side, mode /* 'edit' | 'diff' */) {
  const els = sideEls[side];
  const wrap = els.input.closest('.edit-wrap');
  const was = wrap.classList.contains('diffmode');
  const is = mode === 'diff';
  if (was === is) { return; }
  // переносим позицию прокрутки между слоями: в edit-режиме скроллится
  // .edit-wrap, в diff-режиме — сам diffview. Без переноса после переключения
  // пользователь «улетает» на начало файла (нумерация при этом разъезжается).
  const from = was ? els.view : wrap;
  const to = is ? els.view : wrap;
  const y = from.scrollTop || els.gutter.scrollTop || lastScrollY;
  lastScrollY = y;
  suppressScrollUntil = performance.now() + 150;   // suppress собственных scroll-эхо
  wrap.classList.toggle('diffmode', is);
  // фоновый слой отметок живёт только в edit-режиме: инлайн-ширину от
  // renderEditMarks снять — в diff-режиме view растянут по inset;
  // ширина textarea из nowrap-edit-режима — тоже (в diff скрыта, но
  // инлайн-значение переживёт переключение и всплывёт фантомом)
  if (is) { els.view.style.width = ''; els.view.style.left = ''; els.input.style.width = ''; }
  // вход в edit: textarea ещё с инлайн height:0px из diff-режима — обёртка
  // не имеет скролливаемой высоты, запись позиции клампится в 0; каретка
  // (обычно начало файла) дополнительно докручивает панель. Поднять высоту,
  // выставить позицию и ПЕРЕdeclareровать её на следующем кадре.
  if (!is) autoGrow(els.input);
  to.scrollTop = y;
  els.gutter.scrollTop = y;
  if (document.activeElement !== els.input) els.input.scrollTop = 0;
  reassertScroll();
  setTimeout(reassertScroll, 60);
}
function anyEditing() {
  return document.activeElement === L.input || document.activeElement === Rt.input;
}

// Дебаунс + уступка кадра: тяжёлый пересчёт не блокирует ввод/клики,
// а индикатор занятости показывается, если пересчёт дольше ~150 мс.
let refreshTimer = null;
let refreshSeq = 0;
function refreshDiffView(immediate) {
  clearTimeout(refreshTimer);
  const run = () => { void doRefresh(false); };
  if (immediate) { run(); return; }
  refreshTimer = setTimeout(run, 250);
}
async function doRefresh(force) {
  // содержимое изменилось (ввод/загрузка/применение/опции): сбрасываем вручную
  // развёрнутые секции — ключи привязаны к номерам строк старого диффа
  expandedSections.clear();
  const hasText = state.left.lines.length || state.right.lines.length;
  if (!hasText || (anyEditing() && !force)) {
    setMode('left', 'edit'); setMode('right', 'edit');
    renderPlain();
    // единый поток без текста пуст: правка в unified-виде недоступна
    // (textarea только в split-панелях) — чистим поток до последнего диффа
    if (state.layout === 'unified') { U.view.innerHTML = ''; U.gutter.innerHTML = ''; }
    // счётчик отличий должен отражать реальность даже в режиме правки:
    // пересчитываем блоки без отрисовки diff-слоя
    if (hasText && !state._counting) {
      state._counting = true;
      try {
        const quick = window.DiffEngine.computeView(
          state.left.lines, state.right.lines, { ...engineOpts(), diffType: 'line', detectMoves: false });
        state.blocks = quick.blocks;
        updateCounter();
        renderEditMarks();   // фоновые отметки в edit-режиме — по свежему списку блоков
        renderMinimap();     // миникарта следует за счётчиком отличий и в режиме правки
      } finally { state._counting = false; }
    }
    return;
  }
  const seq = ++refreshSeq;
  // покажем индикатор через 150 мс, если работа затянется
  const busyTimer = setTimeout(() => setBusy(true, 'Сравнение…'), 150);
  try {
    // уступить кадр: браузер успел отрисовать индиатор/ввод до блокирующей работы
    await new Promise((r) => setTimeout(r, 0));
    if (seq !== refreshSeq) return; // пришёл более свежий запрос

    // автозащита: при огромном числе изменённых строк word/char-поддифф
    // слишком дорог — считаем сначала построчно, прикидываем объём
    let rows;
    if (state.diffType !== 'line') {
      const quick = window.DiffEngine.computeView(
        state.left.lines, state.right.lines, { ...engineOpts(), diffType: 'line', detectMoves: false });
      if (seq !== refreshSeq) return;
      const changedLines = quick.blocks.reduce((s, b) => s + Math.max(b.lCount, b.rCount), 0);
      if (changedLines > 600) {
        setAutoLineMode(true);
        rows = quick.rows;
        state.blocks = quick.blocks;
        applyRows(rows);
        statusMsg(`Большой объём правок (${changedLines} строк) — сравнение построчно, чтобы не тормозить. Слово/символ включатся сами при уменьшении диффа.`);
        return;
      }
    }
    setAutoLineMode(false);
    rows = computeView();
    if (seq !== refreshSeq) return;
    applyRows(rows);
  } finally {
    clearTimeout(busyTimer);
    if (seq === refreshSeq) setBusy(false);
  }
}
function applyRows(rows) {
  // единый поток — всегда diff-слой (textarea в unified нет, правка только в split)
  if (state.layout === 'unified') { paintRows(rows); return; }
  setMode('left', 'diff'); setMode('right', 'diff');
  paintRows(rows);
}

function renderPlain() {
  // в edit-режиме textarea видна, view не нужен, но номерная колонка — да;
  // переносы длинных строк в textarea учитываем так же, как в diff-режиме.
  // Номерная колонка через кэш: renderPlain дёргается на КАЖДОМ focus, а
  // нумерация от фокуса не зависит (см. setPlainGutter)
  const wrapL = L.input.closest('.edit-wrap');
  setPlainGutter('left');
  setPlainGutter('right');
  updateLayerWidths();   // nowrap: ширина textarea по scrollWidth — до замера clientWidth в marks
  renderEditMarks();
  autoGrow(L.input); autoGrow(Rt.input);
  // innerHTML выше сбрасывает scrollTop gutter/view в 0 — вернуть на позицию
  // скролла обёртки, иначе номера «пропадают»/уезжают при перерисовке
  L.gutter.scrollTop = wrapL.scrollTop;
  Rt.gutter.scrollTop = Rt.input.closest('.edit-wrap').scrollTop;
  L.view.scrollTop = wrapL.scrollTop;
  Rt.view.scrollTop = Rt.input.closest('.edit-wrap').scrollTop;
}

// Фоновые отметки отличий в режиме правки: слой лежит ПОД textarea (textarea
// рисует глифы, слой — только фон строк), поэтому подсветка не исчезает при
// клике в панель. Строки генерируются 1:1 по линиям панели (без ph-заглушек),
// при той же ширине/шрифте/переносах — фактуры совпадают, а scrollTop слоя
// синхронизируется с обёрткой (applyScrollPos/renderPlain).
function renderEditMarks() {
  const clsFor = (side) => {
    const k = side === 'left' ? 'lFrom' : 'rFrom';
    const c = side === 'left' ? 'lCount' : 'rCount';
    const classes = new Array(Math.max(0, state[side].lines.length)).fill('');
    for (const b of state.blocks) {
      if (!b[c]) continue;
      let cls;
      const other = side === 'left' ? b.rCount : b.lCount;
      if (b.movedTo || b.movedFrom) cls = ' em-mv';
      else if (other) cls = side === 'left' ? ' em-mod' : ' em-ins';
      else cls = side === 'left' ? ' em-del' : ' em-ins';
      for (let i = b[k]; i < Math.min(b[k] + b[c], classes.length); i++) classes[i] = cls;
    }
    return classes;
  };
  const build = (side, els) => {
    const classes = clsFor(side);
    // стрелки применения ⇐/⇒ на первой строке каждого блока: без них клик по
    // панели (edit-режим) убирал кнопки — применяющие стрелки пропадали
    const k = side === 'left' ? 'lFrom' : 'rFrom';
    const c = side === 'left' ? 'lCount' : 'rCount';
    const btnAt = new Map();
    for (const b of state.blocks) {
      if (!b[c]) continue;
      if (b[k] < state[side].lines.length) btnAt.set(b[k], b.id);
    }
    els.view.innerHTML = state[side].lines
      .map((l, i) => `<span class="line${classes[i]}${btnAt.has(i) ? ' has-btns' : ''}">` +
        `${esc(l) || '&nbsp;'}` + (btnAt.has(i) ? `<span class="em-btns">${applyButtonsHtml(btnAt.get(i))}</span>` : '') +
        `</span>`)
      .join('');
    // точная геометрия под textarea: clientWidth НЕ включает зарезервированный
    // скроллбар; левый край = фактическая ширина gutter (она может быть >40px
    // на 4-значных номерах) — иначе переносы и фон фоновых строк разъедутся
    // с глифами textarea
    els.view.style.width = els.input.clientWidth + 'px';
    els.view.style.left = els.gutter.offsetWidth + 'px';
  };
  build('left', L);
  build('right', Rt);
  markSearchLines();
}

// Номера для edit-режима: mirror-слой с теми же стилями переноса, что и
// textarea, считает сколько визуальных строк занимает каждая логическая.
// ДОРОГО: innerHTML на все строки + offsetHeight каждой (вынужденный
// reflow) — поэтому результат кэшируем (setPlainGutter ниже).
let mirrorEl = null;
function plainGutterHtml(lines, ta) {
  if (!mirrorEl) {
    mirrorEl = document.createElement('div');
    mirrorEl.id = 'gutter-mirror';
    mirrorEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(mirrorEl);
  }
  const cs = getComputedStyle(ta);
  mirrorEl.style.font = cs.font;
  mirrorEl.style.width = ta.clientWidth + 'px';
  mirrorEl.style.padding = cs.padding;
  mirrorEl.style.whiteSpace = cs.whiteSpace;
  mirrorEl.style.overflowWrap = cs.overflowWrap;
  const lh = parseFloat(cs.lineHeight) || LINE_H;
  mirrorEl.innerHTML = lines.map((l) => `<div>${esc(l) || '&nbsp;'}</div>`).join('');
  const cells = [];
  const kids = mirrorEl.children;
  lines.forEach((_, i) => {
    const n = kids[i] ? Math.max(1, Math.round(kids[i].offsetHeight / lh)) : 1;
    cells.push('<div class="gut-cell">' + (i + 1) + '</div>');
    for (let k = 1; k < n; k++) cells.push('<div class="gut-cell"></div>');
  });
  return cells.join('');
}

// Кэш plain-gutter: renderPlain вызывается на каждом focus/blur, но нумерация
// зависит только от (1) массива строк — state[side].lines при любой правке
// ЗАМЕНЯЕТСЯ целиком, мутации на месте не бывает; (2) ширины textarea
// clientWidth — от неё зависят переносы; (3) размера шрифта fontScale.
// Фокус ничего из этого не меняет — переиспользуем разметку, не запуская
// дорогой замер mirror-слоя. Сравнение gutter.innerHTML ниже нужно: в diff-режиме
// updateGutterLayout перезаписывает gutter, и при возврате в edit-режим
// кэшированные номера надо восстановить, хотя кэш и актуален.
const plainGutterCache = { left: null, right: null };
function setPlainGutter(side) {
  const els = sideEls[side];
  const lines = state[side].lines;
  const w = els.input.clientWidth;
  let c = plainGutterCache[side];
  if (!c || c.lines !== lines || c.width !== w || c.fontScale !== fontScale) {
    c = { lines, width: w, fontScale, html: plainGutterHtml(lines, els.input) };
    plainGutterCache[side] = c;
  }
  if (els.gutter.innerHTML !== c.html) els.gutter.innerHTML = c.html;
}

// ---------- история изменений (Ctrl+Z / Ctrl+Y) ----------
// Инвариант: hist.stack[hist.pos] ВСЕГДА равен текущему состоянию. Каждое
// дискретное действие (применить блок, принять все, свап, очистить, открыть
// файл, вставить из меню) = histApply: отбрасываем redo-ветку, выполняем
// изменение, пушим новый снимок. Печата = histType: серия изменений ОДНОЙ
// панели в пределах 3с схлопывается в один шаг (обновляем верхушку стека).
// Нативный undo textarea не используется: присваивание .value его обнуляет,
// и после применения блока отменять было бы нечего.
const HIST_MAX = 100;
const hist = { stack: [], pos: -1, lastTypeSide: null, lastTypeT: 0 };

function snapshot() {
  return {
    left:  { lines: state.left.lines.slice(),  file: state.files.left  ? { ...state.files.left }  : null },
    right: { lines: state.right.lines.slice(), file: state.files.right ? { ...state.files.right } : null },
  };
}
function histApply(fn) {
  hist.stack = hist.stack.slice(0, hist.pos + 1);   // новая ветка — redo сбрасывается
  fn();
  hist.stack.push(snapshot());
  if (hist.stack.length > HIST_MAX) hist.stack.shift();
  hist.pos = hist.stack.length - 1;
  hist.lastTypeSide = null;
  updateDirtyIndicators();
}
function histType(side, fn) {
  const now = Date.now();
  if (hist.lastTypeSide === side && now - hist.lastTypeT < 3000 && hist.pos >= 0) {
    fn();
    hist.stack[hist.pos] = snapshot();              // дозаписываем пачку печати
    updateDirtyIndicators();
  } else {
    histApply(fn);
    hist.lastTypeSide = side;
    hist.lastTypeT = Date.now();
  }
}
function histRestore(s) {
  state.left.lines = s.left.lines.slice();
  state.right.lines = s.right.lines.slice();
  state.files.left = s.left.file ? { ...s.left.file } : null;
  state.files.right = s.right.file ? { ...s.right.file } : null;
  L.input.value = state.left.lines.join('\n');
  Rt.input.value = state.right.lines.join('\n');
  setPathLabel(L.path, (state.files.left && state.files.left.path) || '');
  setPathLabel(Rt.path, (state.files.right && state.files.right.path) || '');
  state.cur = -1;
  refreshDiffView(true);
  updateDirtyIndicators();
}
function canUndo() { return hist.pos > 0; }
function canRedo() { return hist.pos >= 0 && hist.pos < hist.stack.length - 1; }
function appUndo() {
  if (!canUndo()) { statusMsg('Нечего отменять'); return; }
  hist.pos--;
  hist.lastTypeSide = null;
  histRestore(hist.stack[hist.pos]);
  statusMsg(`Отменено (${hist.pos + 1}/${hist.stack.length})`);
}
function appRedo() {
  if (!canRedo()) { statusMsg('Нечего повторять'); return; }
  hist.pos++;
  hist.lastTypeSide = null;
  histRestore(hist.stack[hist.pos]);
  statusMsg(`Повторено (${hist.pos + 1}/${hist.stack.length})`);
}
hist.stack.push(snapshot());   // стартовое (пустое) состояние
hist.pos = 0;

// ---------- применение изменений ----------
function setLines(side, lines) {
  state[side].lines = lines;
  state[side].dirty = true;
  sideEls[side].input.value = lines.join('\n');
}

function acceptBlock(blockId, dir /* 'to-left' | 'to-right' */) {
  const blk = state.blocks[blockId];
  if (!blk) return;
  histApply(() => {
    if (dir === 'to-left') {
      // левый блок заменяем правым содержимым
      const rep = state.right.lines.slice(blk.rFrom, blk.rFrom + blk.rCount);
      const nl = state.left.lines.slice(0, blk.lFrom).concat(rep, state.left.lines.slice(blk.lFrom + blk.lCount));
      setLines('left', nl);
    } else {
      const rep = state.left.lines.slice(blk.lFrom, blk.lFrom + blk.lCount);
      const nr = state.right.lines.slice(0, blk.rFrom).concat(rep, state.right.lines.slice(blk.rFrom + blk.rCount));
      setLines('right', nr);
    }
  });
  state.cur = -1; // блоки пересчитаны — старый указатель навигации невалиден
  statusMsg('Изменение применено');
  refreshDiffView(true);
}

function acceptAll(dir) {
  histApply(() => {
    if (dir === 'to-left') setLines('left', state.right.lines.slice());
    else setLines('right', state.left.lines.slice());
  });
  state.cur = -1;
  statusMsg(dir === 'to-left' ? 'Правый текст принят целиком' : 'Левый текст принят целиком');
  refreshDiffView(true);
}

function swapText() {
  histApply(() => {
    const l = state.left.lines, lf = state.files.left, lsav = state.left.savedLines;
    state.left.lines = state.right.lines; state.files.left = state.files.right;
    state.left.savedLines = state.right.savedLines;
    state.right.lines = l; state.files.right = lf; state.right.savedLines = lsav;
    L.input.value = state.left.lines.join('\n');
    Rt.input.value = state.right.lines.join('\n');
    // state.files[side] — объект {path, dirty}: брать .path, иначе [object Object]
    setPathLabel(L.path, (state.files.left && state.files.left.path) || '');
    setPathLabel(Rt.path, (state.files.right && state.files.right.path) || '');
  });
  saveSession();   // персистентность: пути панелей поменялись местами
  state.cur = -1;
  statusMsg('Тексты меняны местами');
  refreshDiffView(true);
}

// ---------- навигация по отличиям ----------
// если сейчас режим редактирования — сначала показать diff (общее для ▲▼ и клика по тику миникарты)
async function ensureDiffMode() {
  // в едином виде правки нет вовсе (textarea только в split-панелях):
  // поток всегда diff-слой, выходить не из чего
  if (state.layout === 'unified') return;
  if (!$('left-view').closest('.edit-wrap').classList.contains('diffmode')) {
    const el = document.activeElement;
    if (el && (el === L.input || el === Rt.input)) el.blur();
    await doRefresh(true);
  }
}
async function gotoDiff(delta) {
  await ensureDiffMode();
  if (!state.blocks.length) return;
  gotoBlock((state.cur + delta + state.blocks.length) % state.blocks.length);
}
// переход к блоку №i: подсветка + прокрутка + счётчик (ядро навигации —
// им пользуются и кнопки ▲▼ через gotoDiff, и клики по тикам миникарты)
function gotoBlock(i) {
  state.cur = i;
  const blk = state.blocks[state.cur];
  highlightCurrent(blk.id);
  scrollToBlock(blk);
  updateCounter();
}
function highlightCurrent(id) {
  document.querySelectorAll('.diffview .current').forEach((e) => e.classList.remove('current'));
  if (id == null) return;
  document.querySelectorAll(`.diffview [data-block="${id}"]`).forEach((e) => e.classList.add('current'));
}
function scrollToBlock(blk) {
  if (state.layout === 'unified') {
    const targetU = U.view.querySelector(`[data-block="${blk.id}"]`);
    if (!targetU) return;
    U.view.scrollTop = Math.max(0, targetU.offsetTop - U.view.clientHeight / 2);
    return;   // scroll-слушатель U.view дотянет колонку номеров
  }
  const target = Rt.view.querySelector(`[data-block="${blk.id}"]`) || L.view.querySelector(`[data-block="${blk.id}"]`);
  if (!target) return;
  const top = target.offsetTop - Rt.view.clientHeight / 2;
  syncScroll(Math.max(0, top));
}
// Русская согласование числительного: pluralRu(n, 'строка', 'строки', 'строк')
function pluralRu(n, one, few, many) {
  const m = n % 100;
  if (m >= 11 && m <= 19) return many;
  const d = n % 10;
  return d === 1 ? one : (d >= 2 && d <= 4 ? few : many);
}
function updateCounter() {
  $('diff-counter').textContent = state.blocks.length
    ? `${state.cur + 1}/${state.blocks.length}`
    : '0/0';
  // пилюли в заголовках панелей (как в эталоне): удалено = сумма строк левой
  // части блоков, добавлено = сумма правой; изменённые блоки считаются с обеих
  // сторон (по движку это del+ins-пара)
  let del = 0, ins = 0;
  for (const b of state.blocks) { del += b.lCount; ins += b.rCount; }
  const lp = $('left-count'), rp = $('right-count');
  lp.hidden = del === 0; rp.hidden = ins === 0;
  lp.textContent = del ? `\u2212 ${del} ${pluralRu(del, 'удаление', 'удаления', 'удалений')}` : '';
  rp.textContent = ins ? `+ ${ins} ${pluralRu(ins, 'добавление', 'добавления', 'добавлений')}` : '';
  $('left-lines').textContent = `${state.left.lines.length} ${pluralRu(state.left.lines.length, 'строка', 'строки', 'строк')}`;
  $('right-lines').textContent = `${state.right.lines.length} ${pluralRu(state.right.lines.length, 'строка', 'строки', 'строк')}`;
}

// ---------- перевод строк ----------
// Нормализация окончаний строк: CR, CRLF и артефакты «LF+CR» (встречаются при
// копировании из некоторых терминалов) -> один LF. Настоящие пустые строки
// (\n\n) сохраняются.
function normalizeNewlines(t) {
  return t.replace(/\r\n|\n\r|\r|\n/g, '\n');
}

// EOL исходного текста (ДО нормализации): открытый на Windows CRLF-файл при
// сохранении должен остаться CRLF, а не молча перезаливаться в LF. Стиль
// берём по первому переводу строки (в середине могут быть случайные \r).
// «Сохранить как» в новый путь наследует стиль панели; новый набранный текст
// без файла — LF.
function detectEol(text) {
  const m = text.match(/\r\n|\n|\r/);
  return m && m[0] === '\r\n' ? 'crlf' : 'lf';
}
function eolJoin(side) {
  return state.files[side] && state.files[side].eol === 'crlf' ? '\r\n' : '\n';
}

// ---------- dirty-guard: есть ли несохранённые правки ----------
// Истина о «грязности» панели — сравнение lines со снимком последнего
// сохранённого/загруженного состояния (savedLines), а не ручные флаги:
// корректно учитывает undo/redo, применение блоков, печать и свап.
// main-процесс спрашивает это перед закрытием окна (см. main.js).
function sideDirty(side) {
  const cur = state[side].lines, saved = state[side].savedLines;
  if (cur.length !== saved.length) return true;
  for (let i = 0; i < cur.length; i++) if (cur[i] !== saved[i]) return true;
  return false;
}
function isDirty() { return sideDirty('left') || sideDirty('right'); }
// визуализация «грязности»: точка у метки файла + ● в заголовке окна —
// без этого несохранённые правки не отличить от чистых на глаз
function updateDirtyIndicators() {
  for (const side of ['left', 'right']) {
    const d = sideDirty(side);
    if (state.files[side]) state.files[side].dirty = d;
    sideEls[side].path.classList.toggle('dirty', d);
  }
  document.title = (isDirty() ? '● ' : '') + 'DiffDesk';
}
// контракт для main.js: закрытие окна спрашивает isDirty() через
// executeJavaScript (см. dirty-guard в main.js)
window.isDirty = isDirty;

// ---------- события ввода ----------
function onInput(side) {
  histType(side, () => {
    const ta = sideEls[side].input;
    let v = ta.value;
    const n = normalizeNewlines(v);
    if (n !== v) {
      // где-то затесался \r (paste мимо нашего обработчика, IME и т.п.)
      const pos = Math.min(ta.selectionStart ?? n.length, n.length);
      ta.value = n;
      try { ta.setSelectionRange(pos, pos); } catch (e) { /* noop */ }
      v = n;
    }
    state[side].lines = v.split('\n');
    state[side].dirty = true;
    curFile(side) && (curFile(side).dirty = true);
    state.cur = -1;
  });
  refreshDiffView();
}
function curFile(side) { return state.files[side]; }

L.input.addEventListener('input', () => onInput('left'));
Rt.input.addEventListener('input', () => onInput('right'));
// большой paste — ожидаем, что пользователь хочет увидеть diff: нормализуем
// окончания строк сами, затем выходим из режима правки
[['left', L], ['right', Rt]].forEach(([side, els]) => {
  els.input.addEventListener('paste', (e) => {
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (typeof text === 'string' && text.length) {
      e.preventDefault();
      // insertText сохраняет нативный undo и вставку в позицию каретки
      const ok = document.execCommand('insertText', false, normalizeNewlines(text));
      if (!ok) { // запасной путь без execCommand
        const start = els.input.selectionStart, end = els.input.selectionEnd;
        els.input.value = els.input.value.slice(0, start) + normalizeNewlines(text) + els.input.value.slice(end);
        els.input.dispatchEvent(new Event('input'));
      }
    }
    setTimeout(() => {
      const v = normalizeNewlines(els.input.value);
      if (v !== els.input.value) els.input.value = v;
      state[side].lines = v.split('\n');
      state.cur = -1;
      els.input.blur(); // уйти из режима правки: после вставки нужен diff
      void doRefresh(true);
    }, 0);
  });
});
L.input.addEventListener('focus', () => { setMode('left', 'edit'); renderPlain(); });
Rt.input.addEventListener('focus', () => { setMode('right', 'edit'); renderPlain(); });
L.input.addEventListener('blur', () => setTimeout(refreshDiffView, 0));
Rt.input.addEventListener('blur', () => setTimeout(refreshDiffView, 0));
// при ресайзе окна меняются переносы -> ячейки нумерации устарели
window.addEventListener('resize', () => {
  clearTimeout(window.__gutterResizeT);
  window.__gutterResizeT = setTimeout(() => {
    if (anyEditing()) renderPlain(); else render();
  }, 150);
});

// ---------- клики по кнопкам применения в diffview ----------
function onViewClick(e, side) {
  // маркер свёрнутого прогона: клик — развернуть прогон (перерендер из кэша rows)
  const marker = e.target.closest('.collapse-marker');
  if (marker) {
    e.preventDefault();
    expandCollapse(Number(marker.dataset.collapse));
    return;
  }
  const badge = e.target.closest('.move-badge');
  if (badge) {
    e.preventDefault();
    const targetId = Number(badge.dataset.goto);
    // перейти к парному блоку: подсветить и проскроллить
    state.cur = state.blocks.findIndex((b) => b.id === targetId);
    highlightCurrent(targetId);
    scrollToBlock(state.blocks[targetId]);
    updateCounter();
    return;
  }
  const btn = e.target.closest('.apply-btn');
  if (!btn) {
    // клик по пустому месту diffview — пользователь хочет редактировать эту
    // панель: фокус в textarea переключит её в режим правки (слушатель focus)
    if (side && !window.getSelection().toString()) {
      const els = sideEls[side];
      // Каретка перед focus: браузер при фокусе ДОКРУЧИВАЕТ панель к каретке
      // (reveal-native; preventScroll не всегда спасает). Если каретка в
      // начале файла — панель «улетает» наверх. Поставим каретку в кликнутую
      // строку: reveal почти нулевой + каретка там, куда кликнули.
      // Индекс строки в тексте = порядковый номер .line без .ph до него
      // (каждая реальная строка row соответствует строке state по порядку).
      const lineEl = e.target.closest('.line');
      let logical = 0;
      if (lineEl) {
        let li = 0;
        for (const child of els.view.children) {
          if (child === lineEl) break;
          if (!child.classList.contains('ph')) li++;
        }
        const lines = state[side].lines;
        // приблизительный символ клика: доля строки по вертикали внутри .line
        const rect = lineEl.getBoundingClientRect();
        const lineText = lines[li] || '';
        const frac = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
        logical = lines.slice(0, li).join('\n').length + (li ? 1 : 0) +
          Math.floor(lineText.length * frac);
      }
      try { els.input.setSelectionRange(logical, logical); } catch { /* пустая панель — не критично */ }
      els.input.focus({ preventScroll: true });
      // окно guard'а: до первого wheel/mousedown отбить асинхронный reveal
      revealGuardUntil = performance.now() + 600;
    }
    return;
  }
  e.preventDefault();
  acceptBlock(Number(btn.dataset.block), btn.dataset.act);
}
L.view.addEventListener('click', (e) => onViewClick(e, 'left'));
Rt.view.addEventListener('click', (e) => onViewClick(e, 'right'));
// единый поток: кнопки применения и бейджи работают; «клик в пустое место»
// не ведёт в правку (textarea в unified нет — side=null пропускает фокус-ветку)
U.view.addEventListener('click', (e) => onViewClick(e, null));

//---------- файлы ----------
async function loadTextInto(side, text, filePath) {
  setBusy(true, 'Обработка текста…');
  try {
    // уступить кадр, чтобы индикатор отрисовался до split/join на мегабайтах
    await new Promise((r) => setTimeout(r, 0));
    // UTF-8 BOM: снимаем с текста (не мешает диффу) и запоминаем в
    // дескрипторе — при сохранении возвращаем на место, как редакторы
    const bom = text.charCodeAt(0) === 0xFEFF;
    if (bom) text = text.slice(1);
    histApply(() => {
      state.files[side] = { path: filePath, dirty: false, eol: detectEol(text), bom };
      setLines(side, normalizeNewlines(text).split('\n'));
      // контент пришёл с диска/буфера целиком — панель чистая
      state[side].savedLines = state[side].lines.slice();
      setPathLabel(sideEls[side].path, filePath || '');
    });
    saveSession();   // персистентность: путь панели изменился
    await doRefresh();
  } finally { setBusy(false); }
}

async function openFile(side) {
  try {
    const res = await window.api.openFile();
    if (!res) return;
    await loadTextInto(side, res.text, res.path);
    statusMsg(`Открыт ${res.path}`);
  } catch (err) { statusMsg('Ошибка: ' + err.message); }
}
// Файлы из командной строки (main читает их и шлёт files:cli-open).
// Первый — левая панель, второй — правая (как у diff-утилит).
window.api.onCliFiles(async (files) => {
  if (!files || !files.length) return;
  for (let i = 0; i < files.length && i < 2; i++) {
    await loadTextInto(i === 0 ? 'left' : 'right', files[i].text, files[i].path);
  }
  statusMsg('Открыто из командной строки: ' + files.map((f) => f.path).join(', '));
});
window.api.onCliFilesError((msg) => { statusMsg('Ошибка: ' + msg); });
// Персистентность: шлём пути в main (debounce), main держит JSON в userData.
let sessionSaveTimer = null;
function saveSession() {
  const left = state.files.left ? state.files.left.path : null;
  const right = state.files.right ? state.files.right.path : null;
  if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(() => { window.api.saveSession({ left, right }); }, 400);
}
// Восстановление сессии (пути из предыдущего запуска).
window.api.onRestoreFiles(async (files) => {
  if (!files || !files.length) return;
  for (let i = 0; i < files.length && i < 2; i++) {
    await loadTextInto(i === 0 ? 'left' : 'right', files[i].text, files[i].path);
  }
  statusMsg('Восстановлена сессия: ' + files.map((f) => f.path).join(', '));
});
window.api.onRestoreFilesError((msg) => { statusMsg('Ошибка: ' + msg); });

// ---------- Экспорт diff в standalone-HTML ----------
// Значения переменных темы (тёмная/светлая) — как в style.css; экспорт
// фиксирует ТЕКУЩУЮ тему (document.documentElement.dataset.theme).
const EXPORT_VARS = {
  dark:  { bg: '#1e1f24', fg: '#d8dae0', muted: '#8b8f9a', border: '#3a3d47', insBg: '#1d4a2b', insFg: '#7ee2a0', delBg: '#552323', delFg: '#f0908c', mvBg: '#1d3a55', mvFg: '#7db8e8', phA: '#2a2c33', phB: '#232429', gutterFg: '#858a93' },
  light: { bg: '#f2f3f6', fg: '#2b2d33', muted: '#6b7078', border: '#d3d6dd', insBg: '#a2e5d7', insFg: '#0d3d38', delBg: '#febeb0', delFg: '#5c271f', mvBg: '#c3d9f2', mvFg: '#1d4e8a', phA: '#e9ebef', phB: '#f3f4f7', gutterFg: '#858a93' },
};

// buildDiffHtml() — standalone-HTML текущего diff: ОБЕ панели с подсветкой.
// Статичный снимок: без apply-кнопок, без класса «current», без бейджей
// перемещений (интерактивных контролов в экспорте нет). Строки берутся из
// computeView() с ТЕКУЩИМИ опциями (те же, что в render()): в row.l.html /
// row.r.html уже готова подсветка (.del/.ins из под-диффа). Таблица
// (гуттер+строка на каждую панель) гарантирует выравнивание строк при
// переносе длинных строк — как синхронизация gutter'а в живом приложении.
function buildDiffHtml() {
  const rows = computeView();
  const t = EXPORT_VARS[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
  const trs = [];
  rows.forEach((row) => {
    trs.push('<tr>'
      + '<td class="gut">' + (row.l ? row.l.n : '') + '</td>'
      + '<td class="ln' + (row.l ? '' : ' ph') + '">' + (row.l ? row.l.html : '&nbsp;') + '</td>'
      + '<td class="gut">' + (row.r ? row.r.n : '') + '</td>'
      + '<td class="ln' + (row.r ? '' : ' ph') + '">' + (row.r ? row.r.html : '&nbsp;') + '</td>'
      + '</tr>');
  });
  // имена для шапки/заголовка — базовые имена выбранных файлов
  const base = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop();
  const leftName = base(L.path.textContent) || 'левая панель';
  const rightName = base(Rt.path.textContent) || 'правая панель';
  const opts = [
    'сравнение: ' + state.diffType,
    state.ignoreCase ? 'без учёта регистра' : null,
    state.ignoreSpace ? 'игнорировать пробелы' : null,
    state.ignoreTrailingWhitespace ? 'игнорировать пробелы в конце строк' : null,
  ].filter(Boolean).join(', ');
  const date = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const mono = "'Cascadia Mono',Consolas,'Courier New',monospace";
  const css = '*{box-sizing:border-box;margin:0;padding:0}'
    + 'body{background:' + t.bg + ';color:' + t.fg + ';font:13px/1.45 "Segoe UI",system-ui,sans-serif;padding:16px}'
    + '.hdr{margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid ' + t.border + '}'
    + '.fname{font-size:14px;font-weight:600}'
    + '.meta{color:' + t.muted + ';font-size:12px;margin-top:4px}'
    + 'table.diff{border-collapse:collapse;table-layout:fixed;width:100%}'
    + 'table.diff td{vertical-align:top;padding:0}'
    + 'td.gut{width:48px;text-align:right;color:' + t.gutterFg + ';font:12px/1.5 ' + mono + ';user-select:none;white-space:nowrap}'
    + 'td.ln{font:13px/1.5 ' + mono + ';white-space:pre-wrap;word-break:break-word;min-height:1.5em}'
    + 'td.ln.ph{background:repeating-linear-gradient(45deg,' + t.phA + ',' + t.phA + ' 4px,' + t.phB + ' 4px,' + t.phB + ' 8px)}'
    + 'td.ln .ins{background:' + t.insBg + ';color:' + t.insFg + ';border-radius:2px}'
    + 'td.ln .del{background:' + t.delBg + ';color:' + t.delFg + ';border-radius:2px}'
    + 'td.ln .mv{background:' + t.mvBg + ';color:' + t.mvFg + ';border-radius:2px}';
  return '<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">'
    + '<title>DiffDesk — ' + esc(leftName) + ' ⟷ ' + esc(rightName) + '</title>'
    + '<style>' + css + '</style></head><body>'
    + '<div class="hdr"><div class="fname">DiffDesk: ' + esc(leftName) + ' ⟷ ' + esc(rightName) + '</div>'
    + '<div class="meta">' + esc(date) + ' · ' + esc(opts) + '</div></div>'
    + '<table class="diff">' + trs.join('') + '</table>'
    + '</body></html>';
}
async function saveFile(side, saveAs) {
  const f = state.files[side];
  try {
    // eol/BOM дескриптора: сохраняем в стиле исходного файла (CRLF
    // остаётся CRLF, BOM возвращается, если был)
    const body = (f && f.bom ? '\uFEFF' : '') + state[side].lines.join(eolJoin(side));
    const target = await window.api.saveFile(f && f.path, body, saveAs || !f);
    if (!target) return;
    state.files[side] = { path: target, dirty: false, eol: (f && f.eol) || 'lf', bom: !!(f && f.bom) };
    // записанное = эталонное: панель чистая
    state[side].savedLines = state[side].lines.slice();
    setPathLabel(sideEls[side].path, target);
    saveSession();   // персистентность: путь панели изменился
    updateDirtyIndicators();
    statusMsg(`Сохранён ${target}`);
  } catch (err) { statusMsg('Ошибка: ' + err.message); }
}

async function pasteFromClipboard(side) {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return;
    await loadTextInto(side, text, '');
    statusMsg('Текст вставлен из буфера');
  } catch (err) { statusMsg('Буфер недоступен: ' + err.message); }
}

// ---------- статус + индикатор работы ----------
let statusTimer = null;
function statusMsg(msg) {
  $('status').textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('status').textContent = 'Готово'; }, 3000);
}

let busyCount = 0;
let busyMsg = 'Работа…';
function setBusy(on, msg) {
  if (on && msg) busyMsg = msg;
  busyCount = Math.max(0, busyCount + (on ? 1 : -1));
  const el = $('busy-indicator');
  if (busyCount > 0) {
    el.querySelector('.busy-text').textContent = busyMsg;
    el.hidden = false;
    document.body.classList.add('busy');
  } else {
    el.hidden = true;
    document.body.classList.remove('busy');
  }
  if (on && msg) statusMsg(msg);
}

// Авто-построчный режим: при большом числе отличий (>600 строк) движок сам
// переключается на построчное сравнение (doRefresh). state.autoLineMode —
// источник истины, но его надо ещё и показывать: бейдж «авто» рядом с
// селектором типа и подсказка в title. Иначе селектор молча показывает
// выбранный (неактуальный) режим, а о переключении говорит лишь временное
// сообщение в статус-баре.
function setAutoLineMode(on) {
  state.autoLineMode = on;
  $('auto-line-badge').hidden = !on;
  $('diff-type').title = on
    ? 'Автоматически: построчный, >600 отличающихся строк'
    : 'Тип сравнения';
}

// ---------- кнопки шапки ----------
$('btn-next').addEventListener('click', () => gotoDiff(+1));
$('btn-prev').addEventListener('click', () => gotoDiff(-1));
// клик по тику миникарты — переход к соответствующему блоку: та же навигация,
// что у ▲▼ (ensureDiffMode + gotoBlock); id блока ищем ПОСЛЕ выхода из режима
// правки, т.к. doRefresh мог пересчитать блоки
$('minimap').addEventListener('click', (e) => {
  const tick = e.target.closest('.mm-tick');
  if (!tick) return;
  const id = Number(tick.dataset.block);
  void ensureDiffMode().then(() => {
    const i = state.blocks.findIndex((b) => b.id === id);
    if (i >= 0) gotoBlock(i);
  });
});
// шапка: «⇒ всё» = принять ЛЕВОЕ во всё (to-right), «⇐ всё» = принять ПРАВОЕ во всё (to-left)
// (id кнопок исторически названы по ЗАТИРАЕМОЙ панели — семантику задаёт сюда передаваемое направление)
$('btn-accept-all-left').addEventListener('click', () => acceptAll('to-right'));
$('btn-accept-all-right').addEventListener('click', () => acceptAll('to-left'));
$('left-accept-all').addEventListener('click', () => acceptAll('to-left'));
$('right-accept-all').addEventListener('click', () => acceptAll('to-right'));
$('btn-swap-text').addEventListener('click', swapText);
$('btn-clear').addEventListener('click', () => {
  histApply(() => {
    setLines('left', ['']); setLines('right', ['']);
    state.files.left = state.files.right = null;
    // панели пусты и файлов нет — «чистое» состояние
    state.left.savedLines = state.left.lines.slice();
    state.right.savedLines = state.right.lines.slice();
    setPathLabel(L.path, '');
    setPathLabel(Rt.path, '');
  });
  saveSession();   // персистентность: пути очищены
  state.cur = -1;
  refreshDiffView();
});
// Экспорт в standalone-HTML через СУЩЕСТВУЮЩИЙ IPC file:save (Save As):
// filePath=null, saveAs=true, defaultName — имя левого файла + _diff.html
$('btn-export-html').addEventListener('click', () => {
  statusMsg('Экспорт в HTML…');
  const html = buildDiffHtml();
  const base = (L.path.textContent || '').split(/[\\/]/).filter(Boolean).pop();
  const defaultName = base ? base.replace(/\.[^.]+$/, '') + '_diff.html' : 'diff.html';
  window.api.saveFile(null, html, true, defaultName)
    .then((target) => { if (target) statusMsg('Экспортирован: ' + target); })
    .catch((err) => statusMsg('Ошибка: ' + err.message));
});
$('btn-swapsides').addEventListener('click', () => {
  // поменять панели местами = поменять СОДЕРЖИМОЕ (swapText: тексты, пути,
  // dirty, diff), а DOM оставить на местах — вставить pane-left после
  // pane-right средствами insertBefore(this===nextSibling) невозможно, а
  // перестановка узлов ломает привязку id->сторона (L/Rt, контекстное меню)
  swapText();
});
$('diff-type').addEventListener('change', (e) => { state.diffType = e.target.value; refreshDiffView(); });
$('opt-ignore-case').addEventListener('change', (e) => { state.ignoreCase = e.target.checked; refreshDiffView(); });
$('opt-ignore-space').addEventListener('change', (e) => { state.ignoreSpace = e.target.checked; refreshDiffView(); });
$('opt-ignore-trailing').addEventListener('change', (e) => { state.ignoreTrailingWhitespace = e.target.checked; refreshDiffView(); });
// «перенос» включён = длинные строки переносятся, ползунка нет;
// выключен = строки показывать целиком, под ними горизонтальный ползунок
const wrapOpt = $('opt-wordwrap');
try {
  if (localStorage.getItem('diffdesk.wordwrap') === 'off') state.wordWrap = false;
} catch { /* приватный режим */ }
wrapOpt.checked = state.wordWrap;
wrapOpt.addEventListener('change', () => {
  state.wordWrap = wrapOpt.checked;
  try { localStorage.setItem('diffdesk.wordwrap', state.wordWrap ? 'on' : 'off'); } catch { /* без сохранения */ }
  updateWordWrap();
});
// «Скрывать одинаковые участки»: сворачивать прогоны ≥ COLLAPSE_THRESHOLD
// одинаковых строк в полосу-маркер (collapseRows — renderer-уровень, engine.js
// не трогаем). Выбор запоминается в localStorage (diffdesk.hideUnchanged),
// по умолчанию ВЫКЛ. Переключение — мгновенный перерендер; при выключении
// вручную развёрнутые секции сбрасываются.
const HIDEUNCHANGED_KEY = 'diffdesk.hideUnchanged';
const hideUnchangedOpt = $('opt-hide-unchanged');
try {
  if (localStorage.getItem(HIDEUNCHANGED_KEY) === 'on') state.hideUnchanged = true;
} catch { /* приватный режим */ }
hideUnchangedOpt.checked = state.hideUnchanged;
hideUnchangedOpt.addEventListener('change', () => {
  state.hideUnchanged = hideUnchangedOpt.checked;
  try { localStorage.setItem(HIDEUNCHANGED_KEY, state.hideUnchanged ? 'on' : 'off'); } catch { /* без сохранения */ }
  if (!state.hideUnchanged) expandedSections.clear();
  refreshDiffView(true);
});

// ---------- раскладка: раздельная (split) / единая (unified) ----------
// Сегмент-контрол «Раздельный | Единый» в секции «Сравнение». Выбор
// запоминается в localStorage (diffdesk.layout), как тема и перенос.
// EDIT-режим остаётся РАЗдельным: в едином потоке textarea нет — правка
// доступна только в split-раскладке. Клик по контролу снимает фокус с
// textarea (blur -> дебаунс-пересчёт доводит панель до diff-слоя), так
// что переключение во время правки корректно завершает ввод.
const LAYOUT_KEY = 'diffdesk.layout';
try {
  const savedLayout = localStorage.getItem(LAYOUT_KEY);
  if (savedLayout === 'split' || savedLayout === 'unified') state.layout = savedLayout;
} catch { /* приватный режим */ }

function applyLayout() {
  const unified = state.layout === 'unified';
  $('pane-left').hidden = unified;
  $('pane-right').hidden = unified;
  $('pane-unified').hidden = !unified;
  $('layout-split').classList.toggle('on', !unified);
  $('layout-unified').classList.toggle('on', unified);
  $('layout-split').setAttribute('aria-pressed', String(!unified));
  $('layout-unified').setAttribute('aria-pressed', String(unified));
}
function setLayout(layout) {
  if (layout !== 'split' && layout !== 'unified') return;
  if (layout === state.layout) return;
  state.layout = layout;
  try { localStorage.setItem(LAYOUT_KEY, layout); } catch { /* без сохранения */ }
  applyLayout();
  refreshDiffView(true);   // перерисовать видимый слой под новую раскладку
}
$('layout-split').addEventListener('click', () => setLayout('split'));
$('layout-unified').addEventListener('click', () => setLayout('unified'));
applyLayout();
// файл, брошенный на единый поток, не привязан к стороне: гасим drag&drop
// (Electron иначе открыл бы файл переходом по file://)
$('pane-unified').addEventListener('dragover', (e) => e.preventDefault());
$('pane-unified').addEventListener('drop', (e) => e.preventDefault());

$('left-open').addEventListener('click', () => openFile('left'));
$('right-open').addEventListener('click', () => openFile('right'));
$('left-save').addEventListener('click', (e) => saveFile('left', e.ctrlKey));
$('right-save').addEventListener('click', (e) => saveFile('right', e.ctrlKey));
$('left-paste').addEventListener('click', () => pasteFromClipboard('left'));
$('right-paste').addEventListener('click', () => pasteFromClipboard('right'));

// ---------- тема: системная / тёмная / светлая ----------
// 'system' (по умолчанию) следует системной теме ОС (prefers-color-scheme);
// фактическая палитра определяется атрибутом data-theme на <html>
// (без атрибута — тёмная, см. style.css). Выбор запоминается в localStorage.
const THEME_KEY = 'diffdesk.theme';
const themeSel = $('theme');
const sysScheme = window.matchMedia('(prefers-color-scheme: light)');
let themePref = 'system';
try {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'system' || saved === 'dark' || saved === 'light') themePref = saved;
} catch { /* приватный режим — оставляем 'system' */ }

function applyTheme() {
  const eff = themePref === 'system' ? (sysScheme.matches ? 'light' : 'dark') : themePref;
  document.documentElement.dataset.theme = eff;
}
themeSel.value = themePref;
applyTheme();
themeSel.addEventListener('change', () => {
  themePref = themeSel.value;
  try { localStorage.setItem(THEME_KEY, themePref); } catch { /* без сохранения */ }
  applyTheme();
});
// переключение темы ОС в режиме «Системная» — применяем сразу, без перезапуска
if (sysScheme.addEventListener) sysScheme.addEventListener('change', applyTheme);
else sysScheme.addListener(applyTheme); // старые Chromium

// ---------- поиск по тексту (Ctrl+F) ----------
// Ищем ПО СТРОКАМ в тексте обеих панелей (без учёта регистра): отмечаем
// строки в обоих режимах (diff-слой и фоновые отметки edit-режима — оба
// перечитывают searchMatches при перерисовке), счётчик в шапке, Enter /
// Shift+Enter — следующее/предыдущее совпадение, Esc — сброс.
let searchQ = '';
let searchMatches = [];   // [{ side, line }] — в порядке: левый файл, затем правый
let searchCur = -1;
let searchCase = false;   // учёт регистра (Aa)
let searchRegex = false;  // регулярные выражения (.*)
let searchInvalid = false; // true — regex не скомпилировался, запрос некорректен
const searchInput = $('search-input');
const searchCountEl = $('search-count');
let searchTimer = null;

// Кэш нижнего регистра панелей для поиска: computeSearchMatches дёргается
// на каждый введённый символ запроса, но toLowerCase не зависит от запроса —
// только от массива строк. state[side].lines при любой правке ЗАМЕНЯЕТСЯ
// целиком (input/undo/apply/свап/загрузка — см. plainGutterCache выше),
// мутации на месте нет — инвалидируем по ссылке, а не вручную.
const lowerLinesCache = { left: null, right: null };
function lowerLines(side) {
  const lines = state[side].lines;
  let c = lowerLinesCache[side];
  if (!c || c.lines !== lines) {
    c = { lines, lower: lines.map((l) => l.toLowerCase()) };
    lowerLinesCache[side] = c;
  }
  return c.lower;
}
function computeSearchMatches(q, caseSensitive, useRegex) {
  const m = [];
  if (useRegex) {
    // regex-режим: работаем по ИСХОДНЫМ строкам — регистр обрабатывает
    // флаг regex, кэш нижнего регистра не нужен. Флаг g НЕ ставим: тогда
    // test() без состояния (lastIndex не накапливается между строками).
    let re;
    try { re = new RegExp(q, caseSensitive ? '' : 'i'); }
    catch { return { matches: [], invalid: true }; }
    for (const side of ['left', 'right']) {
      state[side].lines.forEach((l, i) => {
        if (re.test(l)) m.push({ side, line: i });
      });
    }
  } else {
    // substring-режим: кэш нижнего регистра (lowerLines) работает только в
    // case-insensitive; в case-sensitive ищем по исходным строкам.
    const needle = caseSensitive ? q : q.toLowerCase();
    for (const side of ['left', 'right']) {
      const lines = caseSensitive ? state[side].lines : lowerLines(side);
      lines.forEach((l, i) => {
        if (l.includes(needle)) m.push({ side, line: i });
      });
    }
  }
  return { matches: m, invalid: false };
}
function refreshSearchState() {
  if (!searchQ) return;
  // текст мог измениться с момента последнего ввода запроса — пересчитываем
  const r = computeSearchMatches(searchQ, searchCase, searchRegex);
  searchMatches = r.matches;
  searchInvalid = r.invalid;
  if (searchCur >= searchMatches.length) searchCur = searchMatches.length ? searchMatches.length - 1 : -1;
  updateSearchCount();
}
function markSearchLines() {
  refreshSearchState();
  // единый поток: отметки по data-l/data-r строк потока (eq-строка несёт
  // номера обеих сторон — поиск ищет по строкам каждой панели отдельно)
  if (state.layout === 'unified') { markSearchUnified(); return; }
  // сброс старых отметок в обеих панелях
  for (const els of [L, Rt]) {
    els.view.querySelectorAll('.line.search-hit, .line.search-current').forEach((e) => e.classList.remove('search-hit', 'search-current'));
  }
  if (!searchMatches.length) return;
  const cur = searchCur >= 0 ? searchMatches[searchCur] : null;
  // номера совпавших строк по сторонам (searchMatches строится левой
  // стороной целиком, затем правой — плоский индекс несовпадет с li)
  const bySide = new Map();
  for (const mt of searchMatches) {
    if (!bySide.has(mt.side)) bySide.set(mt.side, new Set());
    bySide.get(mt.side).add(mt.line);
  }
  for (const side of ['left', 'right']) {
    const set = bySide.get(side);
    if (!set) continue;
    const els = sideEls[side];
    let li = 0;
    for (const child of els.view.children) {
      if (child.classList.contains('ph')) continue;   // заглушка = не строка
      if (set.has(li)) {
        child.classList.add('search-hit');
        if (cur && cur.side === side && cur.line === li) child.classList.add('search-current');
      }
      li++;
    }
  }
}
function markSearchUnified() {
  U.view.querySelectorAll('.line.search-hit, .line.search-current').forEach((e) => {
    e.classList.remove('search-hit', 'search-current');
  });
  if (!searchMatches.length) return;
  const cur = searchCur >= 0 ? searchMatches[searchCur] : null;
  const bySide = new Map();
  for (const mt of searchMatches) {
    if (!bySide.has(mt.side)) bySide.set(mt.side, new Set());
    bySide.get(mt.side).add(mt.line);
  }
  for (const child of U.view.children) {
    if (child.dataset.l !== undefined && bySide.has('left') && bySide.get('left').has(+child.dataset.l)) {
      child.classList.add('search-hit');
      if (cur && cur.side === 'left' && cur.line === +child.dataset.l) child.classList.add('search-current');
    }
    if (child.dataset.r !== undefined && bySide.has('right') && bySide.get('right').has(+child.dataset.r)) {
      child.classList.add('search-hit');
      if (cur && cur.side === 'right' && cur.line === +child.dataset.r) child.classList.add('search-current');
    }
  }
}
function updateSearchCount() {
  const n = searchMatches.length;
  if (searchQ) {
    searchCountEl.hidden = false;
    if (searchInvalid) {
      searchCountEl.textContent = 'некорр. regex';
    } else {
      searchCountEl.textContent = n ? (searchCur >= 0 ? `${searchCur + 1}/${n}` : `${n}`) : '0';
    }
  } else {
    searchCountEl.hidden = true;
    searchCountEl.textContent = '';
  }
}
function scrollToLogicalLine(side, line) {
  if (state.layout === 'unified') {
    const attr = side === 'left' ? 'data-l' : 'data-r';
    const el = U.view.querySelector(`.line[${attr}="${line}"]`);
    if (!el) return;
    U.view.scrollTop = Math.max(0, el.offsetTop - U.view.clientHeight / 2);
    return;
  }
  const els = sideEls[side];
  let li = 0;
  for (const child of els.view.children) {
    if (!child.classList.contains('ph') && li === line) {
      const top = child.offsetTop - els.view.clientHeight / 2;
      syncScroll(Math.max(0, top));
      return;
    }
    if (!child.classList.contains('ph')) li++;
  }
}
function gotoSearchMatch(delta) {
  if (!searchMatches.length) { statusMsg('Ничего не найдено'); return; }
  searchCur = (searchCur + delta + searchMatches.length) % searchMatches.length;
  updateSearchCount();
  markSearchLines();
  const mt = searchMatches[searchCur];
  scrollToLogicalLine(mt.side, mt.line);
}
function clearSearch() {
  searchInput.value = '';
  searchQ = '';
  searchMatches = [];
  searchCur = -1;
  updateSearchCount();
  refreshSearchView();
}
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchQ = searchInput.value;
    const r = computeSearchMatches(searchQ, searchCase, searchRegex);
    searchMatches = r.matches;
    searchInvalid = r.invalid;
    searchCur = -1;
    updateSearchCount();
    refreshSearchView();
  }, 200);
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); gotoSearchMatch(e.shiftKey ? -1 : +1); }
  else if (e.key === 'Escape') { clearSearch(); searchInput.blur(); }
});
// переключатели «Учёт регистра (Aa)» / «Регулярные выражения (.)»:
// мгновенный перезапуск поиска БЕЗ дебаунса (как input-слушатель, но сразу):
// пересчёт searchMatches/searchInvalid + счётчик + отметки строк.
const searchCaseBtn = $('search-case');
const searchRegexBtn = $('search-regex');
function rerunSearch() {
  const r = computeSearchMatches(searchQ, searchCase, searchRegex);
  searchMatches = r.matches;
  searchInvalid = r.invalid;
  searchCur = -1;
  updateSearchCount();
  refreshSearchView();
}
// Поиск + свёртка: при непустом запросе collapseRows свёртку пропускает (попадание
// не должно теряться в свёрнутом прогоне — полный рендер). Но в DOM могут остаться
// маркеры от предыдущего рендера — перерисовываем diff-слой, чтобы markSearchLines
// считал реальные строки. При выключенной свёртке — прежнее поведение.
function refreshSearchView() {
  if (state.hideUnchanged) { refreshDiffView(true); return; }
  markSearchLines();
}
searchCaseBtn.addEventListener('click', () => {
  searchCase = !searchCase;
  searchCaseBtn.setAttribute('aria-pressed', String(searchCase));
  searchCaseBtn.classList.toggle('on', searchCase);
  rerunSearch();
});
searchRegexBtn.addEventListener('click', () => {
  searchRegex = !searchRegex;
  searchRegexBtn.setAttribute('aria-pressed', String(searchRegex));
  searchRegexBtn.classList.toggle('on', searchRegex);
  // подсказка в поле при включении/выключении regex
  searchInput.placeholder = searchRegex ? 'Regex… (Ctrl+F)' : 'Поиск… (Ctrl+F)';
  rerunSearch();
});

// ---------- размер шрифта (Ctrl+= / Ctrl+- / Ctrl+0) ----------
// Зумим только слои с моноширинным 13px (textarea, diffview, gutter,
// mirror-слой нумерации), не трогая UI-шрифты. Габариты ячеек нумерации —
// 1.5em, т.е. следуют за font-size сами; LINE_H/scrollSync пересчитываются
// из computed lineHeight. Размер запоминается в localStorage.
const BASE_FONT = 13;
let fontScale = 1;
try {
  const fs = parseFloat(localStorage.getItem('diffdesk.fontscale'));
  if (fs >= 0.7 && fs <= 2.5) fontScale = fs;
} catch { /* приватный режим */ }
function applyFontZoom() {
  const px = (BASE_FONT * fontScale) + 'px';
  L.input.style.fontSize = px; Rt.input.style.fontSize = px;
  L.view.style.fontSize = px; Rt.view.style.fontSize = px; U.view.style.fontSize = px;
  L.gutter.style.fontSize = px; Rt.gutter.style.fontSize = px; U.gutter.style.fontSize = px;
  if (mirrorEl) mirrorEl.style.fontSize = px;
}
function zoomFont(delta) {
  fontScale = Math.min(2.5, Math.max(0.7, Math.round((fontScale + delta) * 100) / 100));
  try { localStorage.setItem('diffdesk.fontscale', String(fontScale)); } catch { /* без сохранения */ }
  applyFontZoom();
  updateWordWrap();   // пересчёт переносов/ширин/нумерации на новом размере
  statusMsg(`Размер шрифта: ${Math.round(fontScale * 100)}%`);
}
applyFontZoom();

// ---------- горячие клавиши ----------
document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  const alt = e.altKey;
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openFile(document.activeElement === Rt.input ? 'right' : 'left'); }
  else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteFromClipboard(document.activeElement === Rt.input ? 'right' : 'left'); }
  else if (ctrl && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(document.activeElement === Rt.input ? 'right' : 'left', true); } // «Сохранить как»
  else if (ctrl && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(document.activeElement === Rt.input ? 'right' : 'left', false); }
  else if (alt && e.key === 'ArrowDown') { e.preventDefault(); gotoDiff(+1); }
  else if (alt && e.key === 'ArrowUp') { e.preventDefault(); gotoDiff(-1); }
  else if (alt && e.key === 'ArrowRight') { e.preventDefault(); if (state.cur >= 0 && state.blocks[state.cur]) acceptBlock(state.blocks[state.cur].id, 'to-right'); }
  else if (alt && e.key === 'ArrowLeft') { e.preventDefault(); if (state.cur >= 0 && state.blocks[state.cur]) acceptBlock(state.blocks[state.cur].id, 'to-left'); }
  else if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); searchInput.focus(); searchInput.select(); }
  else if (ctrl && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomFont(0.1); }
  else if (ctrl && e.key === '-') { e.preventDefault(); zoomFont(-0.1); }
  else if (ctrl && e.key === '0') { e.preventDefault(); fontScale = 1; try { localStorage.setItem('diffdesk.fontscale', '1'); } catch { /* без сохранения */ } applyFontZoom(); updateWordWrap(); statusMsg('Размер шрифта: 100%'); }
  else if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); appUndo(); }
  else if (ctrl && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) { e.preventDefault(); appRedo(); }
});

// drag&drop файлов на панель: пунктирная подсветка цели, пока файл
// надвинули (dragenter/dragleave считаются парно — внутри панели
// входы/выходы по дочерним узлам гасят подсветку раньше времени)
[['left', $('pane-left')], ['right', $('pane-right')]].forEach(([side, el]) => {
  let dragDepth = 0;
  const setDrop = (on) => el.classList.toggle('drop-target', on);
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    setDrop(true);
  });
  el.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) setDrop(false);
  });
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    setDrop(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { statusMsg('Файл больше 10 МБ'); return; }
    const text = await f.text();
    await loadTextInto(side, text, f.path);
    statusMsg(`Загружен ${f.name}`);
  });
});

// ---------- контекстное меню панелей ----------
// правый клик в любой области панели (редактор или diff) -> нативное меню Electron
[['left', $('pane-left')], ['right', $('pane-right')]].forEach(([side, el]) => {
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const ta = sideEls[side].input;
    const focusedTa = document.activeElement === ta ? ta : null;
    const selLen = focusedTa ? focusedTa.selectionEnd - focusedTa.selectionStart
                             : (window.getSelection() || {}).toString?.().length || 0;
    window.api.showContextMenu({
      side,
      editable: !!focusedTa,
      hasSelection: selLen > 0,
    });
  });
});

function menuClipboardWrite(text) {
  if (typeof navigator.clipboard?.writeText === 'function') {
    navigator.clipboard.writeText(text).catch(() => {});
  }
}

window.api.onMenuAction(async (action, side) => {
  const ta = sideEls[side].input;
  switch (action) {
    case 'undo': appUndo(); break;
    case 'redo': appRedo(); break;
    case 'cut':
    case 'copy': {
      let text;
      if (document.activeElement === ta && ta.selectionEnd > ta.selectionStart) {
        text = ta.value.slice(ta.selectionStart, ta.selectionEnd);
        if (action === 'cut') {
          document.execCommand('cut'); // через нативный cut — сохраняет undo
          onInput(side);
        }
      } else {
        // без выделения: копируем/вырезаем всю панель
        text = ta.value;
        if (action === 'cut') {
          ta.focus();
          ta.select();
          document.execCommand('cut');
          onInput(side);
        }
      }
      menuClipboardWrite(text);
      statusMsg(action === 'cut' ? 'Вырезано в буфер' : 'Скопировано в буфер');
      break;
    }
    case 'paste': {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) return;
        ta.focus(); // переключит панель в режим редактирования
        const ok = document.execCommand('insertText', false, normalizeNewlines(text));
        if (!ok) {
          ta.value = normalizeNewlines(ta.value + text);
          onInput(side);
        }
        // input мог не сработать через execCommand в unfocused-состоянии — обновим явно
        state[side].lines = normalizeNewlines(ta.value).split('\n');
        state.cur = -1;
        refreshDiffView();
      } catch (err) { statusMsg('Буфер недоступен: ' + err.message); }
      break;
    }
    case 'select-all': {
      ta.focus();
      ta.select();
      statusMsg('Текст выделен');
      break;
    }
    case 'open': await openFile(side); break;
    case 'save': await saveFile(side, false); break;
    case 'save-as': await saveFile(side, true); break;
    case 'clear': {
      setLines(side, ['']);
      state.files[side] = null;
      state[side].savedLines = state[side].lines.slice();
      setPathLabel(sideEls[side].path, '');
      saveSession();   // персистентность: путь панели очищен
      state.cur = -1;
      refreshDiffView();
      updateDirtyIndicators();
      statusMsg(side === 'left' ? 'Левая панель очищена' : 'Правая панель очищена');
      break;
    }
  }
});

// ---------- старт ----------
// снять возможные инлайн-ширины слоёв из прошлой раскладки (фантом
// горизонтального переполнения в узком окне — баг со скриншота);
// edit-слой всё равно пересчитает их в первом renderEditMarks
for (const els of [L, Rt]) { els.view.style.width = ''; els.input.style.width = ''; }
// восстановить горизонтальный режим из прошлой сессии (класс — молча,
// без перерендера: стартовый refreshDiffView всё сам переложит)
if (!state.wordWrap) {
  L.input.closest('.edit-wrap').classList.add('hnowrap');
  Rt.input.closest('.edit-wrap').classList.add('hnowrap');
  $('unified-wrap').classList.add('hnowrap');
}
updateDirtyIndicators();
refreshDiffView();
