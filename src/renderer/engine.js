'use strict';
// ============ Diff-движок DiffDesk (без зависимостей от DOM) ============
// LCS-сравнение по строкам + под-дифф изменённых строк (слова/символы).

function makeNorm(opts) {
  const o = opts || {};
  return (s) => {
    let t = s;
    if (o.ignoreTrailingWhitespace) t = t.replace(/[ \t]+$/g, '');
    if (o.ignoreSpace) t = t.replace(/\s+/g, ' ').trimStart();
    if (o.ignoreCase) t = t.toLowerCase();
    return t;
  };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Общий LCS-обход. Возвращает массив: ['eq',i,j] | ['dl',i] | ['in',j]
// maxCells — ограничитель размера DP-таблицы. Кап 16M ячеек ≈ 64 МБ памяти:
// больше — слишком долгая блокирующая DP для UI-потока, дешевле деградация.
function lcsWalk(A, B, cmp, maxCells) {
  let p = 0;
  while (p < A.length && p < B.length && cmp(A[p], B[p])) p++;
  let ea = A.length, eb = B.length;
  while (ea > p && eb > p && cmp(A[ea - 1], B[eb - 1])) { ea--; eb--; }
  const seq = [];
  for (let i = 0; i < p; i++) seq.push(['eq', i, i]);
  const ma = A.slice(p, ea), mb = B.slice(p, eb);
  if (ma.length && mb.length) {
    if (ma.length * mb.length > (maxCells || 16_000_000)) {
      for (let i = 0; i < ma.length; i++) seq.push(['dl', p + i]);
      for (let j = 0; j < mb.length; j++) seq.push(['in', p + j]);
    } else {
      const n = ma.length, m = mb.length;
      const dp = new Uint32Array((n + 1) * (m + 1));
      const at = (i, j) => i * (m + 1) + j;
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
          dp[at(i, j)] = cmp(ma[i], mb[j])
            ? dp[at(i + 1, j + 1)] + 1
            : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (cmp(ma[i], mb[j])) { seq.push(['eq', p + i, p + j]); i++; j++; }        else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) { seq.push(['dl', p + i]); i++; }
        else { seq.push(['in', p + j]); j++; }
      }
      while (i < n) { seq.push(['dl', p + i]); i++; }
      while (j < m) { seq.push(['in', p + j]); j++; }
    }
  } else {
    for (let i = 0; i < ma.length; i++) seq.push(['dl', p + i]);
    for (let j = 0; j < mb.length; j++) seq.push(['in', p + j]);
  }
  const tailN = A.length - ea;
  for (let k = 0; k < tailN; k++) seq.push(['eq', ea + k, eb + k]);
  return seq;
}

const tokenWord = (s) => s.match(/\s+|[^\s]+/g) || [];
const tokenChar = (s) => Array.from(s);

function subDiffHtml(aStr, bStr, opts) {
  const o = opts || {};
  const tok = o.diffType === 'char' ? tokenChar : tokenWord;
  const A = tok(aStr), B = tok(bStr);
  const cmp = o.ignoreCase
    ? (x, y) => x.toLowerCase() === y.toLowerCase()
    : (x, y) => x === y;
  // под-дифф двух строк: кап 1M токеноклеток — иначе на огромных строках
  // DP съедает память и морозит UI; деградируем в «вся строка заменена»
  const seq = lcsWalk(A, B, cmp, 1_000_000);
  let l = '', r = '';
  for (const s of seq) {
    if (s[0] === 'eq') { const h = esc(A[s[1]]); l += h; r += h; }
    else if (s[0] === 'dl') { l += `<span class="del">${esc(A[s[1]])}</span>`; }
    else { r += `<span class="ins">${esc(B[s[1]])}</span>`; }
  }
  return { l: l || '&nbsp;', r: r || '&nbsp;' };
}

// ---------- детектор перемещений ----------
// Сходство двух наборов строк: по общему мульти-множеству норм. строк (Жаккар).
// Используется как запасная метрика для огромных блоков, где char-DP слишком дорога.
function similarity(na, nb) {
  const ca = new Map(), cb = new Map();
  for (const s of na) ca.set(s, (ca.get(s) || 0) + 1);
  for (const s of nb) cb.set(s, (cb.get(s) || 0) + 1);
  let inter = 0;
  for (const [s, c] of ca) inter += Math.min(c, cb.get(s) || 0);
  const union = na.length + nb.length - inter;
  return union === 0 ? 1 : inter / union;
}

// Sim-блоки по СИМВОЛАМ: 2*LCS/(lenA+lenB) — как «similarity» у diffchecker.
// Построчный Жаккар молчит на «перемещено с изменениями», где каждая строка
// блока чуть поправлена (XML-атрибуты и т.п.) — совпадающих ЦЕЛИКОМ строк нет,
// а посимвольное сходство 70-90%. Пробелы выкинуты: отступы и переносы —
// общий «мусорный» алфавит, он раздувал бы sim и давал ложные пары на
// коротких блоках. Кап по клеткам DP защищает от quadratic-взрыва на
// гигантских блоках: сверху — откат на построчный Жаккар.
function charSimilarity(textA, textB, maxCells) {
  const a = textA.replace(/\s+/g, '');
  const b = textB.replace(/\s+/g, '');
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  if (n * m > (maxCells || 8_000_000)) return -1; // сигнализирует «не считать»
  const dp = new Uint32Array((n + 1) * (m + 1));
  const at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[at(i, j)] = a[i] === b[j]
        ? dp[at(i + 1, j + 1)] + 1
        : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
  return (2 * dp[0]) / (n + m);
}

// Для блоков «только удаление» ищем похожий «только вставка» (и наоборот).
// Сопоставляем жадно: сначала самые похожие пары, каждый блок используется 1 раз.
// Двойной фильтр против «всё похоже на всё» в шаблонных файлах (XML-модули):
//  1) порог moveThreshold (по умолчанию 0.75);
//  2) moveMargin: у пары DEL её лучший ins должен быть минимум на margin
//     лучше ВТОРОГО лучшего — если del одинаково похож на несколько ins
//     (общий XML-каркас), сопоставление недостоверно и выбрасывается.
function detectMoves(a, b, blocks, rows, opts) {
  const o = opts || {};
  const threshold = o.moveThreshold != null ? o.moveThreshold : 0.85;
  const margin = o.moveMargin != null ? o.moveMargin : 0.05;
  const minLines = o.moveMinLines != null ? o.moveMinLines : 2;
  const norm = makeNorm(o);

  const normArr = (side, blk) => {
    const src = side === 'l' ? a : b;
    const from = side === 'l' ? blk.lFrom : blk.rFrom;
    const cnt = side === 'l' ? blk.lCount : blk.rCount;
    return src.slice(from, from + cnt).map(norm);
  };

  const pureDel = blocks.filter((bl) => bl.lCount >= minLines && bl.rCount === 0);
  const pureIns = blocks.filter((bl) => bl.rCount >= minLines && bl.lCount === 0);
  if (!pureDel.length || !pureIns.length) return;

  const candidates = [];
  const bestTwo = new Map();  // d.id -> [sim1, sim2] максимумы по ins
  const bestTwoR = new Map(); // ins.id -> [sim1, sim2] максимумы по del
  for (const d of pureDel) {
    const na = normArr('l', d);
    const ta = na.join('\n'); // норм. текст: ignoreCase/ignoreSpace действуют и на char-метрику
    for (const ins of pureIns) {
      const nb = normArr('r', ins);
      // метрика: посимвольное сходство (как у diffchecker; работает когда
      // строки изменены, но текст тот же), Жаккар — фолбэк для giant-блоков
      let sim = charSimilarity(ta, nb.join('\n'), o.moveSimCells);
      if (sim < 0) sim = similarity(na, nb);
      else sim = Math.max(sim, similarity(na, nb));
      if (sim >= threshold) candidates.push({ d, ins, sim });
      const t1 = bestTwo.get(d.id) || [0, 0];
      if (sim > t1[0]) bestTwo.set(d.id, [sim, t1[0]]);
      else if (sim > t1[1]) bestTwo.set(d.id, [t1[0], sim]);
      const t2 = bestTwoR.get(ins.id) || [0, 0];
      if (sim > t2[0]) bestTwoR.set(ins.id, [sim, t2[0]]);
      else if (sim > t2[1]) bestTwoR.set(ins.id, [t2[0], sim]);
    }
  }
  // «уверенная» пара: сим >= threshold И заметно лучше второго лучшего
  // кандидата с ОБОИХ сторон (и del выбирает этот ins, и ins выбирает этот del)
  const confident = (c) => {
    const t1 = bestTwo.get(c.d.id) || [0, 0];
    const t2 = bestTwoR.get(c.ins.id) || [0, 0];
    return c.sim >= t1[0] - 1e-9 && c.sim - t1[1] >= margin &&
           c.sim >= t2[0] - 1e-9 && c.sim - t2[1] >= margin;
  };
  const filtered = candidates.filter(confident);
  filtered.sort((x, y) => y.sim - x.sim);

  const usedD = new Set(), usedI = new Set();
  for (const c of filtered) {
    if (usedD.has(c.d.id) || usedI.has(c.ins.id)) continue;
    usedD.add(c.d.id); usedI.add(c.ins.id);
    c.d.movedTo = { blockId: c.ins.id, sim: c.sim };
    c.ins.movedFrom = { blockId: c.d.id, sim: c.sim };
  }

  // строки блока с перемещением: единый «moved»-стиль вместо del/ins
  const relabel = (blk) => {
    for (const row of rows) {
      if (row.blockId !== blk.id) continue;
      if (row.l) row.l.html = row.l.html.replace(/class="(?:del|ins)"/g, 'class="mv"');
      if (row.r) row.r.html = row.r.html.replace(/class="(?:del|ins)"/g, 'class="mv"');
    }
  };
  for (const d of pureDel) if (d.movedTo) relabel(d);
  for (const ins of pureIns) if (ins.movedFrom) relabel(ins);
}

// a, b: массивы строк. Возвращает { rows, blocks }
// rows[i] = { l:{n,html}|null, r:{n,html}|null, phLeft, phRight, blockId }
// blocks[j] = { id, lFrom, lCount, rFrom, rCount }
function computeView(a, b, opts) {
  const o = opts || {};
  const norm = makeNorm(o);
  const seq = lcsWalk(a, b, (x, y) => norm(x) === norm(y));
  const rows = [];
  const blocks = [];
  let i = 0;
  let aPos = 0, bPos = 0; // где мы в A и B после последнего eq
  while (i < seq.length) {
    if (seq[i][0] === 'eq') {
      const [, ai, bi] = seq[i];
      rows.push({
        l: { n: ai + 1, html: esc(a[ai]) || '&nbsp;' },
        r: { n: bi + 1, html: esc(b[bi]) || '&nbsp;' },
        blockId: null,
      });
      aPos = ai + 1; bPos = bi + 1;
      i++;
      continue;
    }
    const dels = [], ins = [];
    while (i < seq.length && seq[i][0] !== 'eq') {
      if (seq[i][0] === 'dl') dels.push(seq[i][1]); else ins.push(seq[i][1]);
      i++;
    }
    const blockId = blocks.length;
    blocks.push({ id: blockId, lFrom: aPos, lCount: dels.length, rFrom: bPos, rCount: ins.length });
    if (dels.length) aPos = dels[dels.length - 1] + 1;
    if (ins.length) bPos = ins[ins.length - 1] + 1;
    const rowsN = Math.max(dels.length, ins.length);
    for (let k = 0; k < rowsN; k++) {
      const hasD = k < dels.length, hasI = k < ins.length;
      let lh, rh;
      if (hasD && hasI) {
        const sd = subDiffHtml(a[dels[k]], b[ins[k]], o);
        lh = sd.l; rh = sd.r;
      } else if (hasD) {
        lh = `<span class="del">${esc(a[dels[k]]) || '&nbsp;'}</span>`; rh = '';
      } else {
        lh = ''; rh = `<span class="ins">${esc(b[ins[k]]) || '&nbsp;'}</span>`;
      }
      rows.push({
        l: hasD ? { n: dels[k] + 1, html: lh } : null,
        r: hasI ? { n: ins[k] + 1, html: rh } : null,
        phLeft: !hasD, phRight: !hasI, blockId,
      });
    }
  }
  if (o.detectMoves !== false) detectMoves(a, b, blocks, rows, o);
  return { rows, blocks };
}

if (typeof window !== 'undefined') window.DiffEngine = { lcsWalk, subDiffHtml, computeView, detectMoves, similarity, charSimilarity, esc };
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { lcsWalk, subDiffHtml, computeView, detectMoves, similarity, charSimilarity, esc };
}
