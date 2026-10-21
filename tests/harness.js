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
          for (let i = 0; i < rightLines.length; i++) if (i % 10 === 3) rightLines[i] = rightLines[i] + ' <!-- v2 -->';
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
      // второй путь: diff-режим, скролл вниз -> пересчёт от загрузки справа
      await win.webContents.executeJavaScript(`document.getElementById('left-view').scrollTop = 3000; true;`);
      await new Promise((r) => setTimeout(r, 100));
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
        const ok = Math.abs(s.lwrap - s.rview) <= 2 && Math.abs(s.lwrap - s.lgut) <= 2 && Math.abs(s.lwrap - s.rgut) <= 2;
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
    const img = await win.webContents.capturePage();
    await fs.writeFile(path.join(app.getPath('temp'), 'diffdesk-shot.png'), img.toPNG());
    console.log('SHOT_SAVED');
    app.quit();
  });
}

module.exports = { attach };
