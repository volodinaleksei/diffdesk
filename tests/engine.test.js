'use strict';
const assert = require('assert');
const { computeView, subDiffHtml } = require('../src/renderer/engine.js');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message); }
}

t('идентичные тексты — нет блоков', () => {
  const a = ['x = 1', 'y = 2', 'z = 3'];
  const { rows, blocks } = computeView(a, a.slice());
  assert.strictEqual(blocks.length, 0);
  assert.strictEqual(rows.length, 3);
});

t('изменённая строка — 1 блок, под-дифф слов', () => {
  const a = ['alfa beta gamma'];
  const b = ['alfa BETA2 gamma'];
  const { blocks } = computeView(a, b);
  assert.strictEqual(blocks.length, 1);
  const { rows } = computeView(a, b);
  assert.ok(rows[0].l.html.includes('<span class="del">'), 'левая подсветка удаления');
  assert.ok(rows[0].r.html.includes('<span class="ins">'), 'правая подсветка вставки');
});

t('вставленная строка', () => {
  const a = ['l1', 'l3'];
  const b = ['l1', 'l2', 'l3'];
  const { rows, blocks } = computeView(a, b);
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].lCount, 0);
  assert.strictEqual(blocks[0].rCount, 1);
  // строка-заглушка слева
  assert.ok(rows.some((r) => r.phLeft));
});

t('удалённая строка', () => {
  const a = ['l1', 'l2', 'l3'];
  const b = ['l1', 'l3'];
  const { blocks } = computeView(a, b);
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].lCount, 1);
  assert.strictEqual(blocks[0].rCount, 0);
});

t('координаты блока корректны для применения', () => {
  const a = ['a', 'b1', 'c', 'd', 'e'];
  const b = ['a', 'b2', 'c', 'd', 'e'];
  const { blocks } = computeView(a, b);
  const blk = blocks[0];
  // "принять правое в левое": a[1..1] := b[blk.rFrom..]
  const applied = a.slice(0, blk.lFrom)
    .concat(b.slice(blk.rFrom, blk.rFrom + blk.rCount), a.slice(blk.lFrom + blk.lCount));
  assert.deepStrictEqual(applied, b);
});

t('несколько блоков', () => {
  const a = ['1', '2', '3', '4', '5', '6'];
  const b = ['1', 'X', '3', '4', 'Y', '6'];
  const { blocks } = computeView(a, b);
  assert.strictEqual(blocks.length, 2);
});

t('ignoreCase', () => {
  const a = ['Hello World'];
  const b = ['hello world'];
  assert.strictEqual(computeView(a, b, {}).blocks.length, 1);
  assert.strictEqual(computeView(a, b, { ignoreCase: true }).blocks.length, 0);
});

t('ignoreSpace', () => {
  const a = ['a   b'];
  const b = ['a b'];
  assert.strictEqual(computeView(a, b, {}).blocks.length, 1);
  assert.strictEqual(computeView(a, b, { ignoreSpace: true }).blocks.length, 0);
});

t('ignoreTrailingWhitespace', () => {
  const a = ['foo', 'bar '];
  const b = ['foo ', 'bar'];
  assert.strictEqual(computeView(a, b, { ignoreTrailingWhitespace: true }).blocks.length, 0);
  assert.strictEqual(computeView(a, b, {}).blocks.length > 0, true, 'без опции — блоки есть');
  // опции независимы: только ignoreSpace/ignoreCase не убирают trailing-разницу
  assert.strictEqual(computeView(a, b, { ignoreCase: true, ignoreSpace: true }).blocks.length > 0, true);
});

t('diffType char', () => {
  const r = subDiffHtml('abc', 'axc', { diffType: 'char' });
  assert.ok(r.l.includes('<span class="del">b</span>'));
  assert.ok(r.r.includes('<span class="ins">x</span>'));
});

t('кириллица и HTML-экранирование', () => {
  const a = ['<b>привет</b>'];
  const b = ['<b>привет мир</b>'];
  const { rows, blocks } = computeView(a, b);
  assert.strictEqual(blocks.length, 1);
  assert.ok(!rows[0].r.html.includes('<b>'), 'теги должны быть экранированы');
  assert.ok(rows[0].r.html.includes('&lt;b&gt;'));
});

t('пустой текст слева', () => {
  const { blocks } = computeView([], ['a', 'b']);
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].lCount, 0);
  assert.strictEqual(blocks[0].rCount, 2);
});

t('производительность: 3000 строк, 10% изменено', () => {
  const a = [], b = [];
  for (let i = 0; i < 3000; i++) {
    a.push('строка ' + i + ' some content here');
    b.push(i % 10 === 0 ? 'строка ' + i + ' ИЗМЕНЕНО' : 'строка ' + i + ' some content here');
  }
  const t0 = Date.now();
  const { blocks } = computeView(a, b);
  const dt = Date.now() - t0;
  assert.strictEqual(blocks.length, 300);
  assert.ok(dt < 3000, 'слишком медленно: ' + dt + 'ms');
  console.log('     (' + dt + 'ms)');
});

t('перестановка блока строк видит как del+ins одним блоком', () => {
  const a = ['1', '2', '3', '4'];
  const b = ['1', '3', '2', '4'];
  const { blocks } = computeView(a, b);
  assert.ok(blocks.length >= 1);
  // применение "правое в левое" по каждому блоку последовательно должно дать b
  let cur = a.slice();
  // применяем блоки с конца, чтобы индексы не съезжали
  for (let i = blocks.length - 1; i >= 0; i--) {
    const blk = blocks[i];
    cur = cur.slice(0, blk.lFrom)
      .concat(b.slice(blk.rFrom, blk.rFrom + blk.rCount), cur.slice(blk.lFrom + blk.lCount));
  }
  assert.deepStrictEqual(cur, b);
});

// ---------- moved-детектор ----------
t('перемещённый блок помечен movedTo/movedFrom со similarity', () => {
  const moved = ['<module>', '<shortdesc>Сортировка</shortdesc>', '</module>'];
  const a = ['head1', 'head2', ...moved, 'mid1', 'mid2', 'mid3', 'tail'];
  // переместили блок в конец с 1 изменённой строкой
  const b = ['head1', 'head2', 'mid1', 'mid2', 'mid3',
    '<module>', '<shortdesc>Сортировка данных</shortdesc>', '</module>', 'tail'];
  // old line-Jaccard gave exactly 0.5; character metric keeps it >= 0.5
  // (порог понижен явно — дефолт 0.85 для этого fixture слишком строг)
  const { blocks: b2 } = computeView(a, b, { moveMinLines: 2, moveThreshold: 0.5 });
  const del = b2.find((bl) => bl.lCount === 3 && bl.rCount === 0);
  const ins = b2.find((bl) => bl.rCount === 3 && bl.lCount === 0);
  assert.ok(del && ins, 'ожидались чистые del и ins блоки по 3 строки');
  assert.ok(del.movedTo, 'del-блок помечен movedTo');
  assert.ok(ins.movedFrom, 'ins-блок помечен movedFrom');
  assert.strictEqual(del.movedTo.blockId, ins.id);
  // old line-Jaccard gave exactly 0.5; character metric: '<module>' '</module>'
  // identical, shortdesc mostly shared -> sim must stay >= 0.5
  assert.ok(del.movedTo.sim >= 0.5, 'sim=' + del.movedTo.sim);
});

t('moved relabel: del/ins заменены на mv в html', () => {
  const moved = ['x1', 'x2'];
  const a = ['a', ...moved, 'b', 'c', 'd'];
  const b = ['a', 'b', 'c', 'd', 'x1', 'x2'];
  const { rows } = computeView(a, b, { moveMinLines: 2, moveThreshold: 0.4 });
  const mvRows = rows.filter((r) => r.l && r.l.html.includes('class="mv"'));
  assert.ok(mvRows.length >= 2, 'строки del-блока перекрашены в mv');
});

t('нет перемещения при низком сходстве', () => {
  const a = ['q1', 'q2', 'keep', 'the-rest'];
  const b = ['keep', 'the-rest', 'zz1', 'zz2'];
  const { blocks } = computeView(a, b, { moveMinLines: 2, moveThreshold: 0.5 });
  for (const bl of blocks) {
    assert.ok(!bl.movedTo && !bl.movedFrom, 'ложное срабатывание moved');
  }
});

t('detectMoves=false отключает детектор', () => {
  const a = ['k1', 'x1', 'x2', 'x3', 'k2', 'k3', 'k4'];
  const b = ['k1', 'k2', 'k3', 'k4', 'x1', 'X2', 'x3'];
  assert.ok(computeView(a, b, { moveThreshold: 0.5 }).blocks.some((bl) => bl.movedTo),
    'с движком перемещение находится');
  assert.ok(!computeView(a, b, { moveThreshold: 0.5, detectMoves: false }).blocks.some((bl) => bl.movedTo),
    'без движка перемещений нет');
  assert.ok(!computeView(a, b, {}).blocks.some((bl) => bl.movedTo),
    'при дефолтном строгом пороге (0.85) такая пара не помечается');
});

// ---------- регрессия: перемещение блока с ИЗМЕНЁННЫМИ строками ----------
// Ситуация из практики (file1/file2 пользователя): XML-модуль перенесён и
// в каждой строке поправлены атрибуты — ни одна строка не совпадает целиком,
// построчный Жаккар молчит, посимвольная метрика находит.
t('moved с изменёнными строками находится (char-метрика)', () => {
  const mod = [
    '  <module outOfLoop="false" keywords="" moduleID="WZOUT" GSLextID="WZ Output" ASLID="WZout" CyrillicID="Вывод WZ">',
    '    <shortdesc>Преобразование входного потока данных в файлы куба WZ</shortdesc>',
    '  </module>',
  ];
  const modChanged = [
    '  <module outOfLoop="false" keywords="" moduleID="WZSRT" GSLextID="WS Sort" ASLID="WZsor" CyrillicID="Сортировка WZ">',
    '    <shortdesc>Пересортировка данных и создание новых кубов формата WZ</shortdesc>',
    '  </module>',
  ];
  const a = ['head', ...mod, 'mid1', 'mid2', 'mid3', 'tail'];
  const b = ['head', 'mid1', 'mid2', 'mid3', ...modChanged, 'tail'];
  // порог понижен явно: правки атрибутов дают sim ~80% (дефолт 0.85 строже)
  const { blocks } = computeView(a, b, { moveThreshold: 0.7 });
  const del = blocks.find((bl) => bl.lCount === 3 && bl.rCount === 0);
  const ins = blocks.find((bl) => bl.rCount === 3 && bl.lCount === 0);
  assert.ok(del && ins, 'ожидались чистые del/ins по 3 строки');
  assert.ok(del.movedTo, 'перемещение с изменениями найдено');
  assert.ok(del.movedTo.sim > 0.7, 'sim должен быть высоким, got ' + del.movedTo.sim);
});

t('неоднозначные пары (шаблонный каркас) не помечаются как перемещение', () => {
  // del-блок одинаково похож на ДВА ins-блока (общий XML-каркас): пара
  // недостоверна -> moved нет даже при sim > threshold
  const frame = '  <module outOfLoop="false" keywords="" GSLextID="WS Sort" ASLextID="WZ sort" CyrillicID="Сортировка">';
  const a = ['head', frame, '  <shortdesc>Пересортировка данных и кубов формата WZ базовый</shortdesc>', '  </module>', 'mid1', 'mid2', 'tail'];
  const b = ['head', 'mid1', 'mid2',
    frame, '  <shortdesc>Пересортировка данных и кубов формата WZ вариант1</shortdesc>', '  </module>',
    frame, '  <shortdesc>Пересортировка данных и кубов формата WZ вариант2</shortdesc>', '  </module>', 'tail'];
  const { blocks } = computeView(a, b);
  for (const bl of blocks) assert.ok(!bl.movedTo && !bl.movedFrom,
    'del похож на 2 ins одинаково — перемещение не заявляем');
});

t('чужие блоки по-прежнему не ложно-срабатывают по char-метрике', () => {
  const a = ['<alpha one="1">text alpha block</alpha>',
             '<beta two="2">second alpha line</beta>'];
  const b = ['keep', 'zzz 999 qqq', 'yyy 888 xxx'];
  const { blocks } = computeView(a, b);
  for (const bl of blocks) assert.ok(!bl.movedTo && !bl.movedFrom,
    'несходные тексты не должны сопоставляться');
});

t('производительность char-детектора: 15 del-блоков x 15 ins-блоков', () => {
  // худший случай O(del*ins) пар char-DP: каждый del похо на каждый ins
  const mkBlock = (k, tag) => {
    const out = [];
    for (let j = 0; j < 4; j++) {
      out.push('        <module outOfLoop="false" keywords="" moduleID="' + tag + k + '_' + j +
        '" GSLextID="WS Sort ' + j + '" CyrillicID="Сортировка данных ' + j + '">');
      out.push('            <shortdesc>Обработка набора данных ' + j + ' перед выгрузкой в хранилище</shortdesc>');
      out.push('        </module>');
    }
    return out;
  };
  const A = [], B = [];
  // общий «скелет», на котором блоки не сливаются: уникальные разделители
  for (let k = 0; k < 15; k++) {
    A.push(...mkBlock(k, 'WS'), '    <sepL' + k + '>separate L ' + k + '</sepL>');
    B.push('    <sepR' + k + '>separate R ' + k + '</sepR>');            // ins-блоки отдельно
    B.push(...mkBlock(k, 'ZX').map((l) => l.replace('WS Sort', 'WS Sort v2')));
  }
  for (let k = 0; k < 15; k++) B.push(...mkBlock(k, 'WSX'));
  // в B первые 15 mkBlock-ов стоят раньше, чем соответствующие del в A -> LCS даст pureDel/pureIns
  const a = A.join('\n').split('\n'), b = B.join('\n').split('\n');
  const t0 = Date.now();
  const { blocks } = computeView(a, b, {});
  const dt = Date.now() - t0;
  const pureDel = blocks.filter((x) => x.lCount >= 2 && x.rCount === 0).length;
  const moved = blocks.filter((bl) => bl.movedTo).length;
  console.log('     (' + dt + 'ms, pureDel=' + pureDel + ', moved=' + moved + ')');
  assert.ok(dt < 10000, 'слишком медленно: ' + dt + 'ms');
});

// ---------- fuzz: инвариант восстановления ----------
// Движок не экспортирует apply/patch, поэтому проверяем корректный
// инвариант: по строкам результата diff (rows) ОБА исходных текста
// восстанавливаются дословно — diff только размечает строки, не теряя
// и не добавляя их. Левая панель: row.l у каждой строки left (в порядке
// left); правая — row.r у каждой строки right (в порядке right).
// PRNG mulberry32 с фиксированным seed: fuzz детерминирован и
// воспроизводим при каждом прогоне.
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Обратная кодировка ячейки строки: снять span-разметку, снять HTML-
// экранирование движка (esc), заглушка '&nbsp;' — пустая строка.
function decodeRowHtml(html) {
  let s = html.replace(/<span class="[^"]*">/g, '').replace(/<\/span>/g, '');
  if (s === '&nbsp;') s = '';
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

t('fuzz: инвариант восстановления — из rows восстанавливаются ОБА исходных текста', () => {
  const rnd = mulberry32(20261207);
  const int = (n) => Math.floor(rnd() * n);
  const pick = (arr) => arr[int(arr.length)];
  // алфавит строк: короткие и длинные, с пробелами/табами/\r, кириллица,
  // HTML-специальные символы для стресса esc()
  const WORDS = ['строка', 'line', 'module', 'data', 'sort', 'вывод', 'input',
    'const', 'func', '123', 'x', 'a', 'if', 'else', 'return', 'null',
    'true', 'false', '<', '>', '&', '  ', '\t', '  x  ', 'привет',
    'abc\r', 'a b c', '====', '----', '###'];
  const genLine = () => {
    const n = int(4);
    let s = '';
    for (let k = 0; k < n; k++) s += (k ? ' ' : '') + pick(WORDS);
    // '~6%' пустых строк
    if (int(100) < 6) s = '';
    if (s === '&nbsp;') s += ' '; // не коллидируем с заглушкой пустой строки
    return s;
  };
  const genText = (n) => Array.from({ length: n }, genLine);
  // правая сторона: мутации левой (удаление/вставка/замена строк) —
  // много общих и дублированных строк, типичный случай правок
  const mutate = (a) => {
    const out = [];
    for (const s of a) {
      const r = int(100);
      if (r < 70) out.push(s);
      else if (r < 85) { /* строка удалена */ }
      else out.push(genLine());
      if (int(100) < 25) out.push(genLine()); // вставка
    }
    return out;
  };

  const OPTS = [{}, { ignoreCase: true }, { ignoreSpace: true },
    { diffType: 'char' }, { detectMoves: false }, { ignoreCase: true, ignoreSpace: true }];
  let checked = 0;
  for (let i = 0; i < 300; i++) {
    // разная форма пар: пустая сторона, идентичные тексты, правки, случайные
    let a, b;
    const m = i % 10;
    if (m === 0) { a = []; b = genText(int(8)); }
    else if (m === 1) { a = genText(int(8)); b = []; }
    else if (m === 2) { a = genText(int(10)); b = a.slice(); }
    else if (m === 3) { a = genText(int(12)); b = mutate(a); }
    else { a = genText(int(12)); b = genText(int(12)); }
    const opts = pick(OPTS);
    const { rows } = computeView(a, b, opts);
    // восстановление ЛЕВОГО текста: строки с row.l, в порядке left
    let li = 0;
    for (const row of rows) {
      if (!row.l) continue;
      assert.strictEqual(row.l.n, li + 1,
        `пара #${i}: левый номер строки ${row.l.n}, ждали ${li + 1}`);
      assert.strictEqual(decodeRowHtml(row.l.html), a[li],
        `пара #${i}: левая строка #${li} не совпадает`);
      li++;
    }
    assert.strictEqual(li, a.length, `пара #${i}: левых строк ${li}, ждали ${a.length}`);
    // восстановление ПРАВОГО текста: строки с row.r, в порядке right
    let rj = 0;
    for (const row of rows) {
      if (!row.r) continue;
      assert.strictEqual(row.r.n, rj + 1,
        `пара #${i}: правый номер строки ${row.r.n}, ждали ${rj + 1}`);
      assert.strictEqual(decodeRowHtml(row.r.html), b[rj],
        `пара #${i}: правая строка #${rj} не совпадает`);
      rj++;
    }
    assert.strictEqual(rj, b.length, `пара #${i}: правых строк ${rj}, ждали ${b.length}`);
    checked++;
  }
  console.log('     (' + checked + ' случайных пар, seed 20261207)');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
