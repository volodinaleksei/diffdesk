'use strict';
// Тестовый харнесс DiffDesk. Подключается из main.js только при DIFFDESK_SHOT=1
// (в собранном приложении каталога tests/ нет). Запуск сценариев:
//   DIFFDESK_SHOT=1 [DIFFDESK_DEMO=1|DIFFDESK_BIG=1|DIFFDESK_NOPASTE=1|
//                    DIFFDESK_PASTETWICE=1|DIFFDESK_NEWLINES=1] npm start
// По завершении делает скриншот в tmp и выходит.
const { app } = require('electron');
const fs = require('fs/promises');
const path = require('path');

function attach(win) {
  win.webContents.once('did-finish-load', async () => {
    await new Promise((r) => setTimeout(r, 1500));
    if (process.env.DIFFDESK_DEMO) {
      await win.webContents.executeJavaScript(`
        document.getElementById('left-input').value =
          'header line one\\n<module moduleId=\\"WS Sort\\">\\n  <shortdesc>Пересортировка данных</shortdesc>\\n</module>\\nmiddle alpha\\nmiddle beta\\nmiddle gamma\\nfooter line';
        document.getElementById('right-input').value =
          'header line one\\nmiddle alpha\\nmiddle beta\\nmiddle gamma\\n<module moduleId=\\"WS Sort\\">\\n  <shortdesc>Пересортировка данных и кубов</shortdesc>\\n</module>\\nfooter line';
        document.getElementById('left-input').dispatchEvent(new Event('input'));
        document.getElementById('right-input').dispatchEvent(new Event('input'));
        document.getElementById('left-input').blur();
        document.getElementById('right-input').blur();
        document.querySelector('#btn-next').click();
      `);
      await new Promise((r) => setTimeout(r, 600));   // дождаться async-рендера после blur/gotoDiff
      const applyResult = await win.webContents.executeJavaScript(`
          // применяем блок 0 справа налево и проверяем результат
          (() => {
          var btn = document.querySelector('#right-view .apply-btn[data-act="to-left"][data-block="1"]');
          if (!btn) return 'NO_BUTTON ' + JSON.stringify({btns: document.querySelectorAll('.apply-btn').length, counter: document.getElementById('diff-counter').textContent, diffmode: document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode')});
          btn.click();
          return JSON.stringify({
            leftVal: document.getElementById('left-input').value,
            rightVal: document.getElementById('right-input').value,
          });
        })();
      `);
      console.log('APPLY_TEST:', applyResult);
      await new Promise((r) => setTimeout(r, 500));
    }
    if (process.env.DIFFDESK_BIG) {
      const bigResult = await win.webContents.executeJavaScript(`
        (() => {
          const N = 1120;
          const mk = () => {
            const lines = [];
            for (let i = 0; i < N; i++) {
              if (i % 7 === 0) lines.push('<module outOfLoop="false" moduleID="WS' + i + '" GSLextID="WS Sort' + i + '" CyrillicID="Сортировка ' + i + '">');
              else if (i % 7 === 1) lines.push('    <shortdesc>Пересортировка данных и создание новых кубов формата WZ ' + i + '</shortdesc>');
              else if (i % 7 === 6) lines.push('</module>');
              else lines.push('    <step order="' + i + '">pipeline step description number ' + i + ' with some more words</step>');
            }
            return lines;
          };
          const leftLines = mk();
          const rightLines = leftLines.slice();
          const moved = rightLines.splice(100, 30);
          rightLines.splice(900, 0, ...moved);
          for (let i = 0; i < rightLines.length; i++) if (i % 2 === 1) rightLines[i] = rightLines[i] + ' <!-- v2 -->';
          const t0 = performance.now();
          const li = document.getElementById('left-input');
          const ri = document.getElementById('right-input');
          li.value = leftLines.join('\\n');
          ri.value = rightLines.join('\\n');
          li.dispatchEvent(new Event('input'));
          ri.dispatchEvent(new Event('input'));
          li.blur(); ri.blur();
          return { left: leftLines.length, right: rightLines.length, t0 };
        })();
      `);
      // подождать дебаунс (250мс) + пересчёт
      await new Promise((r) => setTimeout(r, 1200));
      const st = await win.webContents.executeJavaScript(`JSON.stringify({
        counter: document.getElementById('diff-counter').textContent,
        busy: !document.getElementById('busy-indicator').hidden,
        status: document.getElementById('status').textContent,
        renderedLines: document.querySelectorAll('#left-view .line').length,
        autoLineMode: state.autoLineMode,
        autoBadgeVisible: !document.getElementById('auto-line-badge').hidden,
        autoBadgeRect: (() => { const r = document.getElementById('auto-line-badge').getBoundingClientRect(); const d = getComputedStyle(document.getElementById('auto-line-badge')).display; return { w: Math.round(r.width), h: Math.round(r.height), display: d }; })(),
      })`);
      console.log('BIG_TEST:', JSON.stringify({ inputLines: bigResult.left }), st);
    }
    if (process.env.DIFFDESK_NOPASTE) {
      // пользователь вставил текст, НЕ убрав фокус из textarea:
      // затем нажал «Предыдущее отличие» — должен появиться diff
      await win.webContents.executeJavaScript(`
        (() => {
          const N = 1000;
          const A = [], B = [];
          for (let i = 0; i < N; i++) { A.push('line ' + i + ' одинаковое содержимое файла'); B.push(i % 50 === 7 ? 'line ' + i + ' ИЗМЕНЕНО' : 'line ' + i + ' одинаковое содержимое файла'); }
          const li = document.getElementById('left-input');
          const ri = document.getElementById('right-input');
          li.value = A.join('\\n'); ri.value = B.join('\\n');
          li.dispatchEvent(new Event('input'));
          ri.dispatchEvent(new Event('input'));
          li.focus();   // фокус В textarea, как при реальной вставке — и не снимаем
          return true;
        })();
      `);
      await new Promise((r) => setTimeout(r, 400));       // дебаунс
      const mid = await win.webContents.executeJavaScript(`JSON.stringify({
        counter: document.getElementById('diff-counter').textContent,
        diffmode: document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode'),
      })`);
      console.log('NOPASTE_TEST before-nav:', mid);
      await win.webContents.executeJavaScript(`document.getElementById('btn-prev').click(); true;`);
      await new Promise((r) => setTimeout(r, 900));
      const post = await win.webContents.executeJavaScript(`JSON.stringify({
        counter: document.getElementById('diff-counter').textContent,
        diffmode: document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode'),
        highlighted: document.querySelectorAll('.diffview .current').length,
      })`);
      console.log('NOPASTE_TEST after-nav:', post);
    }
    if (process.env.DIFFDESK_PASTETWICE) {
      // сценарий пользователя: вставили в левое (автoblur -> diff),
      // затем кликаем в правую панель и пробуем вставить туда
      const st = await win.webContents.executeJavaScript(`
        (async () => {
          const mk = (n, tag) => Array.from({length: n}, (_, i) => tag + ' line ' + i + ' содержимое').join('\\n');
          const li = document.getElementById('left-input');
          const ri = document.getElementById('right-input');
          // 1) вставка в левое через API-путь наподобие Ctrl+V: value + paste-событие
          li.value = mk(800, 'LEFT');
          li.dispatchEvent(new Event('input'));
          li.dispatchEvent(new Event('paste'));   // наш paste-хэндлер сделает blur+diff
          await new Promise(r => setTimeout(r, 300));
          const afterLeft = { leftDiff: document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode') };
          // 2) клик по правой панели (клик по diffview-заглушке) -> фокус должен перейти в textarea
          const rv = document.getElementById('right-view').closest('.edit-wrap');
          rv.querySelector('.diffview').dispatchEvent(new MouseEvent('click', { bubbles: true }));
          await new Promise(r => setTimeout(r, 50));
          const focusAfterClick = document.activeElement === ri;
          // 3) вставка в правую
          ri.value = mk(800, 'RIGHT');
          ri.dispatchEvent(new Event('input'));
          ri.dispatchEvent(new Event('paste'));
          await new Promise(r => setTimeout(r, 300));
          return JSON.stringify({
            ...afterLeft, focusAfterClick,
            activeIsRightInput: document.activeElement === ri,
            counter: document.getElementById('diff-counter').textContent,
            leftLen: li.value.length, rightLen: ri.value.length,
          });
        })()
      `);
      console.log('PASTETWICE_TEST:', st);
    }
    if (process.env.DIFFDESK_NEWLINES) {
      const st = await win.webContents.executeJavaScript(`
        (async () => {
          const mk = (sep) => Array.from({length: 50}, (_, i) => 'row ' + i).join(sep);
          const li = document.getElementById('left-input');
          const results = {};
          for (const [name, sep] of [['CRLF', '\\r\\n'], ['LFCR', '\\n\\r'], ['CR', '\\r']]) {
            li.value = '';
            li.focus();
            const dt = new DataTransfer();
            dt.setData('text/plain', mk(sep));
            const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
            li.dispatchEvent(ev);
            await new Promise(r => setTimeout(r, 100));
            results[name] = {
              hasCR: li.value.includes('\\r'),
              lines: li.value.split('\\n').length,
              blankLines: li.value.split('\\n').filter(s => s === '').length,
            };
          }
          return JSON.stringify(results);
        })()
      `);
      console.log('NEWLINES_TEST:', st);
    }
    if (process.env.DIFFDESK_UNDO) {
      // Ctrl+Z / Ctrl+Y: печать пачкой -> принять блок -> undo x2 -> redo
      const st = await win.webContents.executeJavaScript(`
        (async () => {
          const li = document.getElementById('left-input');
          const ri = document.getElementById('right-input');
          const res = {};
          // 1) напечатали в левую (3 ввода подряд = один шаг истории)
          li.focus();
          li.value = 'aa\\nbb'; li.dispatchEvent(new Event('input'));
          li.value = 'aa\\nbb\\ncc'; li.dispatchEvent(new Event('input'));
          li.value = 'aa\\nbb\\ncc\\ndd'; li.dispatchEvent(new Event('input'));
          await new Promise(r => setTimeout(r, 50));
          res.histLenAfterTyping = hist.stack.length;  // 1 снимок печати поверх init
          li.blur(); ri.blur();
          // 2) правая: другой текст -> diff; применяем блок то-left (правое в левое)
          ri.value = 'aa\\nBX\\ncc\\ndd\\nextra'; ri.dispatchEvent(new Event('input')); ri.blur();
          await new Promise(r => setTimeout(r, 600));
          document.getElementById('btn-next').click();
          await new Promise(r => setTimeout(r, 300));
          const btn = document.querySelector('#left-view .apply-btn[data-act="to-left"][data-block="0"]')
                   || document.querySelector('.apply-btn[data-act="to-left"][data-block="0"]');
          if (!btn) return JSON.stringify({ error: 'NO_BUTTON' });
          const beforeApply = li.value;
          const histBeforeApply = hist.stack.length;
          btn.click();
          await new Promise(r => setTimeout(r, 400));
          res.appliedChanged = li.value !== beforeApply;
          // 3) undo -> левая вернулась к до применения? (undo откатывает на снимок до acceptBlock,
          //    но acceptAll/печать правого... печата правой была до применения — undo1 = до правого текста?
          //    последовательность step'ов: init, печать-лево, печать-право, acceptBlock)
          appUndo(); res.afterUndo1L = li.value.replace(/\\n/g, '|'); res.pos1 = hist.pos;
          appUndo(); res.afterUndo2L = li.value.replace(/\\n/g, '|'); res.pos2 = hist.pos;
          appRedo(); res.afterRedoL = li.value.replace(/\\n/g, '|'); res.pos3 = hist.pos;
          res.histLen = hist.stack.length;
          return JSON.stringify(res);
        })()
      `);
      console.log('UNDO_TEST:', st);
    }
    if (process.env.DIFFDESK_SWAPLAYOUT) {
      // кнопка «Поменять панели местами» (btn-swapsides): должна менять
      // содержимое панелей (тексты+пути+дифф), DOM остаётся на местах
      const st = await win.webContents.executeJavaScript(`
        (async () => {
          const mk = (n, t) => Array.from({length: n}, (_, i) => t + ' line ' + i).join('\\n');
          const li = document.getElementById('left-input');
          const ri = document.getElementById('right-input');
          li.value = mk(5, 'AAA'); li.dispatchEvent(new Event('input'));
          ri.value = mk(5, 'BBB'); ri.dispatchEvent(new Event('input'));
          li.blur(); ri.blur();
          await new Promise(r => setTimeout(r, 600));
          const before = { l: li.value.slice(0, 5), r: ri.value.slice(0, 5) };
          // пути через loadTextInto (object {path,dirty}) — регрессия [object Object]
          await loadTextInto('left', 'from file X\\nx2\\nx3', 'C:\\\\temp\\\\file1.txt');
          await loadTextInto('right', 'from file Y\\ny2\\ny3', 'C:\\\\temp\\\\file2.txt');
          await new Promise(r => setTimeout(r, 600));
          const pathsBefore = {
            l: document.getElementById('left-path').textContent,
            r: document.getElementById('right-path').textContent,
          };
          document.getElementById('btn-swapsides').click();
          await new Promise(r => setTimeout(r, 700));
          return JSON.stringify({
            before, pathsBefore,
            after: { l: li.value.slice(0, 5), r: ri.value.slice(0, 5) },
            pathsAfter: {
              l: document.getElementById('left-path').textContent,
              r: document.getElementById('right-path').textContent,
            },
            swapped: li.value.startsWith('from file Y') && ri.value.startsWith('from file X'),
            pathsOk: document.getElementById('left-path').textContent.includes('file2')
              && !document.getElementById('left-path').textContent.includes('Object'),
            counter: document.getElementById('diff-counter').textContent,
          });
        })()
      `);
      console.log('SWAPLAYOUT_TEST:', st);
    }
    if (process.env.DIFFDESK_SCROLL) {
      // баг-репорт пользователя: навигация по отличиям + прокрутка колесом ->
      // строки накладываются. Грузим реальные файлы, идём к отличию, крутим,
      // снимаем геометрию слоёв + скриншот.
      const f1 = await fs.readFile(process.env.DIFFDESK_F1, 'utf8');
      const f2 = await fs.readFile(process.env.DIFFDESK_F2, 'utf8');
      for (const [id, text] of [['left-input', f1], ['right-input', f2]]) {
        await win.webContents.executeJavaScript(`
          (() => { const ta = document.getElementById(${JSON.stringify(id)});
            ta.value = ${JSON.stringify(text)};
            ta.dispatchEvent(new Event('input')); ta.blur(); return true; })()
        `);
      }
      await new Promise((r) => setTimeout(r, 1200));       // пересчёт diff
      // 7 переходов «следующее отличие» как у пользователя
      for (let i = 0; i < 7; i++) {
        await win.webContents.executeJavaScript(`document.getElementById('btn-next').click(); true;`);
        await new Promise((r) => setTimeout(r, 120));
      }
      await new Promise((r) => setTimeout(r, 400));
      // эмуляция колеса: diffview прокручивается реальным scrollTop
      const geo1 = await win.webContents.executeJavaScript(`
        (() => {
          const lv = document.getElementById('left-view'), rv = document.getElementById('right-view');
          lv.scrollTop = 430; rv.scrollTop = 430;
          return 'mid-scroll set';
        })()
      `);
      await new Promise((r) => setTimeout(r, 300));
      const geo = await win.webContents.executeJavaScript(`JSON.stringify((() => {
        const q = (s) => document.querySelector(s);
        const rect = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height), el.scrollTop|0, el.scrollHeight|0]; };
        const lineTops = (viewSel, n) => Array.from(document.querySelectorAll(viewSel + ' .line')).slice(14, 24).map((l, i) => [14+i, Math.round(l.getBoundingClientRect().top)]).map(x => x.join(':'));
        return {
          wrapL: rect(q('#left-input').closest('.edit-wrap')),
          wrapR: rect(q('#right-input').closest('.edit-wrap')),
          viewL: rect(q('#left-view')), viewR: rect(q('#right-view')),
          gutL: rect(q('#left-gutter')), gutR: rect(q('#right-gutter')),
          taL: rect(q('#left-input')), taR: rect(q('#right-input')),
          diffmodeL: q('#left-view').closest('.edit-wrap').classList.contains('diffmode'),
          diffmodeR: q('#right-view').closest('.edit-wrap').classList.contains('diffmode'),
          lineTopsL: lineTops('#left-view'),
          gutterLinesL: q('#left-gutter').textContent.split('\\n').slice(14, 24).join(','),
        };
      })())`);
      console.log('SCROLL_GEO1:', geo1);
      console.log('SCROLL_GEO:', geo);
      const img2 = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-scroll-shot.png'), img2.toPNG());
      console.log('SCROLL_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_LOADSCROLL) {
      // баг: при загрузке файла пользователь листает панель вниз — нумерация
      // пропадает, прокрутка возвращается на начало. Механизм: скролл живёт
      // в одном слое (.edit-wrap в edit-режиме, diffview в diff-режиме),
      // а async-пересчёт diff переключает слой / перетирает innerHTML —
      // позиция теряется. Скролл пишем напрямую (wheel-события headless
      // не работают), слой-переключение — реальным кодом приложения.
      await win.webContents.executeJavaScript(`
        (() => {
          const mk = (n) => Array.from({length: n}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(6)).join('\\n');
          return loadTextInto('left', mk(600), 'C:\\\\tmp\\\\a.txt');
        })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      await win.webContents.executeJavaScript(`
        (() => {
          const mk = (n) => Array.from({length: n}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(6)).join('\\n');
          return loadTextInto('right', mk(600), 'C:\\\\tmp\\\\b.txt');
        })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      // пользователь кликнул в левую панель (edit-режим) и отскроллил вниз
      const s1 = await win.webContents.executeJavaScript(`
        (() => {
          const li = document.getElementById('left-input');
          li.focus();                          // -> edit-режим
          const wrap = li.closest('.edit-wrap');
          wrap.scrollTop = 2400;               // пользователь листает вниз
          return JSON.stringify({
            diffmode: wrap.classList.contains('diffmode'),
            wrap: Math.round(wrap.scrollTop),
            gut: Math.round(document.getElementById('left-gutter').scrollTop),
          });
        })()
      `);
      console.log('LOADSCROLL editeditscroll:', s1);
      // blur -> refreshDiffView -> переключение в diff-режим
      await win.webContents.executeJavaScript(`document.getElementById('left-input').blur(); true;`);
      await new Promise((r) => setTimeout(r, 700));
      const s2 = await win.webContents.executeJavaScript(`JSON.stringify({
        diffmode: document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode'),
        vw: Math.round(document.getElementById('left-view').scrollTop),
        wrap: Math.round(document.getElementById('left-view').closest('.edit-wrap').scrollTop),
        gut: Math.round(document.getElementById('left-gutter').scrollTop),
      })`);
      console.log('LOADSCROLL afterBlur:', s2);
      // второй путь: diff-режим, скролл вниз -> пересчёт от загрузки справа.
      // После смены режима reassertScroll(~500мс) на каждом кадре переутверждает
      // lastScrollY, поэтому фиксированные 100мс ненадёжны: на медленном раннере
      // позиция откатывалась к прежним 2400. Ждём, пока scrollTop=3000 устоится.
      await win.webContents.executeJavaScript(`document.getElementById('left-view').scrollTop = 3000; true;`);
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 50));
        const v = await win.webContents.executeJavaScript(`Math.round(document.getElementById('left-view').scrollTop)`);
        if (v >= 2995) break;                              // устоялось
        await win.webContents.executeJavaScript(`document.getElementById('left-view').scrollTop = 3000; true;`);
      }
      await win.webContents.executeJavaScript(`
        (() => {
          const mk = (n) => Array.from({length: n}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(6) + (i % 40 === 7 ? ' X' : '')).join('\\n');
          return loadTextInto('right', mk(600), 'C:\\\\tmp\\\\c.txt');
        })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      const s3 = await win.webContents.executeJavaScript(`JSON.stringify({
        vw: Math.round(document.getElementById('left-view').scrollTop),
        gut: Math.round(document.getElementById('left-gutter').scrollTop),
      })`);
      console.log('LOADSCROLL afterReload:', s3);
      const pass = (() => {
        try {
          const a = JSON.parse(s1), b = JSON.parse(s2), c = JSON.parse(s3);
          return b.vw >= a.wrap - 5 && b.gut >= a.wrap - 5 && c.vw >= 2995 && c.gut >= 2995;
        } catch (e) { return false; }
      })();
      console.log('LOADSCROLL PASS:', pass);
      const img3 = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-loadscroll-shot.png'), img3.toPNG());
      console.log('LOADSCROLL_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_APPLYCLICK) {
      // баг: открыли два файла, перенесли строку из левого в правый (⇒),
      // кликнули в левую панель -> панели листаются НЕЗАВИСИМО, нумерация
      // слева пропала. Дамп состояний слоёв после каждого шага.
      const stQ = `(JSON.stringify((() => {
        const lv = document.getElementById('left-view'), rv = document.getElementById('right-view');
        const lw = lv.closest('.edit-wrap'), rw = rv.closest('.edit-wrap');
        const lg = document.getElementById('left-gutter'), rg = document.getElementById('right-gutter');
        const lit = document.getElementById('left-input'), rit = document.getElementById('right-input');
        return {
          lmode: lw.classList.contains('diffmode') ? 'diff' : 'edit',
          rmode: rw.classList.contains('diffmode') ? 'diff' : 'edit',
          lwrap: Math.round(lw.scrollTop), lview: Math.round(lv.scrollTop), lgut: Math.round(lg.scrollTop),
          rwrap: Math.round(rw.scrollTop), rview: Math.round(rv.scrollTop), rgut: Math.round(rg.scrollTop),
          ltaH: Math.round(lit.getBoundingClientRect().height),
          lgScrollH: lg.scrollHeight, lvScrollH: lv.scrollHeight, lwScrollH: lw.scrollHeight,
          lgCells: lg.querySelectorAll('.gut-cell').length, lvLines: lv.querySelectorAll('.line').length,
          active: document.activeElement && document.activeElement.id,
        };
      })()))`;
      await win.webContents.executeJavaScript(`
        (() => {
          const mkA = (n) => Array.from({length: 400}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(5)).join('\\n');
          const B = mkA(400).split('\\n');
          // перенос: блок из 5 строк удалён в начале A и вставлен в конец B
          const A = B.slice();
          const moved = A.splice(10, 5);
          const Br = B.slice(); Br.splice(200, 0, ...moved.map(s => s + ' (moved)'));
          document.getElementById('left-input').value = A.join('\\n');
          document.getElementById('right-input').value = Br.join('\\n');
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          document.getElementById('right-input').dispatchEvent(new Event('input'));
          document.getElementById('left-input').blur();
          document.getElementById('right-input').blur();
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));
      console.log('APPLYCLICK st0_loaded:', await win.webContents.executeJavaScript(stQ));
      // a11y: кнопки применения — реальные <button type="button"> с aria-label
      const a11y = await win.webContents.executeJavaScript(`
        (() => {
          const btns = Array.from(document.querySelectorAll('.apply-btn'));
          if (!btns.length) return { count: 0, allButton: false, allType: false, allAria: false, focusable: false };
          return {
            count: btns.length,
            allButton: btns.every((b) => b.tagName === 'BUTTON'),
            allType: btns.every((b) => b.type === 'button'),
            allAria: btns.every((b) => (b.getAttribute('aria-label') || '').length > 0),
            focusable: btns.every((b) => b.tabIndex >= 0),
          };
        })()
      `);
      console.log('APPLYCLICK a11y:', JSON.stringify(a11y));
      // перенос строки из левого в правый = принять левое => вправо
      await win.webContents.executeJavaScript(`
        (() => {
          const b = document.querySelector('#left-view .apply-btn[data-act="to-right"]');
          if (!b) return 'NOBUTTON';
          b.click(); return 'clicked';
        })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      console.log('APPLYCLICK st1_applied:', await win.webContents.executeJavaScript(stQ));
      // клик по левой панели в diff-режиме -> onViewClick -> input.focus() -> edit-режим
      await win.webContents.executeJavaScript(`
        (() => {
          const lv = document.getElementById('left-view');
          lv.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          const imm = document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode');
          return JSON.stringify({ immDiffmode: imm, active: document.activeElement && document.activeElement.id });
        })()
      `).then((r) => console.log('APPLYCLICK right_after_click:', r));
      await new Promise((r) => setTimeout(r, 400));
      console.log('APPLYCLICK st2_clicked:', await win.webContents.executeJavaScript(stQ));
      // скроллим левую (её активный слой) и правую независимо
      await win.webContents.executeJavaScript(`
        (() => {
          const lw = document.getElementById('left-view').closest('.edit-wrap');
          const rv = document.getElementById('right-view');
          lw.scrollTop = 1500; rv.scrollTop = 2500;
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 400));
      console.log('APPLYCLICK st3_scrolled:', await win.webContents.executeJavaScript(stQ));
      // ещё глоток скролла левой
      await win.webContents.executeJavaScript(`
        (() => { document.getElementById('left-view').closest('.edit-wrap').scrollTop = 2600; return true; })()
      `);
      await new Promise((r) => setTimeout(r, 400));
      const s4 = await win.webContents.executeJavaScript(stQ);
      console.log('APPLYCLICK st4_leftmore:', s4);
      {
        const s = JSON.parse(s4);
        // после клика (левая в edit-режиме) скролл левой тянет правую и обе колонки номеров
        const ok = Math.abs(s.lwrap - s.rview) <= 2 && Math.abs(s.lwrap - s.lgut) <= 2 && Math.abs(s.lwrap - s.rgut) <= 2
          && a11y.allButton && a11y.allType && a11y.allAria && a11y.focusable;
        console.log('APPLYCLICK PASS:', ok);
      }
      const img4 = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-applyclick-shot.png'), img4.toPNG());
      console.log('APPLYCLICK_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_CLICKSCROLL) {
      // баг: после нажатия на левую панель она перестаёт листаться ВВЕРХ.
      // Реальные wheel через CDP debugger (sendInputEvent headless не скроллит).
      const dbg = win.webContents.debugger;
      dbg.attach('1.3');
      const cdp = (m, p) => dbg.sendCommand(m, p);
      const wheel = (x, y, dy) => cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, pointerType: 'mouse' });
      const clickAt = async (x, y) => {
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
      };
      const stQ = `(JSON.stringify((() => {
        const lv = document.getElementById('left-view'), rv = document.getElementById('right-view');
        const lw = lv.closest('.edit-wrap'), rw = rv.closest('.edit-wrap');
        return {
        lmode: lw.classList.contains('diffmode') ? 'diff' : 'edit',
        lwrap: Math.round(lw.scrollTop), lview: Math.round(lv.scrollTop),
        lgut: Math.round(document.getElementById('left-gutter').scrollTop),
        lta: Math.round(document.getElementById('left-input').scrollTop),
        rview: Math.round(rv.scrollTop),
        rgut: Math.round(document.getElementById('right-gutter').scrollTop),
        sh: lw.scrollHeight, ch: lw.clientHeight,
        active: document.activeElement && document.activeElement.id,
        ev: (window.__evts || []).slice(-6),
        };
      })()))`;
      await win.webContents.executeJavaScript(`
        (() => {
          const mk = (n) => Array.from({length: 500}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(5)).join('\\n');
          document.getElementById('left-input').value = mk(500);
          document.getElementById('right-input').value = mk(500);
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          document.getElementById('right-input').dispatchEvent(new Event('input'));
          document.getElementById('left-input').blur();
          document.getElementById('right-input').blur();
          window.__evts = [];
          const log = (el, name) => {
            const nd = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
                    || Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop');
            Object.defineProperty(el, 'scrollTop', {
              get() { return nd.get.call(el); },
              set(v) { window.__evts.push(Math.round(performance.now()) + ' ' + name + '->' + Math.round(v) + '@' + (new Error().stack || '').split('\\n').slice(1, 4).map(s => (s.trim().match(/renderer\\.js:\\d+/) || [''])[0]).join('<-')); nd.set.call(el, v); },
              configurable: true,
            });
          };
          log(document.getElementById('left-view'), 'LV');
          log(document.getElementById('left-view').closest('.edit-wrap'), 'LW');
          window.addEventListener('scroll', (e) => {
            const t = e.target;
            const id = (t.id || (t.closest && t.closest('.edit-wrap') && 'wrap') || t.className || t.tagName || '?') + (t.classList && t.classList.contains('diffmode') ? '.diff' : '');
            window.__evts.push(Math.round(performance.now()) + ' SCROLL ' + id + ' y=' + Math.round(t.scrollTop));
          }, true);
          document.getElementById('left-input').addEventListener('focus', () => {
            window.__evts.push(Math.round(performance.now()) + ' FOCUS ta wrapTop=' + Math.round(document.getElementById('left-view').closest('.edit-wrap').scrollTop));
          });
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));
      const pos = await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('left-view').getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]; })()`);
      // user колесом скроллит ВНИЗ в diff-режиме
      for (let i = 0; i < 4; i++) { await wheel(pos[0], pos[1], 400); await new Promise((r) => setTimeout(r, 120)); }
      await new Promise((r) => setTimeout(r, 500));
      console.log('CLICKSCROLL afterWheelDown:', await win.webContents.executeJavaScript(stQ));
      // клик по левой панели
      await clickAt(pos[0], pos[1]);
      await new Promise((r) => setTimeout(r, 500));
      const sClick = await win.webContents.executeJavaScript(stQ);
      console.log('CLICKSCROLL afterClick:', sClick);
      // теперь колесо ВВЕРХ (то, что не работает у пользователя)
      for (let i = 0; i < 4; i++) { await wheel(pos[0], pos[1], -400); await new Promise((r) => setTimeout(r, 120)); }
      await new Promise((r) => setTimeout(r, 700));
      const sUp = await win.webContents.executeJavaScript(stQ);
      console.log('CLICKSCROLL afterWheelUp:', sUp);
      {
        const c = JSON.parse(sClick), u = JSON.parse(sUp);
        // 1) после клика позиция ПРОСРОЛЛЕННОГО файла не теряется (не улетает наверх)
        const kept = Math.abs(c.lwrap - 1600) <= 4 && Math.abs(c.lgut - c.lwrap) <= 2 && Math.abs(c.rview - c.lwrap) <= 2;
        // 2) из edit-режима панель реально листается колесом (lwrap уменьшился)
        const scrolls = u.lwrap < c.lwrap - 100;
        console.log('CLICKSCROLL PASS:', kept && scrolls, '(kept=' + kept + ', scrollsUp=' + scrolls + ')');
      }
      const img5 = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-clickscroll-shot.png'), img5.toPNG());
      console.log('CLICKSCROLL_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_WHEELSYNC) {
      // баг пользователя: клик по панели -> отметки различий пропадают;
      // листание колесом -> нумерация пропадает. Реальные wheel/click через CDP.
      // Цели: текст diffview (сценарий user), КОЛОНКА НОМЕРОВ (gutter — это
      // скроллируемый div: колесо по нему скроллит сам gutter, а не view!),
      // шапка панели.
      const dbg = win.webContents.debugger;
      dbg.attach('1.3');
      const cdp = (m, p) => dbg.sendCommand(m, p);
      const wheel = (x, y, dy) => cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, pointerType: 'mouse' });
      const clickAt = async (x, y) => {
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
      };
      const stQ = `(JSON.stringify((() => {
        const lv = document.getElementById('left-view'), rv = document.getElementById('right-view');
        const lw = lv.closest('.edit-wrap');
        const lg = document.getElementById('left-gutter');
        const vis = (e) => getComputedStyle(e).visibility;
        const firstNum = (() => {
          // номер, чей rect попадает ниже верха окна (первый видимый gut-cell)
          const cells = lg.querySelectorAll('.gut-cell');
          const top = lg.getBoundingClientRect().top;
          for (const c of cells) { if (c.textContent && c.getBoundingClientRect().bottom > top + 2) return c.textContent; }
          return 'NONE';
        })();
        return {
          lmode: lw.classList.contains('diffmode') ? 'diff' : 'edit',
          lviewVis: vis(lv),
          lwrap: Math.round(lw.scrollTop), lview: Math.round(lv.scrollTop), lgut: Math.round(lg.scrollTop),
          lgScrollH: Math.round(lg.scrollHeight), lwScrollH: Math.round(lw.scrollHeight), lvScrollH: Math.round(lv.scrollHeight),
          firstNum,
          rview: Math.round(rv.scrollTop),
          active: document.activeElement && document.activeElement.id,
        };
      })()))`;
      await win.webContents.executeJavaScript(`
        (() => {
          const mk = () => Array.from({length: 500}, (_, i) => 'line ' + i + ' ' + 'содержимое '.repeat(5)).join('\\n');
          const A = mk().split('\\n');
          const B = A.slice();
          B[50] = 'line 50 ИЗМЕНЕНО ' + 'содержимое '.repeat(5);
          B.splice(300, 0, 'новая строка вставлена');
          document.getElementById('left-input').value = A.join('\\n');
          document.getElementById('right-input').value = B.join('\\n');
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          document.getElementById('right-input').dispatchEvent(new Event('input'));
          document.getElementById('left-input').blur();
          document.getElementById('right-input').blur();
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));
      const gv = await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('left-view').getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]; })()`);
      const gg = await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('left-gutter').getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]; })()`);
      console.log('WHEELSYNC st0_loaded:', await win.webContents.executeJavaScript(stQ));
      // A) колесо ПО КОЛОНКЕ НОМЕРОВ в diff-режиме
      for (let i = 0; i < 4; i++) { await wheel(gg[0], gg[1], 400); await new Promise((r) => setTimeout(r, 120)); }
      await new Promise((r) => setTimeout(r, 500));
      const sa = await win.webContents.executeJavaScript(stQ);
      console.log('WHEELSYNC A_gutterwheel_diff:', sa);
      // B) клик по колонке номеров
      await clickAt(gg[0], gg[1]);
      await new Promise((r) => setTimeout(r, 700));
      const sb = await win.webContents.executeJavaScript(stQ);
      console.log('WHEELSYNC B_gutterclick:', sb);
      // C) ещё колесо по номерам
      for (let i = 0; i < 3; i++) { await wheel(gg[0], gg[1], 300); await new Promise((r) => setTimeout(r, 120)); }
      await new Promise((r) => setTimeout(r, 600));
      const sc = await win.webContents.executeJavaScript(stQ);
      console.log('WHEELSYNC C_gutterwheel2:', sc);
      // D) клик по ТЕКСТУ панели (edit-режим) -> отметки должны ОСТАТЬСЯ,
      // фоновый слой выравнен с textarea
      await clickAt(gv[0], gv[1]);
      await new Promise((r) => setTimeout(r, 700));
      const sd = await win.webContents.executeJavaScript(`(JSON.stringify((() => {
        const lv = document.getElementById('left-view'), lw = lv.closest('.edit-wrap');
        const rv = document.getElementById('right-view');
        const marksL = lv.querySelectorAll('.line.em-del, .line.em-ins, .line.em-mod, .line.em-mv').length;
        const marksR = rv.querySelectorAll('.line.em-del, .line.em-ins, .line.em-mod, .line.em-mv').length;
        // фоновый слой не скроллится сам — он нативно листается с обёрткой;
        // выравнивание = смещение 20-й строки слоя от верхней кромки textarea
        const line20 = lv.children[19], ta = document.getElementById('left-input');
        return {
          editmode: !lw.classList.contains('diffmode'),
          vis: getComputedStyle(lv).visibility,
          marksL, marksR,
          gut: Math.round(document.getElementById('left-gutter').scrollTop),
          wrapTop: Math.round(lw.scrollTop),
          first19: Math.round(8 + Array.from(lv.children).slice(0, 19).reduce((s, c) => s + c.offsetHeight, 0)),
          rel20: line20 ? Math.round(line20.getBoundingClientRect().top - ta.getBoundingClientRect().top) : 'n/a',
          active: document.activeElement && document.activeElement.id,
        };
      })()))`);
      console.log('WHEELSYNC D_click_text_marks:', sd);
      // E) колесо вниз в edit-режиме — фоновый слой и нумерация едут с текстом
      for (let i = 0; i < 4; i++) { await wheel(gv[0], gv[1], 400); await new Promise((r) => setTimeout(r, 120)); }
      await new Promise((r) => setTimeout(r, 600));
      const se = await win.webContents.executeJavaScript(`(JSON.stringify((() => {
        const lv = document.getElementById('left-view'), lw = lv.closest('.edit-wrap');
        const ta = document.getElementById('left-input');
        const line20 = lv.children[19];
        return { wrapTop: Math.round(lw.scrollTop),
                 gut: Math.round(document.getElementById('left-gutter').scrollTop),
                 marksL: lv.querySelectorAll('.line.em-del, .line.em-ins, .line.em-mod, .line.em-mv').length,
                 first19: Math.round(8 + Array.from(lv.children).slice(0, 19).reduce((s, c) => s + c.offsetHeight, 0)),
                 rel20: line20 ? Math.round(line20.getBoundingClientRect().top - ta.getBoundingClientRect().top) : 'n/a' };
      })()))`);
      console.log('WHEELSYNC E_wheel_edit:', se);
      {
        const a = JSON.parse(sa), b = JSON.parse(sb), c = JSON.parse(sc), d = JSON.parse(sd), e = JSON.parse(se);
        const viewFollows = a.lview > 1400 && Math.abs(a.lgut - a.lview) <= 2;
        const clickKeeps = Math.abs(b.lview - a.lview) <= 4;
        const wheel2 = c.lview > a.lview + 100 && Math.abs(c.lgut - c.lview) <= 2;
        // слева 1 изменённая строка, справа изменённая+вставленная
        const marksInEdit = d.editmode && d.vis === 'visible' && d.marksL >= 1 && d.marksR >= 2;
        const wheelSync = e.wrapTop > d.wrapTop + 100 && Math.abs(e.gut - e.wrapTop) <= 2 && e.marksL >= 1;
        // выравнивание фона с textarea: rel20 постоянен в обеих точках и равен
        // паддингу 8 + ФАКТИЧЕСКОЙ сумме высот первых 19 строк слоя (переносы
        // учитываются — константа 379 из старого layout не работала с сайдбаром)
        const aligned = Math.abs(d.rel20 - d.first19) <= 2 && Math.abs(e.rel20 - e.first19) <= 2;
        console.log('WHEELSYNC PASS:', viewFollows && clickKeeps && wheel2 && marksInEdit && wheelSync && aligned,
          '(A=' + viewFollows + ', B=' + clickKeeps + ', C=' + wheel2 + ', D marks=' + marksInEdit + ' ' + JSON.stringify(d) + ', E sync=' + wheelSync + ' aligned=' + aligned + ' ' + JSON.stringify(e) + ')');
      }
      await win.webContents.capturePage().then(async (img) => {
        await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-wheelsync-shot.png'), img.toPNG());
      });
      console.log('WHEELSYNC_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_EDITARROWS) {
      // баг пользователя: после клика в панель остаются отметки, но пропадают
      // стрелки переноса ⇐/⇒. Клик через CDP по тексту, затем клик по стрелке.
      const dbg = win.webContents.debugger;
      dbg.attach('1.3');
      const cdp = (m, p) => dbg.sendCommand(m, p);
      const clickAt = async (x, y) => {
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, clickCount: 1, button: 'left', pointerType: 'mouse' });
      };
      await win.webContents.executeJavaScript(`
        (() => {
          const A = Array.from({length: 40}, (_, i) => 'line ' + i + ' common text').join('\\n');
          const B = A.replace('line 5 common text', 'line 5 CHANGED text')
                     .replace('line 20 common text', 'line 20 CHANGED too');
          document.getElementById('left-input').value = A;
          document.getElementById('right-input').value = B;
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          document.getElementById('right-input').dispatchEvent(new Event('input'));
          document.getElementById('left-input').blur();
          document.getElementById('right-input').blur();
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));
      console.log('EDITARROWS st_diff:', await win.webContents.executeJavaScript(`JSON.stringify({
        diffmode: document.getElementById('left-view').closest('.edit-wrap').classList.contains('diffmode'),
        btnsDiff: document.querySelectorAll('#left-view .apply-btn').length
          + document.querySelectorAll('#right-view .apply-btn').length,
      })`));
      const gv = await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('left-view').getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + Math.min(b.height / 2, 200))]; })()`);
      await clickAt(gv[0], gv[1]);
      await new Promise((r) => setTimeout(r, 900));
      const editSt = await win.webContents.executeJavaScript(`JSON.stringify((() => {
        const lv = document.getElementById('left-view');
        const btns = lv.querySelectorAll('.apply-btn');
        let onTop = 0;
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (!r.width) continue;
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (el === b || b.contains(el)) onTop++;
        }
        return { editmode: !lv.closest('.edit-wrap').classList.contains('diffmode'),
                 btns: btns.length, onTop,
                 marks: lv.querySelectorAll('.line.em-del,.line.em-ins,.line.em-mod,.line.em-mv').length };
      })())`);
      console.log('EDITARROWS st_edit:', editSt);
      const btnPos = await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#left-view .apply-btn[data-act="to-right"]'); if (!b) return null; const r = b.getBoundingClientRect(); return [Math.round(r.left + r.width/2), Math.round(r.top + r.height/2)]; })()`);
      let applied = 'NO_BUTTON';
      if (btnPos) {
        const before = await win.webContents.executeJavaScript(`document.getElementById('right-input').value`);
        await clickAt(btnPos[0], btnPos[1]);
        await new Promise((r) => setTimeout(r, 900));
        const after = await win.webContents.executeJavaScript(`document.getElementById('right-input').value`);
        applied = before === after ? 'NOT_APPLIED' : 'APPLIED';
      }
      console.log('EDITARROWS click_arrow:', applied, JSON.stringify(btnPos));
      const es = JSON.parse(editSt);
      console.log('EDITARROWS PASS:', es.editmode && es.btns >= 2 && es.onTop === es.btns && es.marks >= 2 && applied === 'APPLIED',
        JSON.stringify(es));
      await win.webContents.capturePage().then(async (img) => {
        await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-editarrows-shot.png'), img.toPNG());
      });
      console.log('EDITARROWS_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_HSCROLL) {
      // баг пользователя: при уменьшении окна под панелями появляются
      // горизонтальные ползунки даже при ПУСТОМ тексте + новая фича:
      // чекбокс «перенос» = переносить длинные строки (без ползунка) /
      // не переносить (горизонтальный ползунок, синхронно в двух панелях).
      await new Promise((r) => setTimeout(r, 800));
      const geo = () => win.webContents.executeJavaScript(`JSON.stringify((() => {
        const out = { inner: innerWidth, wraps: [], x: [] };
        for (const ww of document.querySelectorAll('.edit-wrap')) {
          const pane = ww.closest('.pane');
          if (pane && pane.hidden) continue;   // скрытая панель (единый вид) не участвует
          const diff = ww.classList.contains('diffmode');
          const sc = diff ? ww.querySelector('.diffview') : ww;
          const ox = getComputedStyle(sc).overflowX;
          out.wraps.push({ pane: ww.closest('.pane').id, cw: sc.clientWidth, sw: sc.scrollWidth,
                           bar: (ox === 'auto' || ox === 'scroll') && sc.scrollWidth > sc.clientWidth + 1,
                           sl: Math.round(sc.scrollLeft) });
        }
        out.x = out.wraps.map(w => w.sl);
        out.diffL = document.getElementById('left-view').scrollLeft;
        out.mode = document.querySelector('#left-view').closest('.edit-wrap').classList.contains('diffmode') ? 'diff' : 'edit';
        out.nowrap = document.querySelector('#left-view').closest('.edit-wrap').classList.contains('hnowrap');
        const dbgv = document.getElementById('left-view');
        const dbgw = dbgv.closest('.edit-wrap');
        out.dbg = {
          viewInlineW: dbgv.style.width || '-', viewComputedW: Math.round(parseFloat(getComputedStyle(dbgv).width)),
          viewPos: getComputedStyle(dbgv).position, viewLeft: dbgv.style.left || getComputedStyle(dbgv).left,
          wrapInlineW: dbgw.style.width || '-', wrapCw: dbgw.clientWidth, wrapSw: dbgw.scrollWidth,
          paneCw: dbgw.closest('.pane').clientWidth, paneSw: dbgw.closest('.pane').scrollWidth,
          mainCw: document.querySelector('main').clientWidth, mainSw: document.querySelector('main').scrollWidth,
          docSw: document.documentElement.scrollWidth,
        };
        return out;
      })())`);
      // 1) ПУСТОЕ содержимое + узкое окно: ползунков быть не должно
      win.setContentSize(700, 560);
      await new Promise((r) => setTimeout(r, 500));
      const empty = await geo();
      console.log('HSCROLL empty_narrow:', empty);
      // 2) длинные строки, перенос ВКЛЮЧЕН: ползунка по-прежнему нет
      await win.webContents.executeJavaScript(`
        (() => {
          const long = 'X'.repeat(400) + ' очень длинная строка '.repeat(30);
          document.getElementById('left-input').value = 'a\\n' + long + '\\nb';
          document.getElementById('right-input').value = 'a\\n' + long + ' CHANGED\\nb';
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          document.getElementById('right-input').dispatchEvent(new Event('input'));
          document.getElementById('left-input').blur();
          document.getElementById('right-input').blur();
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      const wrapped = await geo();
      console.log('HSCROLL wrap_on:', wrapped);
      // 3) чекбокс «перенос» ВЫКЛЮЧЕН: появляется горизонтальный скролл
      await win.webContents.executeJavaScript(`
        (() => { const c = document.getElementById('opt-wordwrap'); c.checked = false;
                 c.dispatchEvent(new Event('change')); return true; })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      const nowrapDiff = await geo();
      console.log('HSCROLL nowrap_diff:', nowrapDiff);
      // 4) горизонтальный скролл синхронен между панелями (diff-режим)
      await win.webContents.executeJavaScript(`document.getElementById('left-view').scrollLeft = 300; true;`);
      await new Promise((r) => setTimeout(r, 300));
      const sync = await win.webContents.executeJavaScript(`JSON.stringify({
        l: Math.round(document.getElementById('left-view').scrollLeft),
        r: Math.round(document.getElementById('right-view').scrollLeft),
      })`);
      console.log('HSCROLL sync_x:', sync);
      // 5) edit-режим (клик в панель): ползунок у обёртки, textarea широкая
      await win.webContents.executeJavaScript(`document.getElementById('left-input').focus(); true;`);
      await new Promise((r) => setTimeout(r, 600));
      const editSt = await geo();
      console.log('HSCROLL nowrap_edit:', editSt);
      // 6) вернуть перенос: ползунок исчезает
      await win.webContents.executeJavaScript(`document.getElementById('left-input').blur(); true;`);
      await new Promise((r) => setTimeout(r, 400));
      await win.webContents.executeJavaScript(`
        (() => { const c = document.getElementById('opt-wordwrap'); c.checked = true;
                 c.dispatchEvent(new Event('change')); return true; })()
      `);
      await new Promise((r) => setTimeout(r, 900));
      const backWrap = await geo();
      console.log('HSCROLL wrap_back:', backWrap);
      {
        const e1 = JSON.parse(empty), w = JSON.parse(wrapped), nd = JSON.parse(nowrapDiff),
              s = JSON.parse(sync), ed = JSON.parse(editSt), bw = JSON.parse(backWrap);
        const p1 = e1.wraps.every(x => !x.bar);
        const p2 = w.wraps.every(x => !x.bar);
        const p3 = nd.nowrap === true && nd.mode === 'diff';
        const lnd = nd;
        const p3b = lnd.wraps.every(x => x.bar);   // nowrap-diff: ползунок есть в обеих
        const p4 = Math.abs(s.l - 300) < 3 && Math.abs(s.l - s.r) <= 2;   // обе панели на 300
        const p5 = ed.mode === 'edit' && ed.wraps[0].bar === true;
        const p6 = bw.wraps.every(x => !x.bar);
        console.log('HSCROLL PASS:', p1 && p2 && p3 && p3b && p4 && p5 && p6,
          '(empty=' + p1 + ', wrap=' + p2 + ', nowrap=' + p3 + '/' + p3b + ', sync=' + p4 + ' ' + sync +
          ', edit=' + p5 + ' ' + JSON.stringify({lsl: ed.x[0], lsw: ed.wraps[0].sw}) + ', back=' + p6 + ')');
      }
      const imgH = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-hscroll-shot.png'), imgH.toPNG());
      console.log('HSCROLL_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_EOLSAVE) {
      // регрессия EOL: CRLF-файл при сохранении должен остаться CRLF, LF — LF.
      // window.api заморожен contextBridge — заглушку не поставить, поэтому
      // проверяем ровно те данные, из которых saveFile собирает текст:
      // state[side].lines.join(eolJoin(side)), плюс перенос eol при свапе
      // и сохранение стиля в дескрипторе после «Сохранить как».
      const st = await win.webContents.executeJavaScript(`
        (async () => {
          const BOM = String.fromCharCode(0xFEFF);
          await loadTextInto('left', BOM + 'a\\r\\nb\\r\\nc\\r\\nd', 'C:\\\\tmp\\\\crlf.txt');
          await loadTextInto('right', 'x\\ny\\nz', 'C:\\\\tmp\\\\lf.txt');
          const LF = String.fromCharCode(10), CR = String.fromCharCode(13), CRLF = CR + LF;
          const res = {
            crlfKept:  state.files.left.eol === 'crlf'
              && state.left.lines.join(eolJoin('left')) === 'a' + CRLF + 'b' + CRLF + 'c' + CRLF + 'd',
            lfKept:    state.files.right.eol === 'lf'
              && state.right.lines.join(eolJoin('right')) === 'x' + LF + 'y' + LF + 'z',
            // BOM снят с диффа, но вернётся при сохранении (как в редакторах)
            bomStripped: state.files.left.bom === true && state.left.lines[0] === 'a',
            bomRestored: (state.files.left.bom ? BOM : '') + state.left.lines.join(eolJoin('left'))
              === BOM + 'a' + CRLF + 'b' + CRLF + 'c' + CRLF + 'd',
          };
          // свап: дескрипторы (и eol) меняются местами вместе с текстами
          document.getElementById('btn-swapsides').click();
          await new Promise(r => setTimeout(r, 400));
          res.swapCarries = state.files.left.eol === 'lf' && state.files.right.eol === 'crlf'
            && state.right.lines.join(eolJoin('right')).includes(CRLF);
          // путь «Сохранить как» (saveAs=true, f сохранён): стиль панели остаётся
          const f = state.files.right;
          res.saveAsNew = !!(f && f.eol === 'crlf' && state.right.lines.join(eolJoin('right')).includes(CRLF));
          return JSON.stringify(res);
        })()
      `);
      const r = JSON.parse(st);
      console.log('EOLSAVE_TEST:', st);
      console.log('EOLSAVE PASS:', r.crlfKept && r.lfKept && r.swapCarries && r.saveAsNew && r.bomStripped && r.bomRestored);
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_CLOSEGUARD) {
      // dirty-guard закрытия окна (см. main.js). Два прогона, оба проверяет
      // внешний скрипт по логу и поведению процесса:
      //  A) DIFFDESK_CLOSEGUARD=1 — грязная панель: win.close() уводит main
      //     в модальный диалог и БЛОКИРУЕТ процесс (следующих строк лога нет,
      //     процесс жив) — скрипт снимает его по таймауту;
      //  B) + DIFFDESK_CLOSEGUARD_CLEAN=1 — чистая панель: win.close()
      //     закрывает окно сразу, процесс завершается сам.
      if (process.env.DIFFDESK_CLOSEGUARD_CLEAN) {
        console.log('CLOSEGUARD clean dirty:', await win.webContents.executeJavaScript('isDirty()'));
        console.log('CLOSEGUARD clean close-requested');
        win.close();   // диалога быть не должно — выход сам по себе
        return;
      }
      const dirty0 = await win.webContents.executeJavaScript(`
        (() => {
          document.getElementById('left-input').value = 'unsaved edit';
          document.getElementById('left-input').dispatchEvent(new Event('input'));
          return isDirty();
        })()
      `);
      console.log('CLOSEGUARD dirty:', dirty0);
      console.log('CLOSEGUARD close-requested');
      win.close();     // main заблокируется модальным диалогом — строк
      return;          // после этой не будет, это и есть PASS-A извне
    }
    if (process.env.DIFFDESK_CLIOPEN) {
      // CLI-открытие (diffdesk файлA файлB): main уже прочитал файлы из
      // process.argv и отправил files:cli-open — ждём, пока панели
      // заполнятся, и сверяем пути/строки с файлами на диске.
      // Без файлов в argv сценарий просто пропускается (skip).
      const expected = [];
      for (const a of process.argv.slice(1)) {
        if (!a || a.startsWith('-')) continue;
        try { if ((await fs.stat(a)).isFile()) expected.push(a); } catch { /* не файл */ }
      }
      let ok, detail = 'argv без файлов';
      if (expected.length) {
        // ждём загрузки панелей: пути в state.files + непустые строки
        let s = {};
        for (let i = 0; i < 40; i++) {   // ~10 секунд опроса
          const st = await win.webContents.executeJavaScript(`JSON.stringify({
            l: state.files.left && state.files.left.path,
            r: state.files.right && state.files.right.path,
          })`);
          s = JSON.parse(st);
          if ((expected.length === 1 ? s.l : s.l && s.r)) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        // строки панелей == строкам файлов с диска (нормализация EOL — как
        // в loadTextInto: \r\n|\n\r|\r -> \n, сравнение через join('\n'))
        const diskEq = async (side, file) => {
          const disk = (await fs.readFile(file, 'utf8')).replace(/\r\n|\n\r|\r/g, '\n');
          const panel = await win.webContents.executeJavaScript(`JSON.stringify(state.${side}.lines)`);
          return JSON.parse(panel).join('\n') === disk;
        };
        const linesL = expected.length >= 1 && await diskEq('left', expected[0]);
        const linesR = expected.length >= 2 && await diskEq('right', expected[1]);
        ok = s.l === expected[0] && (expected.length < 2 || s.r === expected[1]) && linesL && linesR;
        detail = 'paths=' + JSON.stringify(s) + ' linesL=' + linesL + ' linesR=' + linesR;
      } else {
        ok = true;   // файлы не передавались — сценарий не должен падать
      }
      console.log('CLIOPEN PASS:', ok, ok ? '' : '(' + detail + ')');
      const imgCli = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-cliopen-shot.png'), imgCli.toPNG());
      console.log('CLIOPEN_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_SESSION) {
      // Персистентность: main при старте (без CLI-файлов) читает
      // userData/diffdesk-session.json и восстанавливает панели. Файлы и
      // session.json создаёт ci-ui.sh; здесь сверяем пути и строки с диском.
      // Без session.json (или пустые пути) — сценарий пропускается (skip).
      const sessFile = path.join(app.getPath('userData'), 'diffdesk-session.json');
      let expLeft = null, expRight = null;
      try {
        const j = JSON.parse(await fs.readFile(sessFile, 'utf8'));
        expLeft = typeof j.left === 'string' ? j.left : null;
        expRight = typeof j.right === 'string' ? j.right : null;
      } catch { /* файла нет — skip */ }
      let ok = true, detail = 'нет session.json';
      if (expLeft || expRight) {
        // ждём, пока панели восстановятся: пути в state.files совпали с сессией
        let s = {};
        for (let i = 0; i < 40; i++) {   // ~10 секунд опроса
          const st = await win.webContents.executeJavaScript(`JSON.stringify({
            l: state.files.left && state.files.left.path,
            r: state.files.right && state.files.right.path,
          })`);
          s = JSON.parse(st);
          const haveL = expLeft ? s.l === expLeft : true;
          const haveR = expRight ? s.r === expRight : true;
          if (haveL && haveR) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        // строки панелей == строкам файлов с диска (нормализация EOL как в
        // loadTextInto: \r\n|\n\r|\r -> \n, сравнение через join('\n'))
        const diskEq = async (side, file) => {
          const disk = (await fs.readFile(file, 'utf8')).replace(/\r\n|\n\r|\r/g, '\n');
          const panel = await win.webContents.executeJavaScript(`JSON.stringify(state.${side}.lines)`);
          return JSON.parse(panel).join('\n') === disk;
        };
        const linesL = expLeft ? await diskEq('left', expLeft) : true;
        const linesR = expRight ? await diskEq('right', expRight) : true;
        ok = (expLeft ? s.l === expLeft : true) && (expRight ? s.r === expRight : true)
          && linesL && linesR;
        detail = 'paths=' + JSON.stringify(s) + ' expL=' + expLeft + ' expR=' + expRight
          + ' linesL=' + linesL + ' linesR=' + linesR;
      }
      console.log('SESSION PASS:', ok, ok ? '' : '(' + detail + ')');
      const imgS = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-session-shot.png'), imgS.toPNG());
      console.log('SESSION_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_TRAILING) {
      // Фильтр «игнорировать пробелы в конце строк»: два файла, отличающиеся
      // ТОЛЬКО trailing-пробелами/табами. Без фильтра — блоки отличий есть;
      // после включения opt-ignore-trailing — блоков 0.
      const trDir = path.join(app.getPath('temp'), 'diffdesk-trailing');
      await fs.mkdir(trDir, { recursive: true });
      const trA = path.join(trDir, 'a.txt');
      const trB = path.join(trDir, 'b.txt');
      await fs.writeFile(trA, 'alpha\nbeta\n');
      await fs.writeFile(trB, 'alpha   \nbeta\t\n');
      const trLoaded = await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(await fs.readFile(trA, 'utf8'))}, ${JSON.stringify(trA)});
          await loadTextInto('right', ${JSON.stringify(await fs.readFile(trB, 'utf8'))}, ${JSON.stringify(trB)});
          // join('\\n') с хвостовым '' восстанавливает исходный текст файла
          return state.left.lines.join('\\n') === ${JSON.stringify(await fs.readFile(trA, 'utf8'))}
            && state.right.lines.join('\\n') === ${JSON.stringify(await fs.readFile(trB, 'utf8'))};
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));   // дебаунс + пересчёт
      const before = await win.webContents.executeJavaScript(
        'JSON.stringify({ blocks: (state.blocks || []).length, counter: document.getElementById("diff-counter").textContent })');
      const beforeBlocks = JSON.parse(before).blocks;
      await win.webContents.executeJavaScript(`
        document.getElementById('opt-ignore-trailing').checked = true;
        document.getElementById('opt-ignore-trailing').dispatchEvent(new Event('change'));
        true;
      `);
      await new Promise((r) => setTimeout(r, 1200));   // async-рендер после change
      const afterBlocks = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify((state.blocks || []).length)'));
      const ok = trLoaded && beforeBlocks > 0 && afterBlocks === 0;
      console.log('TRAILING PASS:', ok, ok ? '' : '(loaded=' + trLoaded
        + ' before=' + before + ' after=' + afterBlocks + ')');
      const imgT = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-trailing-shot.png'), imgT.toPNG());
      console.log('TRAILING_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_SEARCHOPTS) {
      // Опции поиска: «учёт регистра» (Aa) и «регулярные выражения» (.*).
      // Файлы с известным текстом: строки Foo/foo/bar + строка, попадающая
      // под regex f.*r. Проверяем последовательно:
      //   1) по умолчанию (case-insensitive) «foo» → Foo И foo → > 1 совпадения;
      //   2) включаем «учёт регистра» → «foo» (нижний) больше не находит Foo —
      //      совпадений стало меньше;
      //   3) выкл. регистр + включаем regex, запрос «f.*r» → строка f…r найдена;
      //   4) некорректный regex «(» → searchInvalid + «некорр. regex», UI жив.
      const soDir = path.join(app.getPath('temp'), 'diffdesk-searchopts');
      await fs.mkdir(soDir, { recursive: true });
      const soA = path.join(soDir, 'a.txt');
      const soB = path.join(soDir, 'b.txt');
      const soTextA = 'Foo bar\nfoo baz\nbar only\n';
      const soTextB = 'FOO qux\nbar too\n';
      await fs.writeFile(soA, soTextA);
      await fs.writeFile(soB, soTextB);
      const soLoaded = await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(soTextA)}, ${JSON.stringify(soA)});
          await loadTextInto('right', ${JSON.stringify(soTextB)}, ${JSON.stringify(soB)});
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));   // дебаунс + пересчёт
      // 1) запрос «foo» по умолчанию (без учёта регистра)
      await win.webContents.executeJavaScript(`
        (() => {
          const el = document.getElementById('search-input');
          el.value = 'foo';
          el.dispatchEvent(new Event('input'));
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 400));   // дебаунс поиска 200 мс
      const ci = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ n: searchMatches.length, count: document.getElementById("search-count").textContent, hidden: document.getElementById("search-count").hidden })'));
      // 2) включаем «учёт регистра»: «foo» (нижний) теперь не находит Foo
      await win.webContents.executeJavaScript(`
        (() => { document.getElementById('search-case').click(); return true; })()
      `);
      await new Promise((r) => setTimeout(r, 400));   // handler кнопки (без дебаунса)
      const cs = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ n: searchMatches.length, count: document.getElementById("search-count").textContent })'));
      // 3) выключаем «учёт регистра» и включаем regex; запрос «f.*r»
      await win.webContents.executeJavaScript(`
        (() => {
          document.getElementById('search-case').click();   // выкл. регистр
          document.getElementById('search-regex').click();   // вкл. regex
          const el = document.getElementById('search-input');
          el.value = 'f.*r';
          el.dispatchEvent(new Event('input'));
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 400));
      const rx = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ n: searchMatches.length, count: document.getElementById("search-count").textContent })'));
      // 4) некорректный regex «(» → searchInvalid, «некорр. regex», UI жив
      await win.webContents.executeJavaScript(`
        (() => {
          const el = document.getElementById('search-input');
          el.value = '(';
          el.dispatchEvent(new Event('input'));
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 400));
      const bad = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ invalid: searchInvalid, count: document.getElementById("search-count").textContent, hidden: document.getElementById("search-count").hidden, alive: !!document.getElementById("search-input") })'));
      const ok = soLoaded === true
        && ci.n > 1                 // case-insensitive: Foo И foo (и FOO) — > 1
        && cs.n < ci.n              // с учётом регистра: меньше (только нижний foo)
        && rx.n >= 1                // regex f.*r: строка f…r найдена
        && bad.invalid === true     // «(» → searchInvalid
        && bad.count === 'некорр. regex' && bad.hidden === false
        && bad.alive === true;      // UI не роняет
      console.log('SEARCHOPTS PASS:', ok, ok ? '' : '(ci=' + JSON.stringify(ci)
        + ' cs=' + JSON.stringify(cs) + ' rx=' + JSON.stringify(rx)
        + ' bad=' + JSON.stringify(bad) + ' loaded=' + soLoaded + ')');
      const imgSo = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-searchopts-shot.png'), imgSo.toPNG());
      console.log('SEARCHOPTS_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_EXPORT) {
      // Экспорт diff в HTML: buildDiffHtml() должен вернуть standalone-HTML
      // текущего diff (ОБЕ панели, подсветка). Кнопку НЕ кликаем (откроется
      // диалог сохранения) — проверяем функцию напрямую. Левый = правый +
      // одна лишняя строка + одна изменённая строка.
      const exDir = path.join(app.getPath('temp'), 'diffdesk-export');
      await fs.mkdir(exDir, { recursive: true });
      const exA = path.join(exDir, 'a.txt');
      const exB = path.join(exDir, 'b.txt');
      const exTextA = 'line 1\nline 2\nline 3\nline 4\n';
      const exTextB = 'line 1\nline 2 ИЗМЕНЕНО\nline 4\n';
      await fs.writeFile(exA, exTextA);
      await fs.writeFile(exB, exTextB);
      const exLoaded = await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(exTextA)}, ${JSON.stringify(exA)});
          await loadTextInto('right', ${JSON.stringify(exTextB)}, ${JSON.stringify(exB)});
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));   // дебаунс + пересчёт
      const exHtml = await win.webContents.executeJavaScript('buildDiffHtml()');
      const ok = exLoaded === true
        && typeof exHtml === 'string'
        && exHtml.startsWith('<!DOCTYPE html>')
        && exHtml.includes('<html') && exHtml.includes('</html>')
        && exHtml.includes('<style')
        && exHtml.includes('ИЗМЕНЕНО')                // изменённая строка
        && exHtml.includes('line 3')                   // удалённая (только слева)
        && exHtml.includes('class="del"')
        && exHtml.includes('class="ins"');             // маркеры подсветки
      console.log('EXPORT PASS:', ok, ok ? '' : '(' + typeof exHtml
        + ' len=' + (exHtml ? exHtml.length : 'n/a') + ' loaded=' + exLoaded + ')');
      const imgEx = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-export-shot.png'), imgEx.toPNG());
      // образец экспорта на диске — для ручной проверки standalone-HTML
      if (typeof exHtml === 'string') {
        await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-export-sample.html'), exHtml);
      }
      console.log('EXPORT_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_MINIMAP) {
      // Миникарта изменений: узкая полоса у правого края области сравнения с
      // ДВУМЯ колонками тиков (левая = оригинал, правая = изменённый).
      // Демо-текст с заведомо известными отличиями: 9 строк против 9 —
      // 5 блоков (два из них перемещённые), отсюда 3 тика слева + 3 справа.
      // Проверяем: (а) число/классы тиков соответствуют state.blocks;
      // (б) клик по тику даёт ту же навигацию, что ▲▼ (state.cur, .current,
      // счётчик), и сами ▲▼ не сломаны; (в) после «Очистить» полоса скрыта.
      const mmDir = path.join(app.getPath('temp'), 'diffdesk-minimap');
      await fs.mkdir(mmDir, { recursive: true });
      const mmA = path.join(mmDir, 'a.txt');
      const mmB = path.join(mmDir, 'b.txt');
      const mmTextA = 'alpha anchor\nbeta two\ngamma anchor\nmoved chunk line A\nmoved chunk line B\ndelta anchor\nepsilon anchor\nobsolete tail line\nzeta anchor\n';
      const mmTextB = 'alpha anchor\nbeta three\ngamma anchor\ndelta anchor\nmoved chunk line A2\nmoved chunk line B2\nepsilon anchor\nzeta anchor\nfresh new line\n';
      await fs.writeFile(mmA, mmTextA);
      await fs.writeFile(mmB, mmTextB);
      await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(mmTextA)}, ${JSON.stringify(mmA)});
          await loadTextInto('right', ${JSON.stringify(mmTextB)}, ${JSON.stringify(mmB)});
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));   // дебаунс + пересчёт
      // (а) тики: количество, колонки и классы — по state.blocks
      const mmSnap = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify((() => {'
        + ' const ticks = [...document.querySelectorAll("#minimap .mm-tick")];'
        + ' const ids = ticks.map((t) => Number(t.dataset.block));'
        + ' return {'
        + '   blocks: state.blocks.length, ticks: ticks.length,'
        + '   left: document.querySelectorAll("#mm-left .mm-tick").length,'
        + '   right: document.querySelectorAll("#mm-right .mm-tick").length,'
        + '   mv: ticks.filter((t) => t.classList.contains("mm-tick-mv")).length,'
        + '   del: ticks.filter((t) => t.classList.contains("mm-tick-del")).length,'
        + '   ins: ticks.filter((t) => t.classList.contains("mm-tick-ins")).length,'
        + '   validIds: ids.every((id) => state.blocks.some((b) => b.id === id)),'
        + '   visible: !document.getElementById("minimap").hidden'
        + ' };'
        + '})())'));
      // ожидание: 5 блоков, 6 тиков (3+3), mv=2 (перемещённые блоки),
      // del=2 (смешанный блок 0 + чистое удаление 3), ins=2 (блок 0 + вставка 4)
      const okTicks = mmSnap.blocks === 5 && mmSnap.ticks === 6
        && mmSnap.left === 3 && mmSnap.right === 3
        && mmSnap.mv === 2 && mmSnap.del === 2 && mmSnap.ins === 2
        && mmSnap.validIds && mmSnap.visible;
      // (б) клик по тику блока id=3 (левая колонка) → state.cur=3, счётчик 4/5
      await win.webContents.executeJavaScript(`
        (() => {
          const t = document.querySelector('#mm-left .mm-tick[data-block="3"]');
          if (t) t.click();
          return !!t;
        })()
      `);
      await new Promise((r) => setTimeout(r, 400));
      const afterClick = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({'
        + ' cur: state.cur,'
        + ' counter: document.getElementById("diff-counter").textContent,'
        + ' current: !!document.querySelector(".diffview .current[data-block=\\"3\\"]")'
        + ' })'));
      const okClick = afterClick.cur === 3 && afterClick.counter === '4/5' && afterClick.current;
      // ▲▼ по-прежнему работают: «следующее» → блок 4, счётчик 5/5
      await win.webContents.executeJavaScript(`document.getElementById('btn-next').click(); true;`);
      await new Promise((r) => setTimeout(r, 400));
      const afterNext = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ cur: state.cur, counter: document.getElementById("diff-counter").textContent })'));
      const okNav = afterNext.cur === 4 && afterNext.counter === '5/5';
      const imgMm = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-minimap-shot.png'), imgMm.toPNG());
      // (в) «Очистить» → полоса скрыта, тиков нет, счётчик 0/0
      await win.webContents.executeJavaScript(`document.getElementById('btn-clear').click(); true;`);
      await new Promise((r) => setTimeout(r, 1200));
      const afterClear = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({'
        + ' hidden: document.getElementById("minimap").hidden,'
        + ' ticks: document.querySelectorAll("#minimap .mm-tick").length,'
        + ' counter: document.getElementById("diff-counter").textContent'
        + ' })'));
      const okClear = afterClear.hidden === true && afterClear.ticks === 0 && afterClear.counter === '0/0';
      const ok = okTicks && okClick && okNav && okClear;
      console.log('MINIMAP PASS:', ok, ok ? '' : '(ticks=' + JSON.stringify(mmSnap)
        + ' click=' + JSON.stringify(afterClick) + ' nav=' + JSON.stringify(afterNext)
        + ' clear=' + JSON.stringify(afterClear) + ')');
      console.log('MINIMAP_SHOT_SAVED');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_UNIFIED) {
      // Единый вид: переключатель «Раздельный | Единый» в секции «Сравнение».
      // Демо с заведомо известным числом отличий (5 строк против 6, сверено
      // с живым движком): eq(one); блок 0 = two -> two CHANGED (del+ins-пара);
      // eq(three), eq(four), eq(five); блок 1 = чистая вставка NEW LINE.
      // Поток единого вида: 7 строк = 4 eq + 1 del + 2 ins; парная
      // нумерация «старый | новый»: eq — оба номера, del — левый,
      // ins — правый. Также: навигация gotoBlock (тик миникарты + ▼),
      // localStorage diffdesk.layout и возврат в раздельный вид.
      const unDir = path.join(app.getPath('temp'), 'diffdesk-unified');
      await fs.mkdir(unDir, { recursive: true });
      const unA = path.join(unDir, 'a.txt');
      const unB = path.join(unDir, 'b.txt');
      const unTextA = 'one\ntwo\nthree\nfour\nfive';
      const unTextB = 'one\ntwo CHANGED\nthree\nfour\nfive\nNEW LINE';
      await fs.writeFile(unA, unTextA);
      await fs.writeFile(unB, unTextB);
      await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(unTextA)}, ${JSON.stringify(unA)});
          await loadTextInto('right', ${JSON.stringify(unTextB)}, ${JSON.stringify(unB)});
          return true;
        })()
      `);
      await new Promise((r) => setTimeout(r, 1200));   // дебаунс + пересчёт
      // включаем единый вид через контрол в сайдбаре
      await win.webContents.executeJavaScript(`document.getElementById('layout-unified').click(); true;`);
      await new Promise((r) => setTimeout(r, 700));
      const unSnap = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify((() => {'
        + ' const lines = [...document.querySelectorAll("#unified-view .line")];'
        + ' const cells = [...document.querySelectorAll("#unified-gutter .gut-cell")];'
        + ' const nums = (c) => c ? { old: (c.querySelector(".u-old") || {}).textContent || "", new: (c.querySelector(".u-new") || {}).textContent || "" } : null;'
        + ' const delLine = lines.find((l) => l.classList.contains("line-del"));'
        + ' return {'
        + '   unifiedShown: !document.getElementById("pane-unified").hidden,'
        + '   panesHidden: document.getElementById("pane-left").hidden && document.getElementById("pane-right").hidden,'
        + '   total: lines.length,'
        + '   eq: lines.filter((l) => !l.hasAttribute("data-block")).length,'
        + '   del: lines.filter((l) => l.classList.contains("line-del")).length,'
        + '   ins: lines.filter((l) => l.classList.contains("line-ins")).length,'
        + '   delText: delLine ? delLine.textContent : "",'
        + '   pair0: nums(cells[0]), pairDel: nums(cells[1]), pairIns: nums(cells[2]),'
        + '   savedLayout: localStorage.getItem("diffdesk.layout")'
        + ' };'
        + '})())'));
      // ожидание: 7 строк потока (4 eq + 1 del + 2 ins), парная нумерация
      // 1|1, 2|-, -|2; выбор раскладки сохранён в localStorage
      const okFlow = unSnap.unifiedShown && unSnap.panesHidden
        && unSnap.total === 7 && unSnap.eq === 4 && unSnap.del === 1 && unSnap.ins === 2
        && unSnap.delText.includes('two')
        && unSnap.pair0 && unSnap.pair0.old === '1' && unSnap.pair0.new === '1'
        && unSnap.pairDel && unSnap.pairDel.old === '2' && unSnap.pairDel.new === ''
        && unSnap.pairIns && unSnap.pairIns.old === '' && unSnap.pairIns.new === '2'
        && unSnap.savedLayout === 'unified';
      // (в) навигация gotoBlock: тик миникарты блока 1 (правая колонка) ->
      // state.cur=1, счётчик 2/2, current-подсветка в едином потоке
      await win.webContents.executeJavaScript(`
        (() => {
          const t = document.querySelector('#mm-right .mm-tick[data-block="1"]');
          if (t) t.click();
          return !!t;
        })()
      `);
      await new Promise((r) => setTimeout(r, 500));
      const unTick = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({'
        + ' cur: state.cur,'
        + ' counter: document.getElementById("diff-counter").textContent,'
        + ' current: document.querySelectorAll("#unified-view .current").length'
        + ' })'));
      // ▼ «следующее» -> блок 0, счётчик 1/2
      await win.webContents.executeJavaScript(`document.getElementById('btn-next').click(); true;`);
      await new Promise((r) => setTimeout(r, 500));
      const unNext = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({ cur: state.cur, counter: document.getElementById("diff-counter").textContent })'));
      const okNav = unTick.cur === 1 && unTick.counter === '2/2' && unTick.current >= 1
        && unNext.cur === 0 && unNext.counter === '1/2';
      // скриншот единого вида — ДО возврата в split
      const imgUn = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-unified-shot.png'), imgUn.toPNG());
      console.log('UNIFIED_SHOT_SAVED');
      // (г) возврат в раздельный вид: две панели снова видны, split перерисован
      await win.webContents.executeJavaScript(`document.getElementById('layout-split').click(); true;`);
      await new Promise((r) => setTimeout(r, 700));
      const unBack = JSON.parse(await win.webContents.executeJavaScript(
        'JSON.stringify({'
        + ' unifiedHidden: document.getElementById("pane-unified").hidden,'
        + ' panesShown: !document.getElementById("pane-left").hidden && !document.getElementById("pane-right").hidden,'
        + ' splitLines: document.querySelectorAll("#left-view .line").length,'
        + ' counter: document.getElementById("diff-counter").textContent'
        + ' })'));
      const okBack = unBack.unifiedHidden === true && unBack.panesShown === true
        && unBack.splitLines > 0 && unBack.counter === '1/2';
      const ok = okFlow && okNav && okBack;
      console.log('UNIFIED PASS:', ok, ok ? '' : '(flow=' + JSON.stringify(unSnap)
        + ' nav=' + JSON.stringify(unTick) + '/' + JSON.stringify(unNext)
        + ' back=' + JSON.stringify(unBack) + ')');
      app.quit();
      return;
    }
    if (process.env.DIFFDESK_HIDEUNCHANGED) {
      // Свёртка одинаковых участков: тумблер «скрывать одинаковые участки» в секции
      // «Отображение» (renderer.js collapseRows — engine.js не тронут). Демо с числами,
      // снятыми с живого движка: 10 строк отличий (блок 0: del+ins 10/10), 30 одинаковых
      // строк (eq-прогон — сворачивается в маркер «⋯ 30 одинаковых строк ⋯», ключ =
      // номер левой строки 11), 1 строка отличий (блок 1), 3 одинаковых строки (eq-прогон
      // < порога COLLAPSE_THRESHOLD=4 — НЕ сворачивается), 5/7 строк отличий (блок 2).
      // Split: 51 строка на сторону -> со свёрткой 22 (10 + маркер + 1 + 3 + 5 + 2 заглушки);
      // единый поток: 67 -> 38 (20 + маркер + 2 + 3 + 12). Счётчик: 3 блока.
      const huDir = path.join(app.getPath('temp'), 'diffdesk-hideunchanged');
      await fs.mkdir(huDir, { recursive: true });
      const huA = path.join(huDir, 'a.txt');
      const huB = path.join(huDir, 'b.txt');
      const huLA = [], huLB = [];
      for (let i = 1; i <= 10; i++) { huLA.push('начало лево ' + i); huLB.push('начало право ' + i); }
      for (let i = 1; i <= 30; i++) { const s = 'общая строка ' + i; huLA.push(s); huLB.push(s); }
      huLA.push('уникальная левая одна'); huLB.push('уникальная правая одна');
      for (let i = 1; i <= 3; i++) { const s = 'якорь середины ' + i; huLA.push(s); huLB.push(s); }
      for (let i = 1; i <= 5; i++) huLA.push('хвост лево ' + i);
      for (let i = 1; i <= 7; i++) huLB.push('хвост право ' + i);
      const huTextA = huLA.join('\n');
      const huTextB = huLB.join('\n');
      await fs.writeFile(huA, huTextA);
      await fs.writeFile(huB, huTextB);
      const huSleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const huSnap = () => win.webContents.executeJavaScript(
        'JSON.stringify((() => {'
        + ' const mk = (v) => document.querySelector(v + " .collapse-marker");'
        + ' const lines = (v) => [...document.querySelectorAll(v + " .line")];'
        + ' const eq = (v) => lines(v).filter((l) => !l.hasAttribute("data-block") && !l.classList.contains("collapse-marker")).length;'
        + ' const mL = mk("#left-view"), mR = mk("#right-view"), mU = mk("#unified-view");'
        + ' return {'
        + '   leftLines: lines("#left-view").length, rightLines: lines("#right-view").length,'
        + '   eqLeft: eq("#left-view"), eqRight: eq("#right-view"),'
        + '   markersL: mL ? 1 : 0, markersR: mR ? 1 : 0,'
        + '   markerText: mL ? mL.textContent : "", markerKey: mL ? mL.getAttribute("data-collapse") : "",'
        + '   keyMatch: !!(mL && mR && mL.getAttribute("data-collapse") === mR.getAttribute("data-collapse")),'
        + '   counter: document.getElementById("diff-counter").textContent.trim(),'
        + '   unifiedLines: lines("#unified-view").length,'
        + '   unifiedMarkers: mU ? 1 : 0,'
        + '   unifiedMarkerText: mU ? mU.textContent : "",'
        + '   currentCount: document.querySelectorAll(".diffview .current").length'
        + ' };'
        + '})())');
      await win.webContents.executeJavaScript(`
        (async () => {
          await loadTextInto('left', ${JSON.stringify(huTextA)}, ${JSON.stringify(huA)});
          await loadTextInto('right', ${JSON.stringify(huTextB)}, ${JSON.stringify(huB)});
          return true;
        })()
      `);
      await huSleep(1200);   // дебаунс + пересчёт диффа

      // (а) тумблер ВЫКЛ (дефолт): все строки отрисованы, маркеров нет
      const huOff = JSON.parse(await huSnap());

      // (б) тумблер ВКЛ: длинный прогон свёрнут (маркер с N=30 и ключом 11),
      // короткий прогон (3 строки < порога) не тронут
      await win.webContents.executeJavaScript(`document.getElementById('opt-hide-unchanged').click(); true;`);
      await huSleep(900);
      const huOn = JSON.parse(await huSnap());
      const huSaved = await win.webContents.executeJavaScript(`(() => { try { return localStorage.getItem('diffdesk.hideUnchanged') || ''; } catch { return ''; } })()`);

      // (г) счётчик отличий и ▲▼-навигация при свёрнутых секциях
      await win.webContents.executeJavaScript(`document.getElementById('btn-next').click(); true;`);
      await huSleep(400);
      const huNav1 = JSON.parse(await huSnap());
      await win.webContents.executeJavaScript(`document.getElementById('btn-prev').click(); true;`);
      await huSleep(400);
      const huNav2 = JSON.parse(await huSnap());

      // (в) клик по маркеру — прогон развернулся, маркер исчез
      const huClick = await win.webContents.executeJavaScript(`(() => { const m = document.querySelector('#left-view .collapse-marker'); if (m) m.click(); return !!m; })()`);
      await huSleep(400);
      const huExp = JSON.parse(await huSnap());

      // выкл/вкл тумблера: expanded сбрасывается, прогон снова сворачивается
      await win.webContents.executeJavaScript(`document.getElementById('opt-hide-unchanged').click(); true;`);
      await huSleep(800);
      await win.webContents.executeJavaScript(`document.getElementById('opt-hide-unchanged').click(); true;`);
      await huSleep(900);
      const huRe = JSON.parse(await huSnap());

      // (д) единый вид: маркеры присутствуют, навигация работает
      await win.webContents.executeJavaScript(`document.getElementById('layout-unified').click(); true;`);
      await huSleep(900);
      const huUn = JSON.parse(await huSnap());
      await win.webContents.executeJavaScript(`document.getElementById('btn-next').click(); true;`);
      await huSleep(400);
      const huUnNav = JSON.parse(await huSnap());

      const huImg = await win.webContents.capturePage();
      await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-hideunchanged-shot.png'), huImg.toPNG());

      // Восстановить дефолты для следующих сценариев: раскладка split, тумблер ВЫКЛ,
      // пути сессии обнулены (иначе следующий запуск попытался бы восстановить
      // удалённые временные файлы), временные файлы удалены
      await win.webContents.executeJavaScript(`document.getElementById('layout-split').click(); true;`);
      await huSleep(600);
      await win.webContents.executeJavaScript(`document.getElementById('opt-hide-unchanged').click(); true;`);
      await huSleep(600);
      await win.webContents.executeJavaScript(`(() => { state.files.left = null; state.files.right = null; saveSession(); return true; })()`);
      await huSleep(700);   // debounce saveSession (400 мс) — иначе quit опередит запись
      await fs.rm(huDir, { recursive: true, force: true });

      const ok = huClick === true
        && huOff.leftLines === 51 && huOff.rightLines === 51 && huOff.markersL === 0 && huOff.markersR === 0
        && huOff.eqLeft === 33 && huOff.eqRight === 33 && huOff.counter === '0/3'
        && huOn.leftLines === 22 && huOn.rightLines === 22 && huOn.markersL === 1 && huOn.markersR === 1
        && huOn.eqLeft === 3 && huOn.eqRight === 3 && huOn.keyMatch && huOn.markerKey === '11'
        && /30/.test(huOn.markerText) && /одинаковых строк/.test(huOn.markerText)
        && huOn.counter === '0/3' && huSaved === 'on'
        && huNav1.counter === '1/3' && huNav1.currentCount >= 2
        && huNav2.counter === '3/3' && huNav2.currentCount >= 2
        && huExp.markersL === 0 && huExp.leftLines === 51 && huExp.eqLeft === 33
        && huRe.markersL === 1 && huRe.leftLines === 22
        && huUn.unifiedLines === 38 && huUn.unifiedMarkers === 1 && /30/.test(huUn.unifiedMarkerText)
        && huUnNav.counter === '1/3' && huUnNav.currentCount >= 1;
      console.log('HIDEUNCHANGED ' + JSON.stringify({ off: huOff, on: huOn, nav1: huNav1, nav2: huNav2, exp: huExp, re: huRe, un: huUn, unNav: huUnNav, saved: huSaved, click: huClick }));
      console.log('HIDEUNCHANGED PASS: ' + ok);
      console.log('HIDEUNCHANGED_SHOT_SAVED');
      app.quit();
      return;
    }
    const img = await win.webContents.capturePage();
    await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-shot.png'), img.toPNG());
    console.log('SHOT_SAVED');
    app.quit();
  });
}

module.exports = { attach };
